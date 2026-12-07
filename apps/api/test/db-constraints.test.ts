import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq, isNull } from 'drizzle-orm'
import type { DbHandle } from '../src/db/client.js'
import {
  categoryDefaults,
  departments,
  employeeVersions,
  groupMemberships,
  overrides,
  policyAssignments,
  recomputeJobs,
  ruleVersions,
} from '../src/db/schema/index.js'
import type { Executor } from '../src/db/types.js'
import { inTransaction } from '../src/db/tx.js'
import { uuidv7 } from '../src/lib/uuid.js'
import { createTestDb } from './helpers/db.js'
import { expectViolation } from './helpers/pg-error.js'
import {
  TEST_RECORDED_AT,
  insertCategoryDefaultRow,
  insertCategoryRow,
  insertCompanyRow,
  insertDepartmentRow,
  insertEmployeeRow,
  insertEmployeeVersionRow,
  insertGroupMembershipRow,
  insertGroupRow,
  insertOverrideRow,
  insertPolicyAssignmentRow,
  insertPolicyRow,
  insertRecomputeJobRow,
  insertRuleRow,
  insertRuleVersionRow,
} from './helpers/rows.js'

const versionsOf = async (ex: Executor, companyId: string, employeeId: string) =>
  ex
    .select()
    .from(employeeVersions)
    .where(
      and(eq(employeeVersions.companyId, companyId), eq(employeeVersions.employeeId, employeeId)),
    )

const currentVersionsOf = async (ex: Executor, companyId: string, employeeId: string) =>
  ex
    .select()
    .from(employeeVersions)
    .where(
      and(
        eq(employeeVersions.companyId, companyId),
        eq(employeeVersions.employeeId, employeeId),
        isNull(employeeVersions.supersededAt),
      ),
    )

const overridesOf = async (ex: Executor, companyId: string, employeeId: string) =>
  ex
    .select()
    .from(overrides)
    .where(and(eq(overrides.companyId, companyId), eq(overrides.employeeId, employeeId)))

const categoryDefaultsOf = async (ex: Executor, companyId: string, categoryId: string) =>
  ex
    .select()
    .from(categoryDefaults)
    .where(
      and(eq(categoryDefaults.companyId, companyId), eq(categoryDefaults.categoryId, categoryId)),
    )

const membershipsOf = async (ex: Executor, companyId: string, employeeId: string) =>
  ex
    .select()
    .from(groupMemberships)
    .where(
      and(eq(groupMemberships.companyId, companyId), eq(groupMemberships.employeeId, employeeId)),
    )

const ruleVersionsOf = async (ex: Executor, companyId: string, ruleId: string) =>
  ex
    .select()
    .from(ruleVersions)
    .where(and(eq(ruleVersions.companyId, companyId), eq(ruleVersions.ruleId, ruleId)))

const assignmentsOf = async (ex: Executor, companyId: string, employeeId: string) =>
  ex
    .select()
    .from(policyAssignments)
    .where(
      and(eq(policyAssignments.companyId, companyId), eq(policyAssignments.employeeId, employeeId)),
    )

const jobsOf = async (ex: Executor, companyId: string) =>
  ex.select().from(recomputeJobs).where(eq(recomputeJobs.companyId, companyId))

const departmentsOf = async (ex: Executor, companyId: string) =>
  ex.select().from(departments).where(eq(departments.companyId, companyId))

describe('employee_versions constraints', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('refuses two overlapping current versions for one employee', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const department = await insertDepartmentRow(handle.db, companyId)
    const keys = { employeeId: employee.id, departmentId: department.id }

    await insertEmployeeVersionRow(handle.db, companyId, keys, {
      validFrom: '2024-01-01',
      validTo: '2025-01-01',
    })

    await expectViolation(
      insertEmployeeVersionRow(handle.db, companyId, keys, {
        validFrom: '2024-06-01',
        validTo: null,
      }),
      { code: '23P01', constraint: 'employee_versions_no_overlap' },
    )

    expect(await versionsOf(handle.db, companyId, employee.id)).toHaveLength(1)
  })

  it('accepts adjacent version ranges', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const department = await insertDepartmentRow(handle.db, companyId)
    const keys = { employeeId: employee.id, departmentId: department.id }

    await insertEmployeeVersionRow(handle.db, companyId, keys, {
      validFrom: '2024-01-01',
      validTo: '2025-01-01',
    })
    await insertEmployeeVersionRow(handle.db, companyId, keys, {
      validFrom: '2025-01-01',
      validTo: '2026-01-01',
    })
    await insertEmployeeVersionRow(handle.db, companyId, keys, {
      validFrom: '2026-01-01',
      validTo: null,
    })

    expect(await versionsOf(handle.db, companyId, employee.id)).toHaveLength(3)
  })

  it('lets an open-ended version block a later start', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const department = await insertDepartmentRow(handle.db, companyId)
    const keys = { employeeId: employee.id, departmentId: department.id }

    await insertEmployeeVersionRow(handle.db, companyId, keys, {
      validFrom: '2024-01-01',
      validTo: null,
    })

    await expectViolation(
      insertEmployeeVersionRow(handle.db, companyId, keys, {
        validFrom: '2030-01-01',
        validTo: '2031-01-01',
      }),
      { code: '23P01', constraint: 'employee_versions_no_overlap' },
    )

    expect(await versionsOf(handle.db, companyId, employee.id)).toHaveLength(1)
  })

  it('allows versions of two different employees to overlap', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const department = await insertDepartmentRow(handle.db, companyId)
    const first = await insertEmployeeRow(handle.db, companyId)
    const second = await insertEmployeeRow(handle.db, companyId)

    await insertEmployeeVersionRow(
      handle.db,
      companyId,
      { employeeId: first.id, departmentId: department.id },
      { validFrom: '2024-01-01', validTo: null },
    )
    await insertEmployeeVersionRow(
      handle.db,
      companyId,
      { employeeId: second.id, departmentId: department.id },
      { validFrom: '2024-01-01', validTo: null },
    )

    expect(await versionsOf(handle.db, companyId, first.id)).toHaveLength(1)
    expect(await versionsOf(handle.db, companyId, second.id)).toHaveLength(1)
  })

  it('commits a correction that inserts the new version before superseding the old one', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const department = await insertDepartmentRow(handle.db, companyId)
    const keys = { employeeId: employee.id, departmentId: department.id }

    const oldVersion = await insertEmployeeVersionRow(handle.db, companyId, keys, {
      validFrom: '2024-01-01',
      validTo: null,
    })

    const newVersion = await inTransaction(handle.db, async (tx) => {
      const inserted = await insertEmployeeVersionRow(tx, companyId, keys, {
        validFrom: '2024-06-01',
        validTo: null,
      })
      await tx
        .update(employeeVersions)
        .set({ supersededAt: TEST_RECORDED_AT, updatedAt: TEST_RECORDED_AT })
        .where(
          and(eq(employeeVersions.companyId, companyId), eq(employeeVersions.id, oldVersion.id)),
        )
      return inserted
    })

    const current = await currentVersionsOf(handle.db, companyId, employee.id)
    expect(current).toHaveLength(1)
    expect(current[0]?.id).toBe(newVersion.id)
  })

  it('rolls back a transaction that overlaps without superseding the old version', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const department = await insertDepartmentRow(handle.db, companyId)
    const keys = { employeeId: employee.id, departmentId: department.id }

    const original = await insertEmployeeVersionRow(handle.db, companyId, keys, {
      validFrom: '2024-01-01',
      validTo: null,
    })

    await expectViolation(
      inTransaction(handle.db, async (tx) => {
        await insertEmployeeVersionRow(tx, companyId, keys, {
          validFrom: '2024-06-01',
          validTo: null,
        })
      }),
      { code: '23P01', constraint: 'employee_versions_no_overlap' },
    )

    const rows = await versionsOf(handle.db, companyId, employee.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBe(original.id)
  })

  it('does not count a superseded row as overlapping', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const department = await insertDepartmentRow(handle.db, companyId)
    const keys = { employeeId: employee.id, departmentId: department.id }

    await insertEmployeeVersionRow(handle.db, companyId, keys, {
      validFrom: '2024-01-01',
      validTo: null,
      supersededAt: TEST_RECORDED_AT,
    })
    await insertEmployeeVersionRow(handle.db, companyId, keys, {
      validFrom: '2024-06-01',
      validTo: null,
    })

    expect(await currentVersionsOf(handle.db, companyId, employee.id)).toHaveLength(1)
    expect(await versionsOf(handle.db, companyId, employee.id)).toHaveLength(2)
  })

  it('refuses an empty or inverted valid range', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const department = await insertDepartmentRow(handle.db, companyId)
    const keys = { employeeId: employee.id, departmentId: department.id }

    await expectViolation(
      insertEmployeeVersionRow(handle.db, companyId, keys, {
        validFrom: '2024-01-01',
        validTo: '2024-01-01',
      }),
      { code: '23514', constraint: 'employee_versions_valid_range_ck' },
    )

    expect(await versionsOf(handle.db, companyId, employee.id)).toHaveLength(0)
  })
})

describe('overrides constraints', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('refuses two overlapping pins on different policies of a one category', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId, { cardinality: 'one' })
    const firstPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const secondPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const employee = await insertEmployeeRow(handle.db, companyId)

    await insertOverrideRow(
      handle.db,
      companyId,
      {
        employeeId: employee.id,
        policyId: firstPolicy.id,
        categoryId: category.id,
        single: true,
      },
      { validFrom: '2024-01-01', validTo: null },
    )

    await expectViolation(
      insertOverrideRow(
        handle.db,
        companyId,
        {
          employeeId: employee.id,
          policyId: secondPolicy.id,
          categoryId: category.id,
          single: true,
        },
        { validFrom: '2024-06-01', validTo: null },
      ),
      { code: '23P01', constraint: 'overrides_one_pin_per_category' },
    )

    expect(await overridesOf(handle.db, companyId, employee.id)).toHaveLength(1)
  })

  it('accepts overlapping pins on different policies of a many category', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId, { cardinality: 'many' })
    const firstPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const secondPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const employee = await insertEmployeeRow(handle.db, companyId)

    await insertOverrideRow(handle.db, companyId, {
      employeeId: employee.id,
      policyId: firstPolicy.id,
      categoryId: category.id,
      single: false,
    })
    await insertOverrideRow(handle.db, companyId, {
      employeeId: employee.id,
      policyId: secondPolicy.id,
      categoryId: category.id,
      single: false,
    })

    expect(await overridesOf(handle.db, companyId, employee.id)).toHaveLength(2)
  })

  it('refuses a pin and a block on the same policy at once', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId, { cardinality: 'many' })
    const policy = await insertPolicyRow(handle.db, companyId, category.id)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const keys = {
      employeeId: employee.id,
      policyId: policy.id,
      categoryId: category.id,
      single: false,
    }

    await insertOverrideRow(handle.db, companyId, keys, {
      kind: 'pin',
      validFrom: '2024-01-01',
      validTo: null,
    })

    await expectViolation(
      insertOverrideRow(handle.db, companyId, keys, {
        kind: 'block',
        validFrom: '2024-06-01',
        validTo: null,
      }),
      { code: '23P01', constraint: 'overrides_no_overlap_per_policy' },
    )

    expect(await overridesOf(handle.db, companyId, employee.id)).toHaveLength(1)
  })

  it('refuses a block marked as single', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId, { cardinality: 'many' })
    const policy = await insertPolicyRow(handle.db, companyId, category.id)
    const employee = await insertEmployeeRow(handle.db, companyId)

    await expectViolation(
      insertOverrideRow(
        handle.db,
        companyId,
        {
          employeeId: employee.id,
          policyId: policy.id,
          categoryId: category.id,
          single: true,
        },
        { kind: 'block' },
      ),
      { code: '23514', constraint: 'overrides_block_not_single_ck' },
    )

    expect(await overridesOf(handle.db, companyId, employee.id)).toHaveLength(0)
  })

  it('lets a superseded pin allow a new overlapping pin in a one category', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId, { cardinality: 'one' })
    const firstPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const secondPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const employee = await insertEmployeeRow(handle.db, companyId)

    await insertOverrideRow(
      handle.db,
      companyId,
      {
        employeeId: employee.id,
        policyId: firstPolicy.id,
        categoryId: category.id,
        single: true,
      },
      { validFrom: '2024-01-01', validTo: null, supersededAt: TEST_RECORDED_AT },
    )
    await insertOverrideRow(
      handle.db,
      companyId,
      {
        employeeId: employee.id,
        policyId: secondPolicy.id,
        categoryId: category.id,
        single: true,
      },
      { validFrom: '2024-06-01', validTo: null },
    )

    expect(await overridesOf(handle.db, companyId, employee.id)).toHaveLength(2)
  })
})

describe('category_defaults constraints', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('refuses two overlapping current defaults for one category', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId)
    const firstPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const secondPolicy = await insertPolicyRow(handle.db, companyId, category.id)

    await insertCategoryDefaultRow(
      handle.db,
      companyId,
      { categoryId: category.id, policyId: firstPolicy.id },
      { validFrom: '2020-01-01', validTo: null },
    )

    await expectViolation(
      insertCategoryDefaultRow(
        handle.db,
        companyId,
        { categoryId: category.id, policyId: secondPolicy.id },
        { validFrom: '2024-06-01', validTo: null },
      ),
      { code: '23P01', constraint: 'category_defaults_no_overlap' },
    )

    expect(await categoryDefaultsOf(handle.db, companyId, category.id)).toHaveLength(1)
  })

  it('accepts adjacent defaults for one category', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId)
    const policy = await insertPolicyRow(handle.db, companyId, category.id)

    await insertCategoryDefaultRow(
      handle.db,
      companyId,
      { categoryId: category.id, policyId: policy.id },
      { validFrom: '2020-01-01', validTo: '2024-01-01' },
    )
    await insertCategoryDefaultRow(
      handle.db,
      companyId,
      { categoryId: category.id, policyId: policy.id },
      { validFrom: '2024-01-01', validTo: null },
    )

    expect(await categoryDefaultsOf(handle.db, companyId, category.id)).toHaveLength(2)
  })
})

describe('group_memberships constraints', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('refuses overlapping memberships of one employee in one group', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const group = await insertGroupRow(handle.db, companyId)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const keys = { groupId: group.id, employeeId: employee.id }

    await insertGroupMembershipRow(handle.db, companyId, keys, {
      validFrom: '2024-01-01',
      validTo: null,
    })

    await expectViolation(
      insertGroupMembershipRow(handle.db, companyId, keys, {
        validFrom: '2024-06-01',
        validTo: null,
      }),
      { code: '23P01', constraint: 'group_memberships_no_overlap' },
    )

    expect(await membershipsOf(handle.db, companyId, employee.id)).toHaveLength(1)
  })

  it('lets one employee belong to two different groups at once', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const firstGroup = await insertGroupRow(handle.db, companyId)
    const secondGroup = await insertGroupRow(handle.db, companyId)
    const employee = await insertEmployeeRow(handle.db, companyId)

    await insertGroupMembershipRow(
      handle.db,
      companyId,
      { groupId: firstGroup.id, employeeId: employee.id },
      { validFrom: '2024-01-01', validTo: null },
    )
    await insertGroupMembershipRow(
      handle.db,
      companyId,
      { groupId: secondGroup.id, employeeId: employee.id },
      { validFrom: '2024-01-01', validTo: null },
    )

    expect(await membershipsOf(handle.db, companyId, employee.id)).toHaveLength(2)
  })
})

describe('rule_versions constraints', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('refuses overlapping current versions of one rule', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const rule = await insertRuleRow(handle.db, companyId)

    await insertRuleVersionRow(handle.db, companyId, rule.id, {
      version: 1,
      validFrom: '2020-01-01',
      validTo: null,
    })

    await expectViolation(
      insertRuleVersionRow(handle.db, companyId, rule.id, {
        version: 2,
        validFrom: '2024-06-01',
        validTo: null,
      }),
      { code: '23P01', constraint: 'rule_versions_no_overlap' },
    )

    expect(await ruleVersionsOf(handle.db, companyId, rule.id)).toHaveLength(1)
  })
})

describe('policy_assignments constraints', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('refuses two overlapping single assignments in one category', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId, { cardinality: 'one' })
    const firstPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const secondPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const employee = await insertEmployeeRow(handle.db, companyId)

    await insertPolicyAssignmentRow(handle.db, companyId, {
      employeeId: employee.id,
      policyId: firstPolicy.id,
      categoryId: category.id,
      single: true,
    })

    await expectViolation(
      insertPolicyAssignmentRow(
        handle.db,
        companyId,
        {
          employeeId: employee.id,
          policyId: secondPolicy.id,
          categoryId: category.id,
          single: true,
        },
        { validFrom: '2024-06-01' },
      ),
      { code: '23P01', constraint: 'policy_assignments_one_per_category' },
    )

    expect(await assignmentsOf(handle.db, companyId, employee.id)).toHaveLength(1)
  })

  it('accepts overlapping non-single assignments on different policies of a many category', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId, { cardinality: 'many' })
    const firstPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const secondPolicy = await insertPolicyRow(handle.db, companyId, category.id)
    const employee = await insertEmployeeRow(handle.db, companyId)

    await insertPolicyAssignmentRow(handle.db, companyId, {
      employeeId: employee.id,
      policyId: firstPolicy.id,
      categoryId: category.id,
      single: false,
    })
    await insertPolicyAssignmentRow(handle.db, companyId, {
      employeeId: employee.id,
      policyId: secondPolicy.id,
      categoryId: category.id,
      single: false,
    })

    expect(await assignmentsOf(handle.db, companyId, employee.id)).toHaveLength(2)
  })

  it('refuses the same policy twice even when it is not single', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId, { cardinality: 'many' })
    const policy = await insertPolicyRow(handle.db, companyId, category.id)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const keys = {
      employeeId: employee.id,
      policyId: policy.id,
      categoryId: category.id,
      single: false,
    }

    await insertPolicyAssignmentRow(handle.db, companyId, keys, {
      validFrom: '2024-01-01',
      validTo: null,
    })

    await expectViolation(
      insertPolicyAssignmentRow(handle.db, companyId, keys, {
        validFrom: '2024-06-01',
        validTo: null,
      }),
      { code: '23P01', constraint: 'policy_assignments_no_overlap_per_policy' },
    )

    expect(await assignmentsOf(handle.db, companyId, employee.id)).toHaveLength(1)
  })
})

describe('partial unique indexes', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('lets an archived department name be reused but not duplicated live', async () => {
    const companyId = await insertCompanyRow(handle.db)

    await insertDepartmentRow(handle.db, companyId, {
      name: 'Engineering',
      archivedAt: TEST_RECORDED_AT,
    })
    const live = await insertDepartmentRow(handle.db, companyId, { name: 'Engineering' })
    expect(live.archivedAt).toBeNull()

    await expectViolation(insertDepartmentRow(handle.db, companyId, { name: 'Engineering' }), {
      code: '23505',
      constraint: 'departments_live_name_uq',
    })

    expect(await departmentsOf(handle.db, companyId)).toHaveLength(2)
  })

  it('refuses two queued jobs with one scope key in a company', async () => {
    const companyId = await insertCompanyRow(handle.db)

    await insertRecomputeJobRow(handle.db, companyId, { scopeKey: 'emp:1' })

    await expectViolation(insertRecomputeJobRow(handle.db, companyId, { scopeKey: 'emp:1' }), {
      code: '23505',
      constraint: 'recompute_jobs_queued_scope_uq',
    })

    expect(await jobsOf(handle.db, companyId)).toHaveLength(1)
  })

  it('accepts a queued and a done job with the same scope key', async () => {
    const companyId = await insertCompanyRow(handle.db)

    await insertRecomputeJobRow(handle.db, companyId, { scopeKey: 'emp:2', status: 'done' })
    await insertRecomputeJobRow(handle.db, companyId, { scopeKey: 'emp:2' })

    expect(await jobsOf(handle.db, companyId)).toHaveLength(2)
  })

  it('accepts queued jobs with a null scope key twice', async () => {
    const companyId = await insertCompanyRow(handle.db)

    await insertRecomputeJobRow(handle.db, companyId, { scopeKey: null })
    await insertRecomputeJobRow(handle.db, companyId, { scopeKey: null })

    expect(await jobsOf(handle.db, companyId)).toHaveLength(2)
  })

  it('accepts the same department name in two different companies', async () => {
    const name = `Shared ${uuidv7()}`
    const firstCompanyId = await insertCompanyRow(handle.db)
    const secondCompanyId = await insertCompanyRow(handle.db)

    await insertDepartmentRow(handle.db, firstCompanyId, { name })
    await insertDepartmentRow(handle.db, secondCompanyId, { name })

    expect(await departmentsOf(handle.db, firstCompanyId)).toHaveLength(1)
    expect(await departmentsOf(handle.db, secondCompanyId)).toHaveLength(1)
  })
})
