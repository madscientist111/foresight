import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAuth } from '../../src/auth/auth.js'
import type { DbHandle } from '../../src/db/client.js'
import { getEmployeeByEmail, listEmployees } from '../../src/db/queries/employees.queries.js'
import { GLOBEX_COMPANY_ID, SEED_COMPANY_ID } from '../../src/db/seed-data.js'
import { seed } from '../../src/db/seed.js'
import { resolveAt } from '../../src/derive/build.js'
import { createDerive, deriveQueries } from '../../src/derive/load.js'
import { createSilentLogger } from '../../src/lib/logger.js'
import { enqueueStartupJobs } from '../../src/recompute/index.js'
import { TEST_AUTH_SECRET, TEST_BASE_URL } from '../helpers/app.js'
import { createTestDb } from '../helpers/db.js'
import {
  TODAY,
  createTestClock,
  createTestRecompute,
  expectNoRowAfterToday,
  snapshot,
} from './helpers.js'

const derive = createDerive({ queries: deriveQueries })

// Today, a date before Priya's department move (2024-06-01), the move itself, Tom's last day and the
// day after (his version ends 2026-10-01), and an ordinary past date.
const DATES = [TODAY, '2024-05-15', '2024-06-01', '2026-09-30', '2026-10-01', '2025-01-01']

const compare = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

// Canonical JSON (sorted keys, undefined dropped): how jsonb gives a reason back.
const canonical = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

describe('start-up recompute of the seed', () => {
  let handle: DbHandle
  const clock = createTestClock()

  const startUp = async () => {
    const recompute = createTestRecompute(handle.db, clock)
    await enqueueStartupJobs({
      db: handle.db,
      clock,
      companyIds: [SEED_COMPANY_ID, GLOBEX_COMPANY_ID],
    })
    return recompute.drain()
  }

  beforeAll(async () => {
    handle = await createTestDb()
    await seed({
      db: handle.db,
      clock,
      logger: createSilentLogger(),
      auth: createAuth({ db: handle.db, secret: TEST_AUTH_SECRET, baseURL: TEST_BASE_URL }),
    })
    await startUp()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('stores, for every seeded employee and date, exactly what the resolver answers on demand (F2)', async () => {
    const { rows } = await snapshot(handle.db, SEED_COMPANY_ID)
    expect(rows.length).toBeGreaterThan(0)
    expectNoRowAfterToday(rows)

    const ctx = await derive.loadCompanyContext(handle.db, SEED_COMPANY_ID)
    const employees = await listEmployees(handle.db, SEED_COMPANY_ID)
    const timelines = await derive.loadEmployeeTimelines(
      handle.db,
      SEED_COMPANY_ID,
      employees.map((employee) => employee.id),
    )

    const mismatches: string[] = []
    for (const employee of employees) {
      const timeline = timelines.get(employee.id)
      if (!timeline) throw new Error(`no timeline for ${employee.email}`)
      for (const date of DATES) {
        const stored = rows
          .filter(
            (row) =>
              row.employeeId === employee.id &&
              row.validFrom <= date &&
              (row.validTo === null || date < row.validTo),
          )
          .map((row) => `${row.categoryId}/${row.policyId}/${row.source}`)
          .toSorted(compare)
        const resolved = resolveAt(ctx, timeline, date)
          .flatMap((decision) =>
            decision.policies.map(
              (policy) => `${decision.categoryId}/${policy.policyId}/${policy.source}`,
            ),
          )
          .toSorted(compare)
        if (JSON.stringify(stored) !== JSON.stringify(resolved)) {
          mismatches.push(`${employee.email} ${date}: stored ${stored} resolved ${resolved}`)
        }
      }
    }
    expect(mismatches).toEqual([])
  })

  it("explains today on every open row: its reason is today's decision for the category", async () => {
    const { rows } = await snapshot(handle.db, SEED_COMPANY_ID)
    const ctx = await derive.loadCompanyContext(handle.db, SEED_COMPANY_ID)
    const priya = await getEmployeeByEmail(handle.db, SEED_COMPANY_ID, 'priya@acme.test')
    if (!priya) throw new Error('no Priya')
    const timeline = await derive.loadEmployeeTimeline(handle.db, SEED_COMPANY_ID, priya.id)
    const today = resolveAt(ctx, timeline, TODAY)

    const open = rows.filter((row) => row.employeeId === priya.id && row.validTo === null)
    expect(open.length).toBeGreaterThan(0)
    for (const row of open) {
      const decision = today.find((entry) => entry.categoryId === row.categoryId)
      expect(row.reason).toEqual(canonical(decision))
    }
  })

  it('a second start on the same database writes nothing', async () => {
    const before = await snapshot(handle.db, SEED_COMPANY_ID)

    await startUp()

    const after = await snapshot(handle.db, SEED_COMPANY_ID)
    expect(after.rows).toEqual(before.rows)
    expect(after.changes).toEqual(before.changes)
  })
})
