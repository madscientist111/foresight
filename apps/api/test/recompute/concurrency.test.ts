import { describe, expect, it } from 'vitest'
import type { Db } from '../../src/db/client.js'
import { listEmployees } from '../../src/db/queries/employees.queries.js'
import { listJobsForCompany } from '../../src/db/queries/recompute_jobs.queries.js'
import { createFixtures } from '../fixtures/index.js'
import { createTestDb } from '../helpers/db.js'
import { createTestClock, createTestRecompute, snapshot } from './helpers.js'

const EMPLOYEES = 40

// A company whose 40 people get one emp:<id> job each; names are fixed so two databases compare.
const buildScenario = async (db: Db) => {
  const fx = createFixtures(db)
  const co = await fx.company()
  const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
  const biweekly = await fx.policy(co, pay, 'Bi-weekly')
  const semi = await fx.policy(co, pay, 'Semi-monthly')
  await fx.categoryDefault(co, pay, biweekly, { validFrom: '2020-01-01' })
  await fx.rule(co, {
    name: 'California semi-monthly',
    validFrom: '2020-01-01',
    priority: null,
    policies: [semi],
    include: [[['state', 'is', 'CA']]],
  })
  for (let index = 0; index < EMPLOYEES; index += 1) {
    const person = await fx.employee(co, {
      fullName: `Person ${index}`,
      email: `person${index}@example.test`,
      versions: [
        { validFrom: '2024-01-01', state: index % 2 === 0 ? 'CA' : 'TX' },
        { validFrom: '2025-06-01', state: index % 3 === 0 ? 'CA' : 'NY' },
      ],
    })
    await fx.job(co, { type: 'employees', ids: [person.id], from: '2024-01-01' })
  }
  return co
}

// Rows keyed by email and policy name position, so two databases with different ids compare equal.
const comparable = async (db: Db, companyId: string) => {
  const emails = new Map((await listEmployees(db, companyId)).map((e) => [e.id, e.email]))
  const { rows, changes } = await snapshot(db, companyId)
  return {
    rows: rows
      .map((row) => `${emails.get(row.employeeId)} ${row.source} ${row.validFrom} ${row.validTo}`)
      .toSorted(),
    changes: changes
      .map(
        (change) =>
          `${emails.get(change.employeeId)} ${change.effectiveDate} ${change.before.length}->${change.after.length}`,
      )
      .toSorted(),
  }
}

const drainWith = async (recompute: ReturnType<typeof createTestRecompute>, workerId: string) => {
  let processed = 0
  while (await recompute.runOne(workerId)) processed += 1
  return processed
}

// Real concurrency needs real connections: run with TEST_DATABASE_URL pointing at a Postgres server.
describe.skipIf(!process.env.TEST_DATABASE_URL)('two workers on real Postgres', () => {
  it('never process the same job twice and end with the rows one worker writes', async () => {
    const parallel = await createTestDb()
    const serial = await createTestDb()
    try {
      const parallelCo = await buildScenario(parallel.db)
      const serialCo = await buildScenario(serial.db)
      const clock = createTestClock()

      const first = createTestRecompute(parallel.db, clock)
      const second = createTestRecompute(parallel.db, clock)
      const [byFirst, bySecond] = await Promise.all([
        drainWith(first, 'worker-a'),
        drainWith(second, 'worker-b'),
      ])

      await createTestRecompute(serial.db, clock).drain()

      expect(byFirst + bySecond).toBe(EMPLOYEES)
      const jobs = await listJobsForCompany(parallel.db, parallelCo.companyId)
      expect(jobs).toHaveLength(EMPLOYEES)
      expect(jobs.every((job) => job.status === 'done' && job.attempts === 1)).toBe(true)
      expect(await comparable(parallel.db, parallelCo.companyId)).toEqual(
        await comparable(serial.db, serialCo.companyId),
      )
      console.log(`two-worker check: worker-a ${byFirst} jobs, worker-b ${bySecond} jobs`)
    } finally {
      await parallel.close()
      await serial.close()
    }
  }, 120_000)
})
