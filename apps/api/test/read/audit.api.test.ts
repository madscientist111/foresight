import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { EventPage, Job, JobPage, ProblemDetails } from '@foresight/contracts'
import { insertEvent } from '../../src/db/queries/events.queries.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import {
  createFixtures,
  type Builders,
  type CategoryRef,
  type CompanyRef,
  type Fixtures,
  type JobScope,
  type PolicyRef,
} from '../fixtures/index.js'
import { createTestApp, type TestApp } from '../helpers/app.js'
import { asUser, signIn } from '../helpers/auth.js'
import { createTestClock, type TestClock } from '../recompute/helpers.js'

type FxEmployee = Awaited<ReturnType<Builders['employee']>>
type FxJob = Awaited<ReturnType<Fixtures['job']>>
type FxUser = Awaited<ReturnType<Builders['user']>>
type Caller = (path: string) => Promise<Response>
type InsertedEvent = Awaited<ReturnType<typeof insertEvent>>

const problemOf = async (res: Response): Promise<ProblemDetails> =>
  (await res.json()) as ProblemDetails

const jobOf = async (res: Response): Promise<Job> => (await res.json()) as Job

const jobPageOf = async (res: Response): Promise<JobPage> => (await res.json()) as JobPage

const eventPageOf = async (res: Response): Promise<EventPage> => (await res.json()) as EventPage

/** One query string builder, so no test hand-writes `?` and `&`. */
const withQuery = (path: string, params: Record<string, string>): string => {
  const search = new URLSearchParams(params).toString()
  return search === '' ? path : `${path}?${search}`
}

/** The API's event shape for a row the test wrote, so a comparison also catches extra fields. */
const eventOut = (row: InsertedEvent) => ({
  id: row.id,
  actorType: row.actorType,
  actorId: row.actorId,
  entityType: row.entityType,
  entityId: row.entityId,
  action: row.action,
  before: row.before,
  after: row.after,
  createdAt: row.createdAt.toISOString(),
})

describe('jobs and events', () => {
  let clock: TestClock
  let t: TestApp
  let fx: Fixtures

  let coA: CompanyRef
  let coB: CompanyRef

  let paySchedule: CategoryRef
  let semiMonthly: PolicyRef
  let biWeekly: PolicyRef

  let priya: FxEmployee
  let tom: FxEmployee
  let bob: FxEmployee

  let hrA: FxUser
  let employeeA: FxUser
  let hrB: FxUser

  let asHr: Caller
  let asEmployee: Caller
  let asHrB: Caller

  // A rule job that fanned out into three batches, plus the three statuses a parent can report.
  let ruleJob: FxJob
  let ruleDoneBatchOne: FxJob
  let ruleDoneBatchTwo: FxJob
  let ruleQueuedBatch: FxJob
  let failedJob: FxJob
  let doneJob: FxJob
  let queuedJob: FxJob

  let createdEvent: InsertedEvent
  let changedEvent: InsertedEvent
  let ruleEvent: InsertedEvent
  let betaEvent: InsertedEvent

  /** An instant `seconds` before the pinned clock's now. */
  const beforeNow = (seconds: number): Date => new Date(clock.now().getTime() - seconds * 1000)

  const jobs = async (params: Record<string, string> = {}): Promise<JobPage> => {
    const res = await asHr(withQuery('/api/jobs', params))
    expect(res.status).toBe(200)
    return jobPageOf(res)
  }

  const events = async (params: Record<string, string> = {}): Promise<EventPage> => {
    const res = await asHr(withQuery('/api/events', params))
    expect(res.status).toBe(200)
    return eventPageOf(res)
  }

  const jobDetail = async (id: string): Promise<Job> => {
    const res = await asHr(`/api/jobs/${id}`)
    expect(res.status).toBe(200)
    return jobOf(res)
  }

  beforeAll(async () => {
    clock = createTestClock()
    t = await createTestApp({ clock })
    fx = createFixtures(t.db, { auth: t.auth })

    coA = await fx.company({ name: 'Alpha', slug: 'alpha' })
    coB = await fx.company({ name: 'Beta', slug: 'beta' })

    paySchedule = await fx.category(coA, {
      key: 'pay_schedule',
      name: 'Pay schedule',
      cardinality: 'one',
    })
    semiMonthly = await fx.policy(coA, paySchedule, 'California semi-monthly')
    biWeekly = await fx.policy(coA, paySchedule, 'US bi-weekly')

    priya = await fx.employee(coA, {
      fullName: 'Priya Patel',
      email: 'priya@a.test',
      versions: [{ validFrom: '2024-01-01' }],
    })
    tom = await fx.employee(coA, {
      fullName: 'Tom Torres',
      email: 'tom@a.test',
      versions: [{ validFrom: '2024-01-01' }],
    })
    bob = await fx.employee(coB, {
      fullName: 'Bob Beta',
      email: 'bob@b.test',
      versions: [{ validFrom: '2024-01-01' }],
    })

    hrA = await fx.user(coA, { email: 'hr@a.test', role: 'hr_admin', password: 'pw-hr-a-123456' })
    employeeA = await fx.user(coA, {
      email: 'employee@a.test',
      role: 'employee',
      password: 'pw-emp-a-1234',
    })
    hrB = await fx.user(coB, { email: 'hr@b.test', role: 'hr_admin', password: 'pw-hr-b-123456' })

    asHr = asUser(t.app, await signIn(t.app, hrA.email, hrA.password))
    asEmployee = asUser(t.app, await signIn(t.app, employeeA.email, employeeA.password))
    asHrB = asUser(t.app, await signIn(t.app, hrB.email, hrB.password))

    // A rule job fans out into batch jobs; its own stored status says nothing about their progress.
    ruleJob = await fx.job(
      coA,
      { type: 'rule', ruleId: uuidv7(), from: '2026-12-01' },
      { status: 'done' },
    )
    ruleDoneBatchOne = await fx.job(
      coA,
      { type: 'employees', ids: [priya.id], from: '2026-12-01' },
      { batchOf: ruleJob.id, scopeKey: null, status: 'done' },
    )
    ruleDoneBatchTwo = await fx.job(
      coA,
      { type: 'employees', ids: [tom.id], from: '2026-12-01' },
      { batchOf: ruleJob.id, scopeKey: null, status: 'done' },
    )
    ruleQueuedBatch = await fx.job(
      coA,
      { type: 'employees', ids: [priya.id], from: '2026-12-01' },
      { batchOf: ruleJob.id, scopeKey: null, status: 'queued' },
    )

    const failedBatchScope: JobScope = { type: 'employees', ids: [priya.id], from: '2026-12-01' }
    failedJob = await fx.job(
      coA,
      { type: 'cat', categoryId: paySchedule.id, from: '2026-12-01' },
      { status: 'running' },
    )
    await fx.job(coA, failedBatchScope, {
      batchOf: failedJob.id,
      scopeKey: null,
      status: 'done',
    })
    await fx.job(
      coA,
      { type: 'employees', ids: [tom.id], from: '2026-12-01' },
      { batchOf: failedJob.id, scopeKey: null, status: 'failed', error: 'derive failed' },
    )

    doneJob = await fx.job(
      coA,
      { type: 'rule', ruleId: uuidv7(), from: '2026-12-02' },
      { status: 'running' },
    )
    await fx.job(
      coA,
      { type: 'employees', ids: [priya.id], from: '2026-12-02' },
      { batchOf: doneJob.id, scopeKey: null, status: 'done' },
    )

    queuedJob = await fx.job(
      coA,
      { type: 'cat', categoryId: paySchedule.id, from: '2026-12-03' },
      { status: 'queued' },
    )

    // Three events in coA, one second apart, and one in coB that coA must never see.
    createdEvent = await insertEvent(t.db, coA.companyId, {
      id: uuidv7(),
      actorType: 'user',
      actorId: hrA.id,
      entityType: 'employee',
      entityId: priya.id,
      action: 'created',
      before: null,
      after: { fullName: 'Priya Patel', payType: 'salaried' },
      createdAt: beforeNow(10),
      updatedAt: beforeNow(10),
    })
    changedEvent = await insertEvent(t.db, coA.companyId, {
      id: uuidv7(),
      actorType: 'user',
      actorId: hrA.id,
      entityType: 'employee',
      entityId: priya.id,
      action: 'updated',
      before: { payType: 'salaried' },
      after: { payType: 'hourly' },
      createdAt: beforeNow(9),
      updatedAt: beforeNow(9),
    })
    ruleEvent = await insertEvent(t.db, coA.companyId, {
      id: uuidv7(),
      actorType: 'user',
      actorId: hrA.id,
      entityType: 'rule',
      entityId: uuidv7(),
      action: 'updated',
      before: { priority: 10, policies: [semiMonthly.id, biWeekly.id] },
      after: { priority: 5, policies: [biWeekly.id] },
      createdAt: beforeNow(8),
      updatedAt: beforeNow(8),
    })
    betaEvent = await insertEvent(t.db, coB.companyId, {
      id: uuidv7(),
      actorType: 'user',
      actorId: hrB.id,
      entityType: 'employee',
      entityId: bob.id,
      action: 'created',
      before: null,
      after: { fullName: 'Bob Beta' },
      createdAt: beforeNow(5),
      updatedAt: beforeNow(5),
    })
    // Migrating a fresh PGlite database dominates this hook; the 30 s default is too tight when
    // the whole suite runs in parallel.
  }, 120_000)

  afterAll(async () => {
    await t.close()
  })

  describe('GET /api/jobs/{id}', () => {
    it('reports a parent as running while one batch is queued, with its batch counts', async () => {
      const res = await asHr(`/api/jobs/${ruleJob.id}`)
      expect(res.status).toBe(200)

      expect(await jobOf(res)).toEqual({
        id: ruleJob.id,
        status: 'running',
        scope: ruleJob.scope,
        attempts: ruleJob.attempts,
        error: null,
        createdAt: ruleJob.createdAt.toISOString(),
        finishedAt: null,
        batches: { queued: 1, running: 0, done: 2, failed: 0 },
      })
    })

    it('lists top-level jobs only', async () => {
      const page = await jobs({ limit: '500' })
      const ids = page.items.map((item) => item.id)

      expect(ids).toContain(ruleJob.id)
      expect(ids).not.toContain(ruleDoneBatchOne.id)
      expect(ids).not.toContain(ruleDoneBatchTwo.id)
      expect(ids).not.toContain(ruleQueuedBatch.id)
    })
  })

  describe('GET /api/jobs', () => {
    it('reports failed, done and queued from the batches and the stored status', async () => {
      expect((await jobDetail(failedJob.id)).status).toBe('failed')
      expect((await jobDetail(doneJob.id)).status).toBe('done')
      expect((await jobDetail(queuedJob.id)).status).toBe('queued')

      const running = await jobs({ status: 'running' })
      expect(running.items.map((item) => item.id)).toEqual([ruleJob.id])

      const failed = await jobs({ status: 'failed' })
      expect(failed.items.map((item) => item.id)).toEqual([failedJob.id])
    })

    it('pages top-level jobs newest first, each exactly once', async () => {
      const seen: string[] = []
      let cursor: string | null = null
      let polls = 0
      do {
        const page = await jobs(cursor === null ? { limit: '1' } : { limit: '1', cursor })
        seen.push(...page.items.map((item) => item.id))
        cursor = page.nextCursor
        polls += 1
      } while (cursor !== null && polls < 10)

      expect(seen).toEqual(
        [ruleJob.id, failedJob.id, doneJob.id, queuedJob.id].toSorted().toReversed(),
      )
      expect(new Set(seen).size).toBe(seen.length)
      expect(cursor).toBeNull()
    })

    it('hides unknown and foreign jobs and refuses bad input', async () => {
      const missing = await asHr(`/api/jobs/${uuidv7()}`)
      expect(missing.status).toBe(404)
      expect((await problemOf(missing)).code).toBe('not_found')

      const malformed = await asHr('/api/jobs/not-a-uuid')
      expect(malformed.status).toBe(422)
      expect((await problemOf(malformed)).code).toBe('validation_error')

      const badStatus = await asHr('/api/jobs?status=bogus')
      expect(badStatus.status).toBe(422)
      expect((await problemOf(badStatus)).code).toBe('validation_error')

      const foreign = await asHrB(`/api/jobs/${ruleJob.id}`)
      expect(foreign.status).toBe(404)
      expect((await problemOf(foreign)).code).toBe('not_found')

      const betaList = await asHrB('/api/jobs')
      expect(betaList.status).toBe(200)
      expect((await jobPageOf(betaList)).items).toEqual([])

      const forbidden = await asEmployee('/api/jobs')
      expect(forbidden.status).toBe(403)
      expect((await problemOf(forbidden)).code).toBe('forbidden')

      const anonymous = await t.app.request('/api/jobs')
      expect(anonymous.status).toBe(401)
      expect((await problemOf(anonymous)).code).toBe('unauthenticated')
    })
  })

  describe('GET /api/events', () => {
    it('returns this company events newest first, without the other company', async () => {
      const page = await events()

      expect(page.items).toEqual([
        eventOut(ruleEvent),
        eventOut(changedEvent),
        eventOut(createdEvent),
      ])
      expect(page.items.map((item) => item.id)).not.toContain(betaEvent.id)
    })

    it('filters by entity, actor and keyword', async () => {
      const byEntity = await events({ entityType: 'employee', entityId: priya.id })
      expect(byEntity.items.map((item) => item.id)).toEqual([changedEvent.id, createdEvent.id])

      const byActor = await events({ actorId: hrA.id })
      expect(byActor.items.map((item) => item.id)).toEqual([
        ruleEvent.id,
        changedEvent.id,
        createdEvent.id,
      ])

      // hrB wrote the coB event only, so nobody in coA matches.
      const byOtherActor = await events({ actorId: hrB.id })
      expect(byOtherActor.items).toEqual([])

      const byKeyword = await events({ query: 'upd' })
      expect(byKeyword.items.map((item) => item.id)).toEqual([ruleEvent.id, changedEvent.id])
    })

    it('sorts oldest first on request', async () => {
      const ascending = await events({ sortOrder: 'asc' })

      expect(ascending.items.map((item) => item.id)).toEqual([
        createdEvent.id,
        changedEvent.id,
        ruleEvent.id,
      ])
    })

    it('pages every event exactly once', async () => {
      const seen: string[] = []
      let cursor: string | null = null
      let polls = 0
      do {
        const page = await events(cursor === null ? { limit: '1' } : { limit: '1', cursor })
        seen.push(...page.items.map((item) => item.id))
        cursor = page.nextCursor
        polls += 1
      } while (cursor !== null && polls < 10)

      expect(seen).toEqual([ruleEvent.id, changedEvent.id, createdEvent.id])
      expect(new Set(seen).size).toBe(seen.length)
      expect(cursor).toBeNull()
    })

    it('refuses an unknown query parameter, the employee role and no session', async () => {
      const bogus = await asHr('/api/events?bogus=1')
      expect(bogus.status).toBe(422)
      expect((await problemOf(bogus)).code).toBe('validation_error')

      const forbidden = await asEmployee('/api/events')
      expect(forbidden.status).toBe(403)
      expect((await problemOf(forbidden)).code).toBe('forbidden')

      const anonymous = await t.app.request('/api/events')
      expect(anonymous.status).toBe(401)
      expect((await problemOf(anonymous)).code).toBe('unauthenticated')
    })
  })
})
