import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  CategoryDefaultList,
  CreateCategoryDefaultResponse,
  ProblemDetails,
} from '@foresight/contracts'
import { listEventsForEntity } from '../../src/db/queries/events.queries.js'
import { listAssignmentsForEmployee } from '../../src/db/queries/policy_assignments.queries.js'
import { getRecomputeJobById, listQueuedJobs } from '../../src/db/queries/recompute_jobs.queries.js'
import { categoryDefaults, policies } from '../../src/db/schema/reference.js'
import type { CategoryDefault as CategoryDefaultRow } from '../../src/db/schema/reference.js'
import { events, type Event, type RecomputeJob } from '../../src/db/schema/system.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn, TEST_ORIGIN } from '../helpers/auth.js'
import {
  createFixtures,
  type CategoryRef,
  type CompanyRef,
  type Fixtures,
  type PolicyRef,
} from '../fixtures/index.js'
import { TODAY, createTestClock, createTestRecompute } from '../recompute/helpers.js'

type FxUser = Awaited<ReturnType<Fixtures['user']>>

const jsonRequest = (method: 'POST', body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
  body: JSON.stringify(body),
})

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

/** The policy/range triple a default row (or its view) stands for. */
const tripleOf = (row: { policyId: string; validFrom: string; validTo: string | null }) =>
  [row.policyId, row.validFrom, row.validTo] as const

describe('category default routes', () => {
  let t: TestApp
  let fx: Fixtures

  let coA: CompanyRef
  let coB: CompanyRef

  // One category per concern, so a test's rows never overlap another test's rows.
  let vacation: CategoryRef
  let parking: CategoryRef
  let meal: CategoryRef
  let dto: CategoryRef
  let shift: CategoryRef

  let fifteen: PolicyRef
  let twenty: PolicyRef
  let garage: PolicyRef
  let street: PolicyRef
  let lunch: PolicyRef
  let dtoOld: PolicyRef
  let dayShift: PolicyRef
  let nightShift: PolicyRef

  let hrA: FxUser
  let hrB: FxUser
  let employeeUser: FxUser

  let hrCookie: string
  let employeeCookie: string
  let hrBCookie: string

  const asHr = (path: string, init?: RequestInit): Promise<Response> =>
    asUser(t.app, hrCookie)(path, init)

  const setDefault = (categoryId: string, body: unknown): Promise<Response> =>
    asHr(`/api/categories/${categoryId}/defaults`, jsonRequest('POST', body))

  /** Every default row of a category, superseded ones included, ordered by validFrom. */
  const defaultRowsFor = (categoryId: string): Promise<CategoryDefaultRow[]> =>
    t.db
      .select()
      .from(categoryDefaults)
      .where(
        and(
          eq(categoryDefaults.companyId, coA.companyId),
          eq(categoryDefaults.categoryId, categoryId),
        ),
      )
      .orderBy(asc(categoryDefaults.validFrom), asc(categoryDefaults.id))

  const currentDefaultsFor = async (categoryId: string): Promise<CategoryDefaultRow[]> =>
    (await defaultRowsFor(categoryId)).filter((row) => row.supersededAt === null)

  /** Every audit row this resource wrote in company A, for the "no event was added" assertions. */
  const categoryEvents = (): Promise<Event[]> =>
    t.db
      .select()
      .from(events)
      .where(and(eq(events.companyId, coA.companyId), eq(events.entityType, 'category')))
      .orderBy(asc(events.createdAt), asc(events.id))

  const jobOf = async (jobId: string | null): Promise<RecomputeJob | undefined> => {
    if (jobId === null) throw new Error('the response carried no jobId')
    return getRecomputeJobById(t.db, coA.companyId, jobId)
  }

  const queuedCatJobs = async (categoryId: string): Promise<RecomputeJob[]> =>
    (await listQueuedJobs(t.db, coA.companyId)).filter(
      (row) => row.scopeKey === `cat:${categoryId}`,
    )

  beforeAll(async () => {
    t = await createTestApp()
    fx = createFixtures(t.db, { auth: t.auth })

    coA = await fx.company({ name: 'Alpha', slug: 'alpha' })
    coB = await fx.company({ name: 'Beta', slug: 'beta', timezone: 'Europe/London' })

    vacation = await fx.category(coA, { key: 'vacation', cardinality: 'one' })
    parking = await fx.category(coA, { key: 'parking', cardinality: 'one' })
    meal = await fx.category(coA, { key: 'meal', cardinality: 'many' })
    dto = await fx.category(coA, { key: 'dto', cardinality: 'one' })
    shift = await fx.category(coA, { key: 'shift', cardinality: 'one' })

    fifteen = await fx.policy(coA, vacation, '15 days')
    twenty = await fx.policy(coA, vacation, '20 days')
    garage = await fx.policy(coA, parking, 'Garage')
    street = await fx.policy(coA, parking, 'Street permit')
    lunch = await fx.policy(coA, meal, 'Lunch')
    dtoOld = await fx.policy(coA, dto, 'Old DTO')
    dayShift = await fx.policy(coA, shift, 'Day shift')
    nightShift = await fx.policy(coA, shift, 'Night shift')

    // Archived through a direct update: the archive endpoint belongs to another worker.
    const archivedAt = new Date('2026-12-01T12:00:00Z')
    await t.db
      .update(policies)
      .set({ archivedAt, updatedAt: archivedAt })
      .where(eq(policies.id, dtoOld.id))

    hrA = await fx.user(coA, {
      email: 'hr-a@alpha.test',
      role: 'hr_admin',
      password: 'pw-hrA-123456',
    })
    hrB = await fx.user(coB, {
      email: 'hr-b@beta.test',
      role: 'hr_admin',
      password: 'pw-hrB-123456',
    })
    employeeUser = await fx.user(coA, {
      email: 'eva@alpha.test',
      role: 'employee',
      password: 'pw-employeeA-123456',
    })

    hrCookie = await signIn(t.app, hrA.email, hrA.password)
    employeeCookie = await signIn(t.app, employeeUser.email, employeeUser.password)
    hrBCookie = await signIn(t.app, hrB.email, hrB.password)
  })

  afterAll(async () => {
    await t.close()
  })

  it('C7: splices a new default over the old one and recomputes the affected employees', async () => {
    const oldDefaultId = await fx.categoryDefault(coA, vacation, fifteen, {
      validFrom: '2020-01-01',
    })
    const employee = await fx.employee(coA, {
      fullName: 'Eva Ellis',
      email: 'eva.ellis@alpha.test',
      versions: [{ validFrom: '2024-01-01' }],
    })

    // The clock's real instant decides which queued jobs the worker may claim; the business date
    // stays pinned to the demo date, so "today" is 2026-12-06 all the way through.
    const clock = createTestClock(TODAY)
    const recompute = createTestRecompute(t.db, clock)

    // The state before the change: nothing but the 15-day default, open since the hire.
    await fx.job(coA, { type: 'employees', ids: [employee.id], from: '2024-01-01' })
    expect(await recompute.drain()).toBeGreaterThan(0)
    const before = (await listAssignmentsForEmployee(t.db, coA.companyId, employee.id)).filter(
      (row) => row.categoryId === vacation.id,
    )
    expect(before.map((row) => [row.policyId, row.validFrom, row.validTo])).toEqual([
      [fifteen.id, '2024-01-01', null],
    ])

    const res = await setDefault(vacation.id, {
      policyId: twenty.id,
      validFrom: '2026-03-01',
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as CreateCategoryDefaultResponse

    expect(body.default).toMatchObject({
      categoryId: vacation.id,
      policyId: twenty.id,
      validFrom: '2026-03-01',
      validTo: null,
      supersededAt: null,
    })
    expect(body.default.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    const old = (await defaultRowsFor(vacation.id)).find((row) => row.id === oldDefaultId)
    expect(old?.supersededAt).not.toBeNull()

    const current = await currentDefaultsFor(vacation.id)
    expect(current.map(tripleOf)).toEqual([
      [fifteen.id, '2020-01-01', body.default.validFrom],
      [twenty.id, '2026-03-01', null],
    ])

    const recorded = await listEventsForEntity(t.db, coA.companyId, 'category', vacation.id)
    expect(recorded).toHaveLength(1)
    const event = recorded[0]
    if (event === undefined) throw new Error('the default write recorded no event')
    expect(event).toMatchObject({ action: 'category.default_set', actorId: hrA.id })

    const beforeDefaults = (event.before as { defaults: CategoryDefaultRow[] }).defaults
    expect(beforeDefaults.map(tripleOf)).toEqual([[fifteen.id, '2020-01-01', null]])

    const afterDefaults = (event.after as { defaults: CategoryDefaultRow[] }).defaults
    expect(afterDefaults.map(tripleOf)).toEqual([
      [fifteen.id, '2020-01-01', '2026-03-01'],
      [twenty.id, '2026-03-01', null],
    ])

    const job = await jobOf(body.jobId)
    expect(job).toMatchObject({ status: 'queued', scopeKey: `cat:${vacation.id}` })
    expect(job?.scope).toEqual({ type: 'cat', categoryId: vacation.id, from: '2026-03-01' })
    expect((await queuedCatJobs(vacation.id)).map((row) => row.id)).toEqual([body.jobId])

    // The worker moves today's date on to the instant the write happened, so the job it queued is
    // claimable; the business date it plans with is still the pinned 2026-12-06.
    clock.set(new Date())
    expect(await recompute.drain()).toBeGreaterThan(0)

    const after = (await listAssignmentsForEmployee(t.db, coA.companyId, employee.id)).filter(
      (row) => row.categoryId === vacation.id,
    )
    expect(after.map((row) => [row.policyId, row.source, row.validFrom, row.validTo])).toEqual([
      [fifteen.id, 'default', '2024-01-01', '2026-03-01'],
      [twenty.id, 'default', '2026-03-01', null],
    ])
  })

  it('lists the current defaults ordered by validFrom', async () => {
    await fx.categoryDefault(coA, parking, garage, {
      validFrom: '2020-01-01',
      validTo: '2025-01-01',
    })
    await fx.categoryDefault(coA, parking, street, { validFrom: '2025-01-01' })

    const res = await asHr(`/api/categories/${parking.id}/defaults`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as CategoryDefaultList

    expect(body.items.map(tripleOf)).toEqual([
      [garage.id, '2020-01-01', '2025-01-01'],
      [street.id, '2025-01-01', null],
    ])
  })

  it('refuses a default on a many category with 422 default_on_many_category', async () => {
    const before = await categoryEvents()

    const res = await setDefault(meal.id, { policyId: lunch.id, validFrom: '2026-03-01' })

    expect(res.status).toBe(422)
    expect((await problemOf(res)).code).toBe('default_on_many_category')
    expect(await defaultRowsFor(meal.id)).toHaveLength(0)
    expect((await categoryEvents()).map((row) => row.id)).toEqual(before.map((row) => row.id))
  })

  it('refuses a policy of another category with 422 policy_not_in_category', async () => {
    const res = await setDefault(parking.id, { policyId: lunch.id, validFrom: '2026-03-01' })

    expect(res.status).toBe(422)
    const problem = await problemOf(res)
    expect(problem.code).toBe('policy_not_in_category')
    expect(problem.errors?.map((error) => error.path)).toContain('body.policyId')
  })

  it('refuses an archived policy with 422 policy_not_in_category', async () => {
    const res = await setDefault(dto.id, { policyId: dtoOld.id, validFrom: '2026-03-01' })

    expect(res.status).toBe(422)
    expect((await problemOf(res)).code).toBe('policy_not_in_category')
  })

  it('refuses an unknown policy with 422 policy_not_in_category', async () => {
    const res = await setDefault(parking.id, { policyId: uuidv7(), validFrom: '2026-03-01' })

    expect(res.status).toBe(422)
    expect((await problemOf(res)).code).toBe('policy_not_in_category')
  })

  it('refuses a range that ends before it starts with 422 validation_error', async () => {
    const res = await setDefault(parking.id, {
      policyId: street.id,
      validFrom: '2026-05-01',
      validTo: '2026-05-01',
    })

    expect(res.status).toBe(422)
    const problem = await problemOf(res)
    expect(problem.code).toBe('validation_error')
    expect(problem.errors?.map((error) => error.path)).toContain('body.validTo')
  })

  it('refuses an unknown body key with 422 validation_error', async () => {
    const res = await setDefault(parking.id, {
      policyId: street.id,
      validFrom: '2026-05-01',
      note: 'nope',
    })

    expect(res.status).toBe(422)
    const problem = await problemOf(res)
    expect(problem.code).toBe('validation_error')
    expect(problem.errors?.[0]?.path).toBe('body')
    expect(problem.errors?.[0]?.message).toContain('note')
  })

  it('hides a category of another company behind 404', async () => {
    const res = await asUser(t.app, hrBCookie)(
      `/api/categories/${parking.id}/defaults`,
      jsonRequest('POST', { policyId: street.id, validFrom: '2026-03-01' }),
    )

    expect(res.status).toBe(404)
    expect((await problemOf(res)).code).toBe('not_found')
  })

  it('refuses an unknown category with 404', async () => {
    const res = await setDefault(uuidv7(), { policyId: street.id, validFrom: '2026-03-01' })

    expect(res.status).toBe(404)
    expect((await problemOf(res)).code).toBe('not_found')
  })

  it('answers 401 without a session', async () => {
    const res = await t.app.request(
      `/api/categories/${parking.id}/defaults`,
      jsonRequest('POST', { policyId: street.id, validFrom: '2026-03-01' }),
    )

    expect(res.status).toBe(401)
    expect((await problemOf(res)).code).toBe('unauthenticated')
  })

  it('forbids the employee role with 403', async () => {
    const res = await asUser(t.app, employeeCookie)(
      `/api/categories/${parking.id}/defaults`,
      jsonRequest('POST', { policyId: street.id, validFrom: '2026-03-01' }),
    )

    expect(res.status).toBe(403)
    expect((await problemOf(res)).code).toBe('forbidden')
  })

  it('sets the same default again without a duplicate, an overlap or a second job', async () => {
    await fx.categoryDefault(coA, shift, dayShift, { validFrom: '2020-01-01' })

    const body = { policyId: nightShift.id, validFrom: '2026-03-01' }
    const first = await setDefault(shift.id, body)
    expect(first.status).toBe(201)

    const repeat = await setDefault(shift.id, body)
    expect(repeat.status).toBe(201)

    const current = await currentDefaultsFor(shift.id)
    expect(current.map(tripleOf)).toEqual([
      [dayShift.id, '2020-01-01', '2026-03-01'],
      [nightShift.id, '2026-03-01', null],
    ])
    expect(await queuedCatJobs(shift.id)).toHaveLength(1)
  })
})
