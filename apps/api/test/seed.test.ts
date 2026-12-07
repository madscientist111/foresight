import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createAuth, type Auth } from '../src/auth/auth.js'
import type { Db, DbHandle } from '../src/db/client.js'
import { getCategoryByKey } from '../src/db/queries/categories.queries.js'
import { listCurrentDefaultsForCategory } from '../src/db/queries/category_defaults.queries.js'
import { getDepartmentById } from '../src/db/queries/departments.queries.js'
import { listCurrentVersionsForEmployee } from '../src/db/queries/employee_versions.queries.js'
import { getEmployeeByEmail } from '../src/db/queries/employees.queries.js'
import { listCurrentMembershipsForEmployee } from '../src/db/queries/group_memberships.queries.js'
import { getGroupById } from '../src/db/queries/groups.queries.js'
import { listCurrentOverridesForEmployee } from '../src/db/queries/overrides.queries.js'
import { getPolicyById } from '../src/db/queries/policies.queries.js'
import { listCurrentVersionsForRule } from '../src/db/queries/rule_versions.queries.js'
import { listRules } from '../src/db/queries/rules.queries.js'
import { SEED_COMPANY_ID } from '../src/db/seed-data.js'
import { seed, type SeedResult } from '../src/db/seed.js'
import { createPinnedClock } from '../src/lib/clock.js'
import { createSilentLogger } from '../src/lib/logger.js'
import { createTestDb } from './helpers/db.js'

/** PGlite returns `{ rows }`, node-postgres a result object; accept both. */
const rowsOf = <T = Record<string, unknown>>(result: unknown): T[] => {
  if (Array.isArray(result)) return result as T[]
  if (result !== null && typeof result === 'object' && 'rows' in result) {
    const rows = (result as { rows?: T[] }).rows
    return rows ?? []
  }
  return []
}

const TABLE_NAMES = [
  'account',
  'assignment_changes',
  'categories',
  'category_defaults',
  'departments',
  'employee_versions',
  'employees',
  'events',
  'group_memberships',
  'groups',
  'member',
  'nightly_runs',
  'organization',
  'overrides',
  'policies',
  'policy_assignments',
  'recompute_jobs',
  'rule_condition_groups',
  'rule_conditions',
  'rule_version_policies',
  'rule_versions',
  'rules',
  'user',
  'work_locations',
] as const

const countRows = async (db: Db, table: string): Promise<number> => {
  const rows = rowsOf<{ count: number }>(
    await db.execute(sql.raw(`select count(*)::int as count from "${table}"`)),
  )
  return rows[0]?.count ?? -1
}

const snapshotCounts = async (db: Db): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {}
  for (const table of TABLE_NAMES) counts[table] = await countRows(db, table)
  return counts
}

type CurrentVersion = { employeeId: string; managerId: string | null; validFrom: string }

describe('demo seed', () => {
  let handle: DbHandle
  let auth: Auth
  let firstRun: SeedResult

  const seedAgain = (): Promise<SeedResult> =>
    seed({
      db: handle.db,
      clock: createPinnedClock('2026-12-06'),
      logger: createSilentLogger(),
      auth,
    })

  const employeeByEmail = async (local: string) => {
    const employee = await getEmployeeByEmail(handle.db, SEED_COMPANY_ID, `${local}@acme.test`)
    if (!employee) throw new Error(`seed test: ${local}@acme.test not found`)
    return employee
  }

  const currentVersions = async (local: string) =>
    listCurrentVersionsForEmployee(handle.db, SEED_COMPANY_ID, (await employeeByEmail(local)).id)

  const currentVersionRows = async (): Promise<CurrentVersion[]> => {
    const rows = rowsOf<{ employee_id: string; manager_id: string | null; valid_from: string }>(
      await handle.db.execute(sql`
        select employee_id, manager_id, valid_from::text as valid_from
        from employee_versions
        where company_id = ${SEED_COMPANY_ID} and superseded_at is null
      `),
    )
    return rows.map((row) => ({
      employeeId: row.employee_id,
      managerId: row.manager_id,
      validFrom: row.valid_from,
    }))
  }

  beforeAll(async () => {
    handle = await createTestDb()
    auth = createAuth({
      db: handle.db,
      secret: 'test-secret-test-secret-test-secret-00',
      baseURL: 'http://localhost:8787',
    })
    firstRun = await seedAgain()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('creates the demo company with the expected counts', () => {
    expect(firstRun).toEqual({
      created: true,
      companyId: SEED_COMPANY_ID,
      counts: {
        departments: 4,
        workLocations: 4,
        groups: 2,
        categories: 5,
        policies: 16,
        rules: 14,
        employees: 20,
        overrides: 2,
      },
      users: [
        { email: 'hr@acme.test', created: true },
        { email: 'owner@acme.test', created: true },
        { email: 'priya@acme.test', created: true },
        { email: 'sam@acme.test', created: true },
        { email: 'hr@globex.test', created: true },
        { email: 'multi@acme.test', created: true },
      ],
    })
  })

  it('is idempotent: a second run writes nothing', async () => {
    const before = await snapshotCounts(handle.db)
    const secondRun = await seedAgain()

    expect(secondRun.created).toBe(false)
    expect(secondRun.companyId).toBe(SEED_COMPANY_ID)
    expect(secondRun.counts).toEqual(firstRun.counts)
    expect(secondRun.users.map((user) => user.created)).toEqual(firstRun.users.map(() => false))
    expect(await snapshotCounts(handle.db)).toEqual(before)
  })

  it('gives Priya two current versions: Sales, then Engineering', async () => {
    const versions = await currentVersions('priya')
    expect(versions).toHaveLength(2)

    const [sales, engineering] = versions
    const salesDepartment = await getDepartmentById(handle.db, SEED_COMPANY_ID, sales!.departmentId)
    const engineeringDepartment = await getDepartmentById(
      handle.db,
      SEED_COMPANY_ID,
      engineering!.departmentId,
    )

    expect(sales).toMatchObject({
      validFrom: '2023-03-01',
      validTo: '2024-06-01',
      hireDate: '2023-03-01',
    })
    expect(salesDepartment?.name).toBe('Sales')
    expect(engineering).toMatchObject({
      validFrom: '2024-06-01',
      validTo: null,
      hireDate: '2023-03-01',
    })
    expect(engineeringDepartment?.name).toBe('Engineering')
  })

  it('gives Sam a current Figma beta membership and a BLOCK override on the Figma policy', async () => {
    const sam = await employeeByEmail('sam')
    const versions = await currentVersions('sam')
    expect(versions).toHaveLength(1)
    expect(versions[0]).toMatchObject({ hireDate: '2024-12-07', state: 'TX' })

    const memberships = await listCurrentMembershipsForEmployee(handle.db, SEED_COMPANY_ID, sam.id)
    expect(memberships).toHaveLength(1)
    const group = await getGroupById(handle.db, SEED_COMPANY_ID, memberships[0]!.groupId)
    expect(group?.name).toBe('Figma beta')

    const overrides = await listCurrentOverridesForEmployee(handle.db, SEED_COMPANY_ID, sam.id)
    expect(overrides).toHaveLength(1)
    const override = overrides[0]!
    const policy = await getPolicyById(handle.db, SEED_COMPANY_ID, override.policyId)
    expect(policy?.name).toBe('Figma')
    expect(override).toMatchObject({
      kind: 'block',
      validFrom: '2026-01-01',
      validTo: null,
      reason: 'licence review',
    })
  })

  it('lists Dana as the only person Ana manages', async () => {
    const ana = await employeeByEmail('ana')
    const dana = await employeeByEmail('dana')

    const rows = rowsOf<{ employee_id: string }>(
      await handle.db.execute(sql`
        select employee_id
        from employee_versions
        where company_id = ${SEED_COMPANY_ID}
          and manager_id = ${ana.id}
          and superseded_at is null
      `),
    )

    expect(rows.map((row) => row.employee_id)).toEqual([dana.id])
  })

  it('starts Nina on 2027-01-05', async () => {
    const versions = await currentVersions('nina')
    expect(versions).toHaveLength(1)
    expect(versions[0]).toMatchObject({ validFrom: '2027-01-05', validTo: null })
  })

  it('pins Omar to pay_schedule/Monthly from 2025-01-01', async () => {
    const omar = await employeeByEmail('omar')
    const paySchedule = await getCategoryByKey(handle.db, SEED_COMPANY_ID, 'pay_schedule')
    const overrides = await listCurrentOverridesForEmployee(handle.db, SEED_COMPANY_ID, omar.id)

    expect(overrides).toHaveLength(1)
    const override = overrides[0]!
    const policy = await getPolicyById(handle.db, SEED_COMPANY_ID, override.policyId)
    expect(policy?.name).toBe('Monthly')
    expect(override).toMatchObject({
      categoryId: paySchedule?.id,
      kind: 'pin',
      single: true,
      validFrom: '2025-01-01',
      validTo: null,
    })
  })

  it("ends Tom's version on 2026-10-01", async () => {
    const versions = await currentVersions('tom')
    expect(versions).toHaveLength(1)
    expect(versions[0]).toMatchObject({ validFrom: '2022-04-01', validTo: '2026-10-01' })
  })

  it('has an acyclic manager graph that ends at Grace', async () => {
    const grace = await employeeByEmail('grace')
    const current = await currentVersionRows()

    const latest = new Map<string, CurrentVersion>()
    for (const version of current) {
      const existing = latest.get(version.employeeId)
      if (!existing || version.validFrom > existing.validFrom) {
        latest.set(version.employeeId, version)
      }
    }

    for (const version of current) {
      const seen = new Set<string>()
      let managerId = version.managerId
      let rootId = version.employeeId
      let steps = 0

      while (managerId !== null) {
        expect(seen.has(managerId), `manager cycle through ${managerId}`).toBe(false)
        seen.add(managerId)

        const manager = latest.get(managerId)
        expect(manager, `missing current version for manager ${managerId}`).toBeDefined()
        if (!manager) break

        rootId = managerId
        managerId = manager.managerId
        steps += 1
        expect(steps).toBeLessThanOrEqual(20)
      }

      expect(rootId).toBe(grace.id)
    }
  })

  it('gives US bi-weekly two current versions with the documented ranges and priority', async () => {
    const rules = await listRules(handle.db, SEED_COMPANY_ID)
    const rule = rules.find((row) => row.name === 'US bi-weekly')
    if (!rule) throw new Error('seed test: US bi-weekly not found')

    const versions = await listCurrentVersionsForRule(handle.db, SEED_COMPANY_ID, rule.id)
    expect(versions).toHaveLength(2)
    expect(versions[0]).toMatchObject({
      version: 1,
      validFrom: '2020-01-01',
      validTo: '2024-01-01',
      priority: null,
    })
    expect(versions[1]).toMatchObject({
      version: 2,
      validFrom: '2024-01-01',
      validTo: null,
      priority: 10,
    })
  })

  it('sets category defaults as documented', async () => {
    const holiday = await getCategoryByKey(handle.db, SEED_COMPANY_ID, 'holiday_calendar')
    const paySchedule = await getCategoryByKey(handle.db, SEED_COMPANY_ID, 'pay_schedule')
    const vacation = await getCategoryByKey(handle.db, SEED_COMPANY_ID, 'vacation')
    if (!holiday || !paySchedule || !vacation) throw new Error('seed test: category missing')

    expect(await listCurrentDefaultsForCategory(handle.db, SEED_COMPANY_ID, holiday.id)).toEqual([])

    const payDefaults = await listCurrentDefaultsForCategory(
      handle.db,
      SEED_COMPANY_ID,
      paySchedule.id,
    )
    expect(payDefaults).toHaveLength(1)
    expect(payDefaults[0]).toMatchObject({ validFrom: '2020-01-01', validTo: null })
    expect((await getPolicyById(handle.db, SEED_COMPANY_ID, payDefaults[0]!.policyId))?.name).toBe(
      'Monthly',
    )

    const vacationDefaults = await listCurrentDefaultsForCategory(
      handle.db,
      SEED_COMPANY_ID,
      vacation.id,
    )
    expect(vacationDefaults).toHaveLength(1)
    expect(
      (await getPolicyById(handle.db, SEED_COMPANY_ID, vacationDefaults[0]!.policyId))?.name,
    ).toBe('15 days')
  })

  it('writes no outputs: no assignments, changes, events or jobs', async () => {
    for (const table of ['policy_assignments', 'assignment_changes', 'events', 'recompute_jobs']) {
      expect(await countRows(handle.db, table)).toBe(0)
    }
  })
})
