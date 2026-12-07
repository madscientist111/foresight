import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DbHandle } from '../src/db/client.js'
import { getCategoryDefaultById } from '../src/db/queries/category_defaults.queries.js'
import { listLiveDepartments } from '../src/db/queries/departments.queries.js'
import { listCurrentVersionsForEmployee } from '../src/db/queries/employee_versions.queries.js'
import { getEmployeeById } from '../src/db/queries/employees.queries.js'
import { getOverrideById } from '../src/db/queries/overrides.queries.js'
import { listGroupsForRuleVersion } from '../src/db/queries/rule_condition_groups.queries.js'
import { listConditionsForRuleVersion } from '../src/db/queries/rule_conditions.queries.js'
import { listPoliciesForRuleVersion } from '../src/db/queries/rule_version_policies.queries.js'
import { createTestDb } from './helpers/db.js'
import { createFixtures } from './fixtures/index.js'

describe('builders', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('snapshots employee versions forward and closes each range at the next validFrom', async () => {
    const builders = createFixtures(handle.db)
    const co = await builders.company()
    const sales = await builders.department(co, 'Sales')
    const eng = await builders.department(co, 'Engineering')

    const { id, versionIds } = await builders.employee(co, {
      fullName: 'Priya Raman',
      versions: [
        { validFrom: '2023-03-01', departmentId: sales },
        { validFrom: '2024-06-01', departmentId: eng },
      ],
    })

    expect(versionIds).toHaveLength(2)
    const versions = await listCurrentVersionsForEmployee(handle.db, co.companyId, id)
    expect(versions).toHaveLength(2)

    const [first, second] = versions
    expect(first?.validTo).toBe('2024-06-01')
    expect(second?.validTo).toBeNull()
    expect(first?.departmentId).toBe(sales)
    expect(second?.departmentId).toBe(eng)

    // A later version is a full snapshot: it carries the earlier attributes until overridden.
    expect(second?.hireDate).toBe('2023-03-01')
    expect(first?.hireDate).toBe('2023-03-01')
    expect(second?.employmentType).toBe(first?.employmentType)
    expect(second?.payType).toBe(first?.payType)
    expect(second?.country).toBe(first?.country)
    expect(second?.state).toBe(first?.state)
    expect(second?.workLocationId).toBe(first?.workLocationId)
    expect(second?.positionType).toBe(first?.positionType)
    expect(second?.positionLevel).toBe(first?.positionLevel)
    expect(second?.workMode).toBe(first?.workMode)
    expect(second?.managerId).toBe(first?.managerId)

    // recorded_at comes from the injected clock, never the wall clock.
    expect(first?.recordedAt).toEqual(new Date('2026-12-06T12:00:00Z'))
    expect(second?.recordedAt).toEqual(new Date('2026-12-06T12:00:00Z'))
  })

  it('puts employees without a department in one lazily created General department', async () => {
    const builders = createFixtures(handle.db)
    const co = await builders.company()

    const first = await builders.employee(co, {
      fullName: 'Sam Ortiz',
      versions: [{ validFrom: '2024-12-07' }],
    })
    const second = await builders.employee(co, {
      fullName: 'Ada Chen',
      versions: [{ validFrom: '2025-02-01' }],
    })

    const general = (await listLiveDepartments(handle.db, co.companyId)).filter(
      (department) => department.name === 'General',
    )
    expect(general).toHaveLength(1)

    const firstVersion = (
      await listCurrentVersionsForEmployee(handle.db, co.companyId, first.id)
    )[0]
    const secondVersion = (
      await listCurrentVersionsForEmployee(handle.db, co.companyId, second.id)
    )[0]
    expect(firstVersion?.departmentId).toBe(general[0]?.id)
    expect(secondVersion?.departmentId).toBe(general[0]?.id)
  })

  it('writes include and exclude condition groups with their conditions', async () => {
    const builders = createFixtures(handle.db)
    const co = await builders.company()
    const category = await builders.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const policy = await builders.policy(co, category, 'Monthly')

    const { versionId } = await builders.rule(co, {
      name: 'US monthly',
      validFrom: '2024-01-01',
      priority: 10,
      policies: [policy],
      include: [
        [
          ['country', 'eq', 'US'],
          ['employment_type', 'eq', 'full_time'],
        ],
        [['department', 'in', ['Sales', 'Engineering']]],
      ],
      exclude: [[['position_level', 'gt', 70]]],
    })

    const groups = await listGroupsForRuleVersion(handle.db, co.companyId, versionId)
    const includes = groups.filter((group) => group.kind === 'include')
    const excludes = groups.filter((group) => group.kind === 'exclude')
    expect(includes.map((group) => group.position)).toEqual([0, 1])
    expect(excludes.map((group) => group.position)).toEqual([0])

    const conditions = await listConditionsForRuleVersion(handle.db, co.companyId, versionId)
    expect(conditions).toHaveLength(4)
    expect(conditions.map((condition) => condition.position)).toContain(1)
    expect(conditions.every((condition) => condition.ruleVersionId === versionId)).toBe(true)

    // A scalar value is stored as a one-element array; an array value as given.
    const country = conditions.find((condition) => condition.field === 'country')
    const department = conditions.find((condition) => condition.field === 'department')
    const level = conditions.find((condition) => condition.field === 'position_level')
    expect(country?.values).toEqual(['US'])
    expect(department?.values).toEqual(['Sales', 'Engineering'])
    expect(level?.values).toEqual([70])

    // Each condition sits inside a group of its kind, numbered from 0 within that group.
    const conditionsByGroup = new Map<string, number[]>()
    for (const condition of conditions) {
      const positions = conditionsByGroup.get(condition.groupId) ?? []
      positions.push(condition.position)
      conditionsByGroup.set(condition.groupId, positions)
    }
    expect(conditionsByGroup.size).toBe(3)
    for (const positions of conditionsByGroup.values()) {
      expect(positions).toEqual(positions.map((_, index) => index))
    }

    const policies = await listPoliciesForRuleVersion(handle.db, co.companyId, versionId)
    expect(policies.map((row) => row.policyId)).toEqual([policy.id])
  })

  it('writes one empty include group for a rule that everyone matches', async () => {
    const builders = createFixtures(handle.db)
    const co = await builders.company()
    const category = await builders.category(co, { key: 'app_access', cardinality: 'many' })
    const policy = await builders.policy(co, category, 'Slack')

    const { versionId } = await builders.rule(co, {
      name: 'Everyone gets Slack',
      validFrom: '2024-01-01',
      priority: null,
      policies: [policy],
      include: [[]],
    })

    const groups = await listGroupsForRuleVersion(handle.db, co.companyId, versionId)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.kind).toBe('include')
    expect(groups[0]?.position).toBe(0)
    expect(await listConditionsForRuleVersion(handle.db, co.companyId, versionId)).toHaveLength(0)
  })

  it('refuses two policies of one one-category but accepts two of a many-category', async () => {
    const builders = createFixtures(handle.db)
    const co = await builders.company()

    const one = await builders.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const weekly = await builders.policy(co, one, 'Weekly')
    const monthly = await builders.policy(co, one, 'Monthly')
    const { ruleId } = await builders.rule(co, {
      name: 'Pay schedule',
      validFrom: '2020-01-01',
      validTo: '2024-01-01',
      priority: 10,
      policies: [weekly],
      include: [[]],
    })

    await expect(
      builders.ruleVersion(co, ruleId, {
        version: 2,
        validFrom: '2024-01-01',
        priority: 10,
        policies: [weekly, monthly],
        include: [[]],
      }),
    ).rejects.toThrow('two policies of one one-category in a rule version')

    const many = await builders.category(co, { key: 'app_access', cardinality: 'many' })
    const slack = await builders.policy(co, many, 'Slack')
    const figma = await builders.policy(co, many, 'Figma')
    const { versionId } = await builders.rule(co, {
      name: 'App access',
      validFrom: '2024-01-01',
      priority: 20,
      policies: [slack, figma],
      include: [[]],
    })

    const policies = await listPoliciesForRuleVersion(handle.db, co.companyId, versionId)
    expect(policies.map((row) => row.policyId).toSorted()).toEqual([figma.id, slack.id].toSorted())
  })

  it('copies the category and its cardinality onto an override', async () => {
    const builders = createFixtures(handle.db)
    const co = await builders.company()
    const employee = await builders.employee(co, {
      fullName: 'Nina Patel',
      versions: [{ validFrom: '2024-01-01' }],
    })

    const one = await builders.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const monthly = await builders.policy(co, one, 'Monthly')
    const pinned = await builders.override(co, {
      employeeId: employee.id,
      policyId: monthly.id,
      kind: 'pin',
      validFrom: '2024-02-01',
      reason: 'Signed agreement',
    })

    const many = await builders.category(co, { key: 'app_access', cardinality: 'many' })
    const figma = await builders.policy(co, many, 'Figma')
    const blocked = await builders.override(co, {
      employeeId: employee.id,
      policyId: figma.id,
      kind: 'block',
      validFrom: '2024-02-01',
      reason: 'No design seat',
    })

    const pin = await getOverrideById(handle.db, co.companyId, pinned)
    expect(pin?.categoryId).toBe(one.id)
    expect(pin?.single).toBe(true)
    expect(pin?.recordedAt).toEqual(new Date('2026-12-06T12:00:00Z'))

    const block = await getOverrideById(handle.db, co.companyId, blocked)
    expect(block?.categoryId).toBe(many.id)
    expect(block?.single).toBe(false)
  })

  it('refuses a category default whose policy belongs to another category', async () => {
    const builders = createFixtures(handle.db)
    const co = await builders.company()
    const pay = await builders.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const vacation = await builders.category(co, { key: 'vacation', cardinality: 'one' })
    const monthly = await builders.policy(co, pay, 'Monthly')

    await expect(
      builders.categoryDefault(co, vacation, monthly, { validFrom: '2024-01-01' }),
    ).rejects.toThrow('policy does not belong to category')

    const weekly = await builders.policy(co, pay, 'Weekly')
    const defaultId = await builders.categoryDefault(co, pay, weekly, { validFrom: '2024-01-01' })
    const row = await getCategoryDefaultById(handle.db, co.companyId, defaultId)
    expect(row?.categoryId).toBe(pay.id)
    expect(row?.policyId).toBe(weekly.id)
    expect(row?.validTo).toBeNull()
  })

  it('writes every fixture row scoped to its own company', async () => {
    const builders = createFixtures(handle.db)
    const first = await builders.company()
    const second = await builders.company()
    expect(first.companyId).not.toBe(second.companyId)
    expect(first.timezone).toBe('America/Los_Angeles')

    const employee = await builders.employee(first, {
      fullName: 'Priya Raman',
      versions: [{ validFrom: '2023-03-01' }],
    })

    expect(await getEmployeeById(handle.db, first.companyId, employee.id)).toBeDefined()
    expect(await getEmployeeById(handle.db, second.companyId, employee.id)).toBeUndefined()
  })
})
