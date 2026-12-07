import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, asc, eq } from 'drizzle-orm'
import { createAuth } from '../../src/auth/auth.js'
import type { DbHandle } from '../../src/db/client.js'
import { enqueueJob } from '../../src/db/queries/recompute_jobs.queries.js'
import { insertEvent } from '../../src/db/queries/events.queries.js'
import { events, recomputeJobs } from '../../src/db/schema/index.js'
import type { Executor } from '../../src/db/types.js'
import { inTransaction } from '../../src/db/tx.js'
import { catJob, empJob, ruleJob, type JobRequest } from '../../src/define/jobs.js'
import { createRecordChange, type RecordChange } from '../../src/define/record-change.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import { TEST_AUTH_SECRET, TEST_BASE_URL } from '../helpers/app.js'
import { createTestDb } from '../helpers/db.js'
import { createFixtures, type CompanyRef } from '../fixtures/index.js'

const NOW = new Date('2026-12-06T12:00:00Z')

const jobsFor = async (ex: Executor, companyId: string, scopeKey: string) =>
  ex
    .select()
    .from(recomputeJobs)
    .where(and(eq(recomputeJobs.companyId, companyId), eq(recomputeJobs.scopeKey, scopeKey)))
    .orderBy(asc(recomputeJobs.createdAt), asc(recomputeJobs.id))

const eventsFor = async (ex: Executor, companyId: string, entityId: string) =>
  ex
    .select()
    .from(events)
    .where(and(eq(events.companyId, companyId), eq(events.entityId, entityId)))
    .orderBy(asc(events.createdAt), asc(events.id))

describe('recordChange', () => {
  let handle: DbHandle
  let company: () => Promise<CompanyRef>
  let actor: { id: string }
  let recordChange: RecordChange

  beforeAll(async () => {
    handle = await createTestDb()
    // The user row goes through better-auth's own writer, so it is made before any transaction opens.
    const fixtures = createFixtures(handle.db, {
      auth: createAuth({ db: handle.db, secret: TEST_AUTH_SECRET, baseURL: TEST_BASE_URL }),
    })
    const first = await fixtures.company()
    const hr = await fixtures.user(first, { email: 'hr@acme.test', role: 'hr_admin' })
    actor = { id: hr.id }
    company = () => fixtures.company()
    recordChange = createRecordChange({ insertEvent, enqueueJob })
  })

  afterAll(async () => {
    await handle.close()
  })

  const empChange = (
    co: CompanyRef,
    input: {
      employeeId: string
      from: string
      now?: Date
      jobs?: readonly JobRequest[]
    },
  ) =>
    inTransaction(handle.db, (tx) =>
      recordChange(tx, co.companyId, {
        actor,
        entityType: 'employee',
        entityId: input.employeeId,
        action: 'employee.created',
        before: null,
        after: { fullName: 'Sam Rivera', hireDate: input.from },
        jobs: input.jobs ?? [empJob(input.employeeId, input.from)],
        now: input.now ?? NOW,
      }),
    )

  it('writes one event and one queued job for an employee change', async () => {
    const co = await company()
    const employeeId = uuidv7()

    const result = await empChange(co, { employeeId, from: '2026-01-15' })

    const [event] = await eventsFor(handle.db, co.companyId, employeeId)
    expect(event).toBeDefined()
    expect(event?.id).toBe(result.eventId)
    expect(event?.companyId).toBe(co.companyId)
    expect(event?.actorType).toBe('user')
    expect(event?.actorId).toBe(actor.id)
    expect(event?.entityType).toBe('employee')
    expect(event?.entityId).toBe(employeeId)
    expect(event?.action).toBe('employee.created')
    expect(event?.before).toBeNull()
    expect(event?.after).toEqual({ fullName: 'Sam Rivera', hireDate: '2026-01-15' })
    expect(event?.createdAt).toEqual(NOW)
    expect(event?.updatedAt).toEqual(NOW)

    const jobs = await jobsFor(handle.db, co.companyId, `emp:${employeeId}`)
    expect(jobs).toHaveLength(1)
    const job = jobs[0]
    expect(result.jobIds).toEqual([job?.id])
    expect(job?.status).toBe('queued')
    expect(job?.scope).toEqual({ type: 'employees', ids: [employeeId], from: '2026-01-15' })
    expect(job?.causeEventId).toBe(result.eventId)
    expect(job?.runAfter).toEqual(NOW)
    expect(job?.createdAt).toEqual(NOW)
    expect(job?.updatedAt).toEqual(NOW)
    expect(job?.attempts).toBe(0)
  })

  it('merges into the queued job and keeps the earliest from', async () => {
    const co = await company()
    const employeeId = uuidv7()
    const firstNow = new Date('2026-12-06T12:00:00Z')
    const secondNow = new Date('2026-12-06T13:00:00Z')

    const first = await empChange(co, { employeeId, from: '2026-03-01', now: firstNow })
    const second = await empChange(co, { employeeId, from: '2026-01-01', now: secondNow })

    expect(second.jobIds).toEqual(first.jobIds)

    const afterSecond = await jobsFor(handle.db, co.companyId, `emp:${employeeId}`)
    expect(afterSecond).toHaveLength(1)
    expect(afterSecond[0]?.scope).toEqual({
      type: 'employees',
      ids: [employeeId],
      from: '2026-01-01',
    })
    expect(afterSecond[0]?.causeEventId).toBe(first.eventId)
    expect(afterSecond[0]?.createdAt).toEqual(firstNow)
    expect(afterSecond[0]?.updatedAt).toEqual(secondNow)
    expect(afterSecond[0]?.runAfter).toEqual(firstNow)

    const third = await empChange(co, { employeeId, from: '2026-05-01', now: secondNow })
    expect(third.jobIds).toEqual(first.jobIds)

    const afterThird = await jobsFor(handle.db, co.companyId, `emp:${employeeId}`)
    expect(afterThird).toHaveLength(1)
    expect(afterThird[0]?.scope).toEqual({
      type: 'employees',
      ids: [employeeId],
      from: '2026-01-01',
    })

    // Every save still leaves its own audit row.
    expect(await eventsFor(handle.db, co.companyId, employeeId)).toHaveLength(3)
  })

  it('merges two employee jobs from one call into one job', async () => {
    const co = await company()
    const employeeId = uuidv7()

    const result = await empChange(co, {
      employeeId,
      from: '2026-05-01',
      jobs: [empJob(employeeId, '2026-05-01'), empJob(employeeId, '2026-01-01')],
    })

    expect(result.jobIds).toHaveLength(1)
    const jobs = await jobsFor(handle.db, co.companyId, `emp:${employeeId}`)
    expect(jobs).toHaveLength(1)
    expect(jobs[0]?.scope).toEqual({ type: 'employees', ids: [employeeId], from: '2026-01-01' })
  })

  it('queues an employee, a rule and a category job with their own scope keys', async () => {
    const co = await company()
    const employeeId = uuidv7()
    const ruleId = uuidv7()
    const categoryId = uuidv7()

    const result = await inTransaction(handle.db, (tx) =>
      recordChange(tx, co.companyId, {
        actor,
        entityType: 'rule',
        entityId: ruleId,
        action: 'rule.created',
        before: null,
        after: { name: 'US bi-weekly' },
        jobs: [
          empJob(employeeId, '2026-02-01'),
          ruleJob(ruleId, '2026-02-01'),
          catJob(categoryId, '2026-02-01'),
        ],
        now: NOW,
      }),
    )

    expect(result.jobIds).toHaveLength(3)

    const jobs = await handle.db
      .select()
      .from(recomputeJobs)
      .where(eq(recomputeJobs.companyId, co.companyId))
      .orderBy(asc(recomputeJobs.scopeKey))

    expect(jobs.map((job) => job.scopeKey)).toEqual([
      `cat:${categoryId}`,
      `emp:${employeeId}`,
      `rule:${ruleId}`,
    ])
    expect(jobs.map((job) => job.scope)).toEqual([
      { type: 'cat', categoryId, from: '2026-02-01' },
      { type: 'employees', ids: [employeeId], from: '2026-02-01' },
      { type: 'rule', ruleId, from: '2026-02-01' },
    ])
    // Merged jobs keep the first-seen order of the request: employee, rule, category.
    const byKey = new Map(jobs.map((job) => [job.scopeKey, job]))
    expect(result.jobIds).toEqual([
      byKey.get(`emp:${employeeId}`)?.id,
      byKey.get(`rule:${ruleId}`)?.id,
      byKey.get(`cat:${categoryId}`)?.id,
    ])
    for (const job of jobs) expect(job.causeEventId).toBe(result.eventId)
  })

  it('queues a new job once the previous one is running', async () => {
    const co = await company()
    const employeeId = uuidv7()

    const first = await empChange(co, { employeeId, from: '2026-01-01' })
    await handle.db
      .update(recomputeJobs)
      .set({ status: 'running', updatedAt: NOW })
      .where(eq(recomputeJobs.id, first.jobIds[0] ?? ''))

    const second = await empChange(co, {
      employeeId,
      from: '2026-02-01',
      now: new Date('2026-12-06T13:00:00Z'),
    })

    expect(second.jobIds).not.toEqual(first.jobIds)
    const jobs = await jobsFor(handle.db, co.companyId, `emp:${employeeId}`)
    expect(jobs).toHaveLength(2)
    expect(jobs.map((job) => job.status).toSorted()).toEqual(['queued', 'running'])
    const queued = jobs.find((job) => job.status === 'queued')
    expect(queued?.scope).toEqual({ type: 'employees', ids: [employeeId], from: '2026-02-01' })
    expect(queued?.causeEventId).toBe(second.eventId)
  })

  it('records a reference data change with no job', async () => {
    const co = await company()
    const departmentId = uuidv7()

    const result = await inTransaction(handle.db, (tx) =>
      recordChange(tx, co.companyId, {
        actor,
        entityType: 'department',
        entityId: departmentId,
        action: 'department.created',
        before: null,
        after: { name: 'Engineering' },
        jobs: [],
        now: NOW,
      }),
    )

    expect(result.jobIds).toEqual([])
    expect(await eventsFor(handle.db, co.companyId, departmentId)).toHaveLength(1)
    const jobs = await handle.db
      .select()
      .from(recomputeJobs)
      .where(eq(recomputeJobs.companyId, co.companyId))
    expect(jobs).toEqual([])
  })

  it('keeps companies apart: the same scope key is queued once per company', async () => {
    const first = await company()
    const second = await company()
    const employeeId = uuidv7()

    const a = await empChange(first, { employeeId, from: '2026-01-01' })
    const b = await empChange(second, { employeeId, from: '2026-02-01' })

    expect(b.jobIds).not.toEqual(a.jobIds)
    const firstJobs = await jobsFor(handle.db, first.companyId, `emp:${employeeId}`)
    const secondJobs = await jobsFor(handle.db, second.companyId, `emp:${employeeId}`)
    expect(firstJobs).toHaveLength(1)
    expect(secondJobs).toHaveLength(1)
    expect(firstJobs[0]?.id).toBe(a.jobIds[0])
    expect(secondJobs[0]?.id).toBe(b.jobIds[0])
    expect(firstJobs[0]?.companyId).toBe(first.companyId)
    expect(secondJobs[0]?.companyId).toBe(second.companyId)

    const firstEvents = await eventsFor(handle.db, first.companyId, employeeId)
    expect(firstEvents).toHaveLength(1)
    expect(firstEvents[0]?.id).toBe(a.eventId)
    expect(firstEvents[0]?.companyId).toBe(first.companyId)
  })
})
