import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Db, DbHandle } from '../../src/db/client.js'
import { getRecomputeJobById } from '../../src/db/queries/recompute_jobs.queries.js'
import type { RecomputeJob } from '../../src/db/schema/index.js'
import { createFixtures, type CompanyRef, type Fixtures } from '../fixtures/index.js'
import { createTestDb } from '../helpers/db.js'
import { createTestClock, createTestRecompute } from './helpers.js'

const POLL_MS = 5
const POLL_INTERVAL_MS = 10
const POLL_TIMEOUT_MS = 5_000
const POLL_ATTEMPTS = POLL_TIMEOUT_MS / POLL_INTERVAL_MS

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
 * Waits for a job to reach `status` by polling the row itself: the loops expose no completion hook,
 * and a real poll is what a caller of the queue would do too.
 */
const waitForStatus = async (
  db: Db,
  companyId: string,
  jobId: string,
  status: RecomputeJob['status'],
): Promise<RecomputeJob> => {
  for (let attempt = 0; attempt <= POLL_ATTEMPTS; attempt += 1) {
    const job = await getRecomputeJobById(db, companyId, jobId)
    if (job?.status === status) return job
    await sleep(POLL_INTERVAL_MS)
  }
  throw new Error(`job ${jobId} did not reach "${status}" within ${POLL_TIMEOUT_MS} ms`)
}

describe('recompute worker loops', () => {
  let handle: DbHandle
  let fx: Fixtures

  beforeAll(async () => {
    handle = await createTestDb()
    fx = createFixtures(handle.db)
  })

  afterAll(async () => {
    await handle.close()
  })

  // One `one` category with an everyone rule and the named people hired on 2024-01-01.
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
    (await getRecomputeJobById(handle.db, co.companyId, id))?.status

  it('processes a job queued before start and one queued after start, then stops', async () => {
    const { co, people } = await companyWith(['Before', 'After'])
    const [person] = people
    if (person === undefined) throw new Error('setup')
    const recompute = createTestRecompute(handle.db, createTestClock())
    const earlier = await fx.job(co, {
      type: 'employees',
      ids: [person.id],
      from: '2024-01-01',
    })

    try {
      recompute.startWorkers({ count: 2, pollMs: POLL_MS })
      await waitForStatus(handle.db, co.companyId, earlier.id, 'done')

      // A job that arrives while the loops are already polling is claimed by the next poll.
      const later = await fx.job(co, { type: 'employees', ids: [person.id], from: '2024-01-01' })
      await waitForStatus(handle.db, co.companyId, later.id, 'done')
    } finally {
      await recompute.stop()
    }

    expect(await statusOf(co, earlier.id)).toBe('done')
  })

  it('refuses a second start, resolves on stop, then starts again after stop', async () => {
    const { co, people } = await companyWith(['Restart'])
    const [person] = people
    if (person === undefined) throw new Error('setup')
    const recompute = createTestRecompute(handle.db, createTestClock())
    let waiting: RecomputeJob | undefined

    try {
      recompute.startWorkers({ count: 2, pollMs: POLL_MS })
      expect(() => recompute.startWorkers({ count: 1, pollMs: POLL_MS })).toThrow(
        'Recompute workers are already running',
      )

      // stop() has to resolve while the loops are running and sleeping between polls.
      await expect(recompute.stop()).resolves.toBeUndefined()

      // Nothing is polling any more, so a job queued now waits in the queue.
      waiting = await fx.job(co, {
        type: 'employees',
        ids: [person.id],
        from: '2024-01-01',
      })
      await sleep(100)
      expect(await statusOf(co, waiting.id)).toBe('queued')

      // stop() leaves the workers restartable: the waiting job is picked up by the new loops.
      recompute.startWorkers({ count: 2, pollMs: POLL_MS })
      await waitForStatus(handle.db, co.companyId, waiting.id, 'done')
    } finally {
      await recompute.stop()
    }

    if (waiting === undefined) throw new Error('setup')
    expect(await statusOf(co, waiting.id)).toBe('done')
  })
})
