import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProblemDetails } from '@foresight/contracts'
import { listChangesForCompany } from '../../src/db/queries/assignment_changes.queries.js'
import { getCategoryByKey } from '../../src/db/queries/categories.queries.js'
import { getEmployeeByEmail } from '../../src/db/queries/employees.queries.js'
import { listLivePoliciesForCategory } from '../../src/db/queries/policies.queries.js'
import { listAssignmentsForCompany } from '../../src/db/queries/policy_assignments.queries.js'
import type { Employee } from '../../src/db/schema/index.js'
import { GLOBEX_COMPANY_ID, SEED_COMPANY_ID, SEED_PASSWORD } from '../../src/db/seed-data.js'
import { seed } from '../../src/db/seed.js'
import { createSystemClock } from '../../src/lib/clock.js'
import { createSilentLogger } from '../../src/lib/logger.js'
import { createRecompute, enqueueStartupJobs } from '../../src/recompute/index.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn, TEST_ORIGIN } from '../helpers/auth.js'

const NIGHTLY_PATH = '/api/admin/nightly'

type Caller = ReturnType<typeof asUser>

type NightlyResponse = { runDates: string[]; jobIds: string[]; today: string }

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const bodyOf = async <T>(res: Response): Promise<T> => (await res.json()) as T

/** Everything a started demo app has: the seed inputs, the first recompute, and no open jobs. */
const bootstrap = async (app: TestApp, clock: TestApp['deps']['clock']): Promise<void> => {
  await seed({ db: app.db, clock, logger: createSilentLogger(), auth: app.auth })
  await enqueueStartupJobs({
    db: app.db,
    clock,
    companyIds: [SEED_COMPANY_ID, GLOBEX_COMPANY_ID],
  })
  await createRecompute({ db: app.db, clock, logger: createSilentLogger() }).drain()
}

describe('nightly route', () => {
  let t: TestApp
  let asHr: Caller
  let asSam: Caller

  const employeeByEmail = async (email: string): Promise<Employee> => {
    const employee = await getEmployeeByEmail(t.db, SEED_COMPANY_ID, email)
    if (employee === undefined) throw new Error(`nightly api test: ${email} not found`)
    return employee
  }

  const vacationCategoryId = async (): Promise<string> => {
    const category = await getCategoryByKey(t.db, SEED_COMPANY_ID, 'vacation')
    if (category === undefined) throw new Error('nightly api test: no vacation category')
    return category.id
  }

  const vacationPolicies = async (): Promise<{ fifteen: string; twenty: string }> => {
    const categoryId = await vacationCategoryId()
    const policies = await listLivePoliciesForCategory(t.db, SEED_COMPANY_ID, categoryId)
    const fifteen = policies.find((policy) => policy.name === '15 days')
    const twenty = policies.find((policy) => policy.name === '20 days')
    if (fifteen === undefined || twenty === undefined) {
      throw new Error('nightly api test: the vacation policies are missing')
    }
    return { fifteen: fifteen.id, twenty: twenty.id }
  }

  beforeAll(async () => {
    t = await createTestApp()
    await bootstrap(t, t.clock)
    asHr = asUser(t.app, await signIn(t.app, 'hr@acme.test', SEED_PASSWORD))
    asSam = asUser(t.app, await signIn(t.app, 'sam@acme.test', SEED_PASSWORD))
  })

  afterAll(async () => {
    await t.close()
  })

  it('refuses an anonymous caller', async () => {
    const res = await t.app.request(NIGHTLY_PATH, {
      ...postJson({ date: '2026-12-07' }),
      headers: { 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
    })

    expect(res.status).toBe(401)
  })

  it('refuses an employee', async () => {
    const res = await asSam(NIGHTLY_PATH, postJson({ date: '2026-12-07' }))

    expect(res.status).toBe(403)
  })

  it('refuses an impossible date, a word and an unknown body key', async () => {
    const impossible = await asHr(NIGHTLY_PATH, postJson({ date: '2026-13-01' }))
    expect(impossible.status).toBe(422)
    expect((await bodyOf<ProblemDetails>(impossible)).code).toBe('validation_error')

    const word = await asHr(NIGHTLY_PATH, postJson({ date: 'tomorrow' }))
    expect(word.status).toBe(422)
    expect((await bodyOf<ProblemDetails>(word)).code).toBe('validation_error')

    const unknownKey = await asHr(NIGHTLY_PATH, postJson({ date: '2026-12-07', extra: 1 }))
    expect(unknownKey.status).toBe(422)
    expect((await bodyOf<ProblemDetails>(unknownKey)).code).toBe('validation_error')
  })

  it('C1: the nightly of 2026-12-07 moves Sam to 20 days and records one notice', async () => {
    const sam = await employeeByEmail('sam@acme.test')
    const vacationId = await vacationCategoryId()
    const { fifteen, twenty } = await vacationPolicies()

    const samVacation = async () =>
      (await listAssignmentsForCompany(t.db, SEED_COMPANY_ID)).filter(
        (row) => row.employeeId === sam.id && row.categoryId === vacationId,
      )
    expect((await samVacation()).map((row) => [row.policyId, row.validTo])).toEqual([
      [fifteen, null],
    ])

    const res = await asHr(NIGHTLY_PATH, postJson({ date: '2026-12-07' }))
    expect(res.status).toBe(200)
    const body = await bodyOf<NightlyResponse>(res)
    expect(body.runDates).toEqual(['2026-12-07'])
    expect(body.jobIds.length).toBeGreaterThan(0)
    expect(body.today).toBe('2026-12-07')
    expect(t.clock.today()).toBe('2026-12-07')

    // The request waits for the jobs on PGlite, so the stored rows are already new.
    expect(
      (await samVacation()).map((row) => [row.policyId, row.source, row.validFrom, row.validTo]),
    ).toEqual([
      [fifteen, 'default', '2024-12-07', '2026-12-07'],
      [twenty, 'rule', '2026-12-07', null],
    ])

    const changes = (await listChangesForCompany(t.db, SEED_COMPANY_ID)).filter(
      (change) => change.categoryId === vacationId && change.effectiveDate === '2026-12-07',
    )
    expect(changes).toHaveLength(1)
    expect(changes[0]?.employeeId).toBe(sam.id)
    expect(changes[0]?.before).toEqual([fifteen])
    expect(changes[0]?.after).toEqual([twenty])

    const changeCount = (await listChangesForCompany(t.db, SEED_COMPANY_ID)).length
    const repeat = await asHr(NIGHTLY_PATH, postJson({ date: '2026-12-07' }))
    expect(repeat.status).toBe(200)
    expect(await bodyOf<NightlyResponse>(repeat)).toEqual({
      runDates: [],
      jobIds: [],
      today: '2026-12-07',
    })
    expect((await listChangesForCompany(t.db, SEED_COMPANY_ID)).length).toBe(changeCount)
  })

  it('a date at or before the last run writes nothing and keeps today', async () => {
    const res = await asHr(NIGHTLY_PATH, postJson({ date: '2026-12-01' }))
    expect(res.status).toBe(200)
    expect(await bodyOf<NightlyResponse>(res)).toEqual({
      runDates: [],
      jobIds: [],
      today: '2026-12-07',
    })
    expect(t.clock.today()).toBe('2026-12-07')
  })

  it('a catch-up run reaches a hire whose first day is inside the span', async () => {
    const nina = await employeeByEmail('nina@acme.test')
    const ninaRows = async () =>
      (await listAssignmentsForCompany(t.db, SEED_COMPANY_ID)).filter(
        (row) => row.employeeId === nina.id,
      )
    expect(await ninaRows()).toEqual([])

    const res = await asHr(NIGHTLY_PATH, postJson({ date: '2027-01-05' }))
    expect(res.status).toBe(200)
    const body = await bodyOf<NightlyResponse>(res)
    expect(body.runDates).toHaveLength(29)
    expect(body.runDates[0]).toBe('2026-12-08')
    expect(body.runDates.at(-1)).toBe('2027-01-05')
    expect(body.today).toBe('2027-01-05')

    const rows = await ninaRows()
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.validFrom === '2027-01-05')).toBe(true)

    const ninaChanges = (await listChangesForCompany(t.db, SEED_COMPANY_ID)).filter(
      (change) => change.employeeId === nina.id,
    )
    expect(ninaChanges.length).toBeGreaterThan(0)
    expect(ninaChanges.every((change) => change.effectiveDate === '2027-01-05')).toBe(true)
  })
})

describe('nightly route with a real clock', () => {
  let t: TestApp
  // 09:00Z is 01:00 in Los Angeles, so the company's today is 2026-12-07.
  const clock = createSystemClock('America/Los_Angeles', {
    now: () => new Date('2026-12-07T09:00:00Z'),
  })

  beforeAll(async () => {
    t = await createTestApp({ clock })
    await bootstrap(t, clock)
  })

  afterAll(async () => {
    await t.close()
  })

  it('refuses a date after the company local today', async () => {
    const asHr = asUser(t.app, await signIn(t.app, 'hr@acme.test', SEED_PASSWORD))

    const res = await asHr(NIGHTLY_PATH, postJson({ date: '2026-12-09' }))

    expect(res.status).toBe(422)
    const problem = await bodyOf<ProblemDetails>(res)
    expect(problem.code).toBe('date_in_future')
    expect(clock.today()).toBe('2026-12-07')
  })
})
