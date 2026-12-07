import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/db/client.js'
import { getRecomputeJobById } from '../../src/db/queries/recompute_jobs.queries.js'
import { createDerive, deriveQueries } from '../../src/derive/load.js'
import { createFixtures, type CompanyRef, type Fixtures } from '../fixtures/index.js'
import { createTestDb } from '../helpers/db.js'
import { START, createTestClock, createTestRecompute, rowsOf, snapshot } from './helpers.js'

const MINUTE = 60_000

describe('recompute job lifecycle: reclaim, merge, retry, fail', () => {
  let handle: DbHandle
  let fx: Fixtures

  beforeAll(async () => {
    handle = await createTestDb()
    fx = createFixtures(handle.db)
  })

  afterAll(async () => {
    await handle.close()
  })

  // One `one` category with an everyone rule, and the given people hired on 2024-01-01.
  const companyWith = async (names: string[]) => {
    const co = await fx.company()
    const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const biweekly = await fx.policy(co, pay, 'Bi-weekly')
    await fx.rule(co, {
      name: 'Everyone bi-weekly',
      validFrom: '2020-01-01',
      priority: null,
      policies: [biweekly],
      include: [[]],
    })
    const people: { id: string }[] = []
    for (const name of names) {
      people.push(
        await fx.employee(co, { fullName: name, versions: [{ validFrom: '2024-01-01' }] }),
      )
    }
    return { co, people }
  }

  const statusOf = async (co: CompanyRef, id: string) =>
    getRecomputeJobById(handle.db, co.companyId, id)

  it('C8: a job stuck running 6 minutes is re-queued and rerun; finished employees write nothing', async () => {
    const { co, people } = await companyWith(['Done', 'Pending'])
    const [done, pending] = people
    if (!done || !pending) throw new Error('setup')
    const clock = createTestClock()
    const recompute = createTestRecompute(handle.db, clock)

    // The crashed worker had already finished the first employee.
    await fx.job(co, { type: 'employees', ids: [done.id], from: '2024-01-01' })
    await recompute.drain()
    const before = await snapshot(handle.db, co.companyId)

    const stuck = await fx.job(
      co,
      { type: 'employees', ids: [done.id, pending.id], from: '2024-01-01' },
      {
        status: 'running',
        attempts: 1,
        lockedAt: new Date(START.getTime() - 6 * MINUTE),
        lockedBy: 'dead-worker',
      },
    )

    expect(await recompute.runOne('live-worker')).toBe(true)

    const job = await statusOf(co, stuck.id)
    expect(job?.status).toBe('done')
    expect(job?.attempts).toBe(2)
    expect(job?.lockedBy).toBe('live-worker')
    const after = await snapshot(handle.db, co.companyId)
    expect(after.rows.filter((row) => row.employeeId === done.id)).toEqual(
      before.rows.filter((row) => row.employeeId === done.id),
    )
    expect(after.changes.filter((change) => change.employeeId === done.id)).toEqual(
      before.changes.filter((change) => change.employeeId === done.id),
    )
    expect(rowsOf(after.rows, pending.id)).toHaveLength(1)
  })

  it('C8: a lock younger than 5 minutes is left alone', async () => {
    const { co, people } = await companyWith(['Busy'])
    const [busy] = people
    if (!busy) throw new Error('setup')
    const recompute = createTestRecompute(handle.db, createTestClock())
    const running = await fx.job(
      co,
      { type: 'employees', ids: [busy.id], from: '2024-01-01' },
      {
        status: 'running',
        attempts: 1,
        lockedAt: new Date(START.getTime() - 4 * MINUTE),
        lockedBy: 'busy-worker',
      },
    )

    expect(await recompute.runOne('live-worker')).toBe(false)

    const job = await statusOf(co, running.id)
    expect(job?.status).toBe('running')
    expect(job?.lockedBy).toBe('busy-worker')
  })

  it('C8: a stale job whose key is already queued is merged into it, widening its from', async () => {
    const { co, people } = await companyWith(['Merged'])
    const [person] = people
    if (!person) throw new Error('setup')
    const recompute = createTestRecompute(handle.db, createTestClock())
    const stuck = await fx.job(
      co,
      { type: 'employees', ids: [person.id], from: '2026-05-01' },
      {
        status: 'running',
        attempts: 1,
        lockedAt: new Date(START.getTime() - 6 * MINUTE),
        lockedBy: 'dead-worker',
      },
    )
    const queued = await fx.job(co, { type: 'employees', ids: [person.id], from: '2026-08-01' })
    expect(queued.scopeKey).toBe(stuck.scopeKey)

    await recompute.drain()

    const merged = await statusOf(co, stuck.id)
    expect(merged?.status).toBe('merged')
    const survivor = await statusOf(co, queued.id)
    expect(survivor?.status).toBe('done')
    const survivorScope = survivor?.scope as { from: string } | undefined
    expect(survivorScope?.from).toBe('2026-05-01')
  })

  it('C8: a stale job on its fifth attempt fails with an error', async () => {
    const { co, people } = await companyWith(['Doomed'])
    const [person] = people
    if (!person) throw new Error('setup')
    const recompute = createTestRecompute(handle.db, createTestClock())
    const stuck = await fx.job(
      co,
      { type: 'employees', ids: [person.id], from: '2024-01-01' },
      {
        status: 'running',
        attempts: 5,
        lockedAt: new Date(START.getTime() - 6 * MINUTE),
        lockedBy: 'dead-worker',
      },
    )

    expect(await recompute.runOne('live-worker')).toBe(false)

    const job = await statusOf(co, stuck.id)
    expect(job?.status).toBe('failed')
    expect(job?.error).toMatch(/lock/i)
    expect(job?.finishedAt).not.toBeNull()
  })

  it('a processing error re-queues the job with a later run_after; other jobs still run; 5 attempts fail it', async () => {
    const { co, people } = await companyWith(['Broken', 'Fine'])
    const [broken, fine] = people
    if (!broken || !fine) throw new Error('setup')
    const real = createDerive({ queries: deriveQueries })
    const failing = {
      ...real,
      loadEmployeeTimeline: async (...args: Parameters<typeof real.loadEmployeeTimeline>) => {
        if (args[2] === broken.id) throw new Error('timeline exploded')
        return real.loadEmployeeTimeline(...args)
      },
    }
    const clock = createTestClock()
    const recompute = createTestRecompute(handle.db, clock, { derive: failing })
    const brokenJob = await fx.job(co, { type: 'employees', ids: [broken.id], from: '2024-01-01' })
    const fineJob = await fx.job(co, { type: 'employees', ids: [fine.id], from: '2024-01-01' })

    await recompute.drain()

    const retried = await statusOf(co, brokenJob.id)
    expect(retried?.status).toBe('queued')
    expect(retried?.attempts).toBe(1)
    expect(retried?.error).toContain('timeline exploded')
    expect(retried?.runAfter.getTime()).toBeGreaterThan(START.getTime())
    expect(retried?.lockedBy).toBeNull()
    expect((await statusOf(co, fineJob.id))?.status).toBe('done')
    const { rows } = await snapshot(handle.db, co.companyId)
    expect(rowsOf(rows, fine.id)).toHaveLength(1)
    expect(rowsOf(rows, broken.id)).toEqual([])

    // Not claimable before its run_after.
    expect(await recompute.runOne('live-worker')).toBe(false)

    for (let attempt = 2; attempt <= 5; attempt += 1) {
      clock.advance(MINUTE)
      await recompute.drain()
    }
    const failed = await statusOf(co, brokenJob.id)
    expect(failed?.status).toBe('failed')
    expect(failed?.attempts).toBe(5)
    expect(failed?.error).toContain('timeline exploded')
    expect(failed?.finishedAt).not.toBeNull()
  })
})
