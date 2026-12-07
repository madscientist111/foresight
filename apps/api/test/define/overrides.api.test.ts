import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  CreateOverrideResponse,
  OverrideList,
  PatchOverrideResponse,
  ProblemDetails,
} from '@foresight/contracts'
import { listEventsForEntity } from '../../src/db/queries/events.queries.js'
import { getOverrideById } from '../../src/db/queries/overrides.queries.js'
import { getRecomputeJobById, listQueuedJobs } from '../../src/db/queries/recompute_jobs.queries.js'
import { overrides, type Override as OverrideRow } from '../../src/db/schema/inputs.js'
import { policies } from '../../src/db/schema/reference.js'
import { events, type Event, type RecomputeJob } from '../../src/db/schema/system.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn, TEST_ORIGIN } from '../helpers/auth.js'
import {
  createFixtures,
  type Builders,
  type CategoryRef,
  type CompanyRef,
  type PolicyRef,
} from '../fixtures/index.js'

type FxUser = Awaited<ReturnType<Builders['user']>>
type FxEmployee = Awaited<ReturnType<Builders['employee']>>

/** UUIDv7 as the app makes it: version 7, RFC 9562 variant. */
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const jsonRequest = (method: 'POST' | 'PATCH', body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json', Origin: TEST_ORIGIN },
  body: JSON.stringify(body),
})

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

/** A create body in the shape the route takes, so a test only names what it cares about. */
const pinBody = (
  employeeId: string,
  policyId: string,
  spec: { validFrom: string; validTo?: string | null; kind?: 'pin' | 'block'; reason?: string },
) => ({
  employeeId,
  policyId,
  kind: spec.kind ?? 'pin',
  validFrom: spec.validFrom,
  ...(spec.validTo === undefined ? {} : { validTo: spec.validTo }),
  reason: spec.reason ?? 'retention',
})

describe('override routes', () => {
  let t: TestApp
  let fx: Builders

  let coA: CompanyRef
  let coB: CompanyRef

  let pay: CategoryRef
  let benefits: CategoryRef

  let biweekly: PolicyRef
  let semiMonthly: PolicyRef
  let dental: PolicyRef
  let vision: PolicyRef
  let legacy: PolicyRef

  let hrA: FxUser
  let hrB: FxUser
  let employeeUser: FxUser

  let hrCookie: string
  let employeeCookie: string
  let hrBCookie: string

  const asHr = (path: string, init?: RequestInit): Promise<Response> =>
    asUser(t.app, hrCookie)(path, init)

  const createOverride = (body: unknown): Promise<Response> =>
    asHr('/api/overrides', jsonRequest('POST', body))

  const patchOverride = (overrideId: string, body: unknown): Promise<Response> =>
    asHr(`/api/overrides/${overrideId}`, jsonRequest('PATCH', body))

  /** Fixture rows are the exact state a case needs: an override nobody wrote through the API. */
  const overrideIn = (
    employeeId: string,
    policyId: string,
    spec: {
      kind?: 'pin' | 'block'
      validFrom: string
      validTo?: string | null
      reason?: string
    },
  ): Promise<string> =>
    fx.override(coA, {
      employeeId,
      policyId,
      kind: spec.kind ?? 'pin',
      validFrom: spec.validFrom,
      validTo: spec.validTo ?? null,
      reason: spec.reason ?? 'fixture',
    })

  const employeeNamed = (fullName: string): Promise<FxEmployee> => {
    const local = fullName.trim().toLowerCase().replaceAll(' ', '.')
    return fx.employee(coA, {
      fullName,
      email: `${local}@alpha.test`,
      versions: [{ validFrom: '2024-01-01' }],
    })
  }

  const overrideRowsFor = (employeeId: string): Promise<OverrideRow[]> =>
    t.db
      .select()
      .from(overrides)
      .where(and(eq(overrides.companyId, coA.companyId), eq(overrides.employeeId, employeeId)))
      .orderBy(asc(overrides.validFrom), asc(overrides.id))

  /** Every audit row this resource wrote in company A, for the "no event was added" assertions. */
  const overrideEvents = (): Promise<Event[]> =>
    t.db
      .select()
      .from(events)
      .where(and(eq(events.companyId, coA.companyId), eq(events.entityType, 'override')))
      .orderBy(asc(events.createdAt), asc(events.id))

  const jobOf = async (jobId: string | null): Promise<RecomputeJob | undefined> => {
    if (jobId === null) throw new Error('the response carried no jobId')
    return getRecomputeJobById(t.db, coA.companyId, jobId)
  }

  beforeAll(async () => {
    t = await createTestApp()
    fx = createFixtures(t.db, { auth: t.auth })

    coA = await fx.company({ name: 'Alpha', slug: 'alpha' })
    coB = await fx.company({ name: 'Beta', slug: 'beta', timezone: 'Europe/London' })

    pay = await fx.category(coA, { key: 'pay_schedule', cardinality: 'one' })
    benefits = await fx.category(coA, { key: 'benefits', cardinality: 'many' })

    biweekly = await fx.policy(coA, pay, 'Bi-weekly')
    semiMonthly = await fx.policy(coA, pay, 'Semi-monthly')
    dental = await fx.policy(coA, benefits, 'Dental')
    vision = await fx.policy(coA, benefits, 'Vision')
    legacy = await fx.policy(coA, pay, 'Legacy pay')

    // Archived through a direct update: the archive endpoint belongs to another worker.
    const archivedAt = new Date('2026-12-01T12:00:00Z')
    await t.db
      .update(policies)
      .set({ archivedAt, updatedAt: archivedAt })
      .where(eq(policies.id, legacy.id))

    // One employee per concern, so a test's rows never overlap another test's rows.
    const sam = await employeeNamed('Sam Silva')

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
      email: 'sam@alpha.test',
      role: 'employee',
      password: 'pw-employeeA-123456',
      employeeId: sam.id,
    })

    hrCookie = await signIn(t.app, hrA.email, hrA.password)
    employeeCookie = await signIn(t.app, employeeUser.email, employeeUser.password)
    hrBCookie = await signIn(t.app, hrB.email, hrB.password)
  })

  afterAll(async () => {
    await t.close()
  })

  describe('POST /api/overrides', () => {
    it('pins a policy and recomputes from a start in the past', async () => {
      const employee = await employeeNamed('Priya Patel')
      const res = await createOverride(
        pinBody(employee.id, biweekly.id, { validFrom: '2026-01-01' }),
      )

      expect(res.status).toBe(201)
      const body = (await res.json()) as CreateOverrideResponse
      const { override } = body

      expect(override).toMatchObject({
        employeeId: employee.id,
        policyId: biweekly.id,
        categoryId: pay.id,
        kind: 'pin',
        validFrom: '2026-01-01',
        validTo: null,
        reason: 'retention',
        supersededAt: null,
      })
      expect(override.id).toMatch(UUID_V7)
      expect(override.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

      // The policy's category is copied on the server, and a `one` category makes the row single.
      const stored = await getOverrideById(t.db, coA.companyId, override.id)
      expect(stored).toMatchObject({
        categoryId: pay.id,
        single: true,
        kind: 'pin',
        createdBy: hrA.id,
      })

      const recorded = await listEventsForEntity(t.db, coA.companyId, 'override', override.id)
      expect(recorded).toHaveLength(1)
      const event = recorded[0]
      expect(event).toMatchObject({
        action: 'override.created',
        before: null,
        after: override,
        actorType: 'user',
        actorId: hrA.id,
      })

      const job = await jobOf(body.jobId)
      expect(job).toMatchObject({
        status: 'queued',
        scopeKey: `emp:${employee.id}`,
        causeEventId: event?.id,
      })
      expect(job?.scope).toEqual({
        type: 'employees',
        ids: [employee.id],
        from: '2026-01-01',
      })

      const queuedForEmployee = (await listQueuedJobs(t.db, coA.companyId)).filter(
        (row) => row.scopeKey === `emp:${employee.id}`,
      )
      expect(queuedForEmployee.map((row) => row.id)).toEqual([body.jobId])
    })

    it('recomputes from today when the override starts in the future', async () => {
      const employee = await employeeNamed('Quinn Quill')
      const res = await createOverride(
        pinBody(employee.id, biweekly.id, { validFrom: '2027-01-01' }),
      )

      expect(res.status).toBe(201)
      const body = (await res.json()) as CreateOverrideResponse

      const job = await jobOf(body.jobId)
      expect(job?.scope).toEqual({
        type: 'employees',
        ids: [employee.id],
        from: '2026-12-06',
      })
      expect((await overrideRowsFor(employee.id))[0]?.validTo).toBeNull()
    })

    it('A4: refuses a second overlapping pin of a one category and writes nothing', async () => {
      const employee = await employeeNamed('Rita Reyes')
      const first = await createOverride(
        pinBody(employee.id, biweekly.id, { validFrom: '2026-06-01' }),
      )
      expect(first.status).toBe(201)

      const before = await overrideEvents()
      const res = await createOverride(
        pinBody(employee.id, semiMonthly.id, { validFrom: '2026-07-01' }),
      )

      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('override_conflict')

      const rows = await overrideRowsFor(employee.id)
      expect(rows).toHaveLength(1)
      expect((await overrideEvents()).map((row) => row.id)).toEqual(before.map((row) => row.id))
    })

    it('A4: allows a second overlapping pin in a many category on another policy', async () => {
      const employee = await employeeNamed('Sita Suren')
      const first = await createOverride(
        pinBody(employee.id, dental.id, { validFrom: '2026-06-01' }),
      )
      expect(first.status).toBe(201)

      const res = await createOverride(pinBody(employee.id, vision.id, { validFrom: '2026-07-01' }))

      expect(res.status).toBe(201)
      const rows = await overrideRowsFor(employee.id)
      expect(rows).toHaveLength(2)
      expect(rows.every((row) => row.single === false)).toBe(true)
    })

    it('A4: refuses a pin and a block on the same policy with overlapping ranges', async () => {
      const employee = await employeeNamed('Tomas Teo')
      const first = await createOverride(
        pinBody(employee.id, dental.id, { validFrom: '2026-01-01' }),
      )
      expect(first.status).toBe(201)

      const before = await overrideEvents()
      const res = await createOverride(
        pinBody(employee.id, dental.id, { kind: 'block', validFrom: '2026-02-01' }),
      )

      expect(res.status).toBe(409)
      expect((await problemOf(res)).code).toBe('override_conflict')
      expect(await overrideRowsFor(employee.id)).toHaveLength(1)
      expect((await overrideEvents()).map((row) => row.id)).toEqual(before.map((row) => row.id))
    })

    it('A5: refuses a block of a one category with 422 block_on_one_category', async () => {
      const employee = await employeeNamed('Uma Underwood')
      const before = await overrideEvents()

      const res = await createOverride(
        pinBody(employee.id, biweekly.id, { kind: 'block', validFrom: '2026-01-01' }),
      )

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('block_on_one_category')
      expect(await overrideRowsFor(employee.id)).toHaveLength(0)
      expect((await overrideEvents()).map((row) => row.id)).toEqual(before.map((row) => row.id))
    })

    it('refuses the same override twice with 409 override_conflict', async () => {
      const employee = await employeeNamed('Vera Vance')
      const body = pinBody(employee.id, biweekly.id, { validFrom: '2026-03-01' })

      const created = await createOverride(body)
      expect(created.status).toBe(201)

      const repeat = await createOverride(body)
      expect(repeat.status).toBe(409)
      expect((await problemOf(repeat)).code).toBe('override_conflict')
      expect(await overrideRowsFor(employee.id)).toHaveLength(1)
    })

    it('refuses an employee of another company with 422 unknown_reference', async () => {
      const employee = await employeeNamed('Wanda Wu')
      const res = await createOverride(pinBody(uuidv7(), biweekly.id, { validFrom: '2026-01-01' }))

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('unknown_reference')
      expect(problem.errors?.map((error) => error.path)).toContain('body.employeeId')
      expect(await overrideRowsFor(employee.id)).toHaveLength(0)
    })

    it('refuses an unknown policy with 422 unknown_reference', async () => {
      const employee = await employeeNamed('Xenia Xu')
      const res = await createOverride(pinBody(employee.id, uuidv7(), { validFrom: '2026-01-01' }))

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('unknown_reference')
      expect(problem.errors?.map((error) => error.path)).toContain('body.policyId')
    })

    it('refuses an override on an archived policy with 422 policy_archived', async () => {
      const employee = await employeeNamed('Yuri Yap')
      const res = await createOverride(pinBody(employee.id, legacy.id, { validFrom: '2026-01-01' }))

      expect(res.status).toBe(422)
      expect((await problemOf(res)).code).toBe('policy_archived')
      expect(await overrideRowsFor(employee.id)).toHaveLength(0)
    })

    it('refuses a range that ends before it starts with 422 validation_error', async () => {
      const employee = await employeeNamed('Zara Zane')
      const res = await createOverride(
        pinBody(employee.id, biweekly.id, { validFrom: '2026-05-01', validTo: '2026-05-01' }),
      )

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('validation_error')
      expect(problem.errors?.map((error) => error.path)).toContain('body.validTo')
    })

    it('refuses an unknown body key with 422 validation_error', async () => {
      const employee = await employeeNamed('Abe Alder')
      const res = await createOverride({
        ...pinBody(employee.id, biweekly.id, { validFrom: '2026-05-01' }),
        colour: 'red',
      })

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('validation_error')
      // zod reports an unrecognised key on the object itself, so the path is the body.
      expect(problem.errors?.[0]?.path).toBe('body')
      expect(problem.errors?.[0]?.message).toContain('colour')
    })

    it('answers 401 without a session', async () => {
      const employee = await employeeNamed('Bea Bowen')
      const res = await t.app.request(
        '/api/overrides',
        jsonRequest('POST', pinBody(employee.id, biweekly.id, { validFrom: '2026-05-01' })),
      )

      expect(res.status).toBe(401)
      expect((await problemOf(res)).code).toBe('unauthenticated')
    })

    it('forbids the employee role with 403', async () => {
      const employee = await employeeNamed('Cara Cruz')
      const res = await asUser(t.app, employeeCookie)(
        '/api/overrides',
        jsonRequest('POST', pinBody(employee.id, biweekly.id, { validFrom: '2026-05-01' })),
      )

      expect(res.status).toBe(403)
      expect((await problemOf(res)).code).toBe('forbidden')
    })

    it('answers 422 unknown_reference for an employee of another company', async () => {
      const res = await asUser(t.app, hrBCookie)(
        '/api/overrides',
        jsonRequest(
          'POST',
          pinBody((await employeeNamed('Dora Dune')).id, biweekly.id, { validFrom: '2026-01-01' }),
        ),
      )

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('unknown_reference')
      expect(problem.errors?.map((error) => error.path)).toContain('body.employeeId')
    })
  })

  describe('PATCH /api/overrides/{id}', () => {
    it('C5: shortens an open override to today, superseding the old row', async () => {
      const employee = await employeeNamed('Nadia Novak')
      const overrideId = await overrideIn(employee.id, biweekly.id, { validFrom: '2025-01-01' })

      const res = await patchOverride(overrideId, { validTo: '2026-12-06' })
      expect(res.status).toBe(200)
      const body = (await res.json()) as PatchOverrideResponse

      expect(body.override).toMatchObject({
        employeeId: employee.id,
        policyId: biweekly.id,
        categoryId: pay.id,
        kind: 'pin',
        validFrom: '2025-01-01',
        validTo: '2026-12-06',
        supersededAt: null,
      })
      expect(body.override.id).not.toBe(overrideId)

      const old = await getOverrideById(t.db, coA.companyId, overrideId)
      expect(old?.supersededAt).not.toBeNull()
      expect(await overrideRowsFor(employee.id)).toHaveLength(2)

      const recorded = await listEventsForEntity(t.db, coA.companyId, 'override', body.override.id)
      expect(recorded).toHaveLength(1)
      const event = recorded[0]
      expect(event).toMatchObject({
        action: 'override.changed',
        after: body.override,
      })
      expect(event?.before).toMatchObject({
        id: overrideId,
        employeeId: employee.id,
        policyId: biweekly.id,
        validFrom: '2025-01-01',
        validTo: null,
      })

      const job = await jobOf(body.jobId)
      expect(job?.scope).toEqual({
        type: 'employees',
        ids: [employee.id],
        from: '2026-12-06',
      })
    })

    it('answers the same validTo again with jobId null and no new row or event', async () => {
      const employee = await employeeNamed('Omar Okafor')
      const overrideId = await overrideIn(employee.id, biweekly.id, { validFrom: '2026-02-01' })

      const first = await patchOverride(overrideId, { validTo: '2026-11-15' })
      expect(first.status).toBe(200)
      const firstBody = (await first.json()) as PatchOverrideResponse

      const before = await overrideEvents()
      const again = await patchOverride(firstBody.override.id, { validTo: '2026-11-15' })
      expect(again.status).toBe(200)
      const againBody = (await again.json()) as PatchOverrideResponse

      expect(againBody).toEqual({ override: firstBody.override, jobId: null })
      expect((await overrideEvents()).map((row) => row.id)).toEqual(before.map((row) => row.id))
      expect(await overrideRowsFor(employee.id)).toHaveLength(2)
    })

    it('refuses a validTo before the start with 422 invalid_range', async () => {
      const employee = await employeeNamed('Pia Petrov')
      const overrideId = await overrideIn(employee.id, biweekly.id, { validFrom: '2026-01-01' })

      const res = await patchOverride(overrideId, { validTo: '2025-12-31' })

      expect(res.status).toBe(422)
      const problem = await problemOf(res)
      expect(problem.code).toBe('invalid_range')
      expect(problem.errors?.map((error) => error.path)).toContain('body.validTo')
      expect(await overrideRowsFor(employee.id)).toHaveLength(1)
    })

    it('answers 404 for an unknown override id', async () => {
      const res = await patchOverride(uuidv7(), { validTo: '2026-12-01' })

      expect(res.status).toBe(404)
      expect((await problemOf(res)).code).toBe('not_found')
    })

    it('answers 404 for the superseded row id', async () => {
      const employee = await employeeNamed('Rhea Roy')
      const overrideId = await overrideIn(employee.id, biweekly.id, { validFrom: '2026-03-01' })

      const shortened = await patchOverride(overrideId, { validTo: '2026-09-01' })
      expect(shortened.status).toBe(200)

      const res = await patchOverride(overrideId, { validTo: '2026-10-01' })
      expect(res.status).toBe(404)
      expect((await problemOf(res)).code).toBe('not_found')
    })

    it('hides an override of another company behind 404', async () => {
      const employee = await employeeNamed('Vik Vance')
      const overrideId = await overrideIn(employee.id, biweekly.id, { validFrom: '2026-01-01' })

      const res = await asUser(t.app, hrBCookie)(
        `/api/overrides/${overrideId}`,
        jsonRequest('PATCH', { validTo: '2026-12-01' }),
      )

      expect(res.status).toBe(404)
      expect((await problemOf(res)).code).toBe('not_found')
    })
  })

  describe('GET /api/employees/{id}/overrides', () => {
    let getEmployee: FxEmployee

    beforeAll(async () => {
      getEmployee = await employeeNamed('Gina Grover')
      await overrideIn(getEmployee.id, dental.id, {
        validFrom: '2025-01-01',
        validTo: '2026-06-01',
        reason: 'old',
      })
      await overrideIn(getEmployee.id, dental.id, {
        validFrom: '2026-06-01',
        validTo: '2026-12-06',
        reason: 'ends today',
      })
      await overrideIn(getEmployee.id, vision.id, { validFrom: '2026-12-06', reason: 'open' })
    })

    it('lists the overrides still live today, by validFrom', async () => {
      const res = await asHr(`/api/employees/${getEmployee.id}/overrides`)

      expect(res.status).toBe(200)
      const body = (await res.json()) as OverrideList
      expect(body.items.map((item) => [item.reason, item.validFrom, item.validTo])).toEqual([
        ['open', '2026-12-06', null],
      ])
    })

    it('lists the ended overrides as well when includeEnded=true', async () => {
      const res = await asHr(`/api/employees/${getEmployee.id}/overrides?includeEnded=true`)

      expect(res.status).toBe(200)
      const body = (await res.json()) as OverrideList
      expect(body.items.map((item) => [item.reason, item.validFrom, item.validTo])).toEqual([
        ['old', '2025-01-01', '2026-06-01'],
        ['ends today', '2026-06-01', '2026-12-06'],
        ['open', '2026-12-06', null],
      ])
    })

    it('hides an employee of another company behind 404', async () => {
      const res = await asHr(`/api/employees/${uuidv7()}/overrides`)

      expect(res.status).toBe(404)
      expect((await problemOf(res)).code).toBe('not_found')
    })

    it('answers 401 without a session', async () => {
      const res = await t.app.request(`/api/employees/${getEmployee.id}/overrides`)

      expect(res.status).toBe(401)
      expect((await problemOf(res)).code).toBe('unauthenticated')
    })

    it('forbids the employee role with 403', async () => {
      const res = await asUser(t.app, employeeCookie)(`/api/employees/${getEmployee.id}/overrides`)

      expect(res.status).toBe(403)
      expect((await problemOf(res)).code).toBe('forbidden')
    })
  })
})
