import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/db/client.js'
import {
  listEmployeeIdsWithVersionBetween,
  listEmployeeIdsMatchingVersionFilter,
  supersedeEmployeeVersions,
} from '../../src/db/queries/employee_versions.queries.js'
import {
  insertPolicyAssignments,
  listAssignmentsFromDate,
  listEmployeeIdsHoldingPolicies,
  updatePolicyAssignment,
} from '../../src/db/queries/policy_assignments.queries.js'
import {
  claimNextJob,
  getRecomputeJobById,
  markJobDone,
  widenQueuedJobFrom,
} from '../../src/db/queries/recompute_jobs.queries.js'
import { employeeVersions, recomputeJobs } from '../../src/db/schema/index.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import {
  createFixtures,
  type CompanyRef,
  type EmployeeVersionSpec,
  type Fixtures,
} from '../fixtures/index.js'
import { createTestDb } from '../helpers/db.js'

const NOW = new Date('2026-12-06T12:00:00Z')

const sorted = (ids: string[]): string[] => ids.toSorted()

/** One employee with a single current version, the shape every test here needs. */
const employee = async (
  fx: Fixtures,
  co: CompanyRef,
  fullName: string,
  version: EmployeeVersionSpec = { validFrom: '2023-03-01' },
): Promise<string> => (await fx.employee(co, { fullName, versions: [version] })).id

describe('recompute worker queries', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  // claimNextJob serves every company, so one test's queued jobs must not reach the next test.
  afterEach(async () => {
    await handle.db.update(recomputeJobs).set({ status: 'done', finishedAt: NOW })
  })

  it('claims the oldest claimable job, skips a future run_after and counts the attempt', async () => {
    const fx = createFixtures(handle.db)
    const co = await fx.company()
    const first = await employee(fx, co, 'Ada Lovelace')
    const second = await employee(fx, co, 'Sam Reed')
    const future = await employee(fx, co, 'Priya Raman')

    const oldest = await fx.job(
      co,
      { type: 'employees', ids: [first], from: '2026-11-01' },
      { runAfter: new Date('2026-12-06T11:00:00Z'), attempts: 2 },
    )
    const middle = await fx.job(
      co,
      { type: 'employees', ids: [second], from: '2026-11-01' },
      { runAfter: new Date('2026-12-06T11:30:00Z') },
    )
    const later = await fx.job(
      co,
      { type: 'employees', ids: [future], from: '2026-11-01' },
      { runAfter: new Date('2026-12-07T00:00:00Z') },
    )

    const claimed = await claimNextJob(handle.db, { now: NOW, workerId: 'worker-1' })
    expect(claimed?.id).toBe(oldest.id)
    expect(claimed?.status).toBe('running')
    expect(claimed?.attempts).toBe(3)
    expect(claimed?.lockedAt).toEqual(NOW)
    expect(claimed?.lockedBy).toBe('worker-1')

    const nextClaimed = await claimNextJob(handle.db, { now: NOW, workerId: 'worker-2' })
    expect(nextClaimed?.id).toBe(middle.id)
    expect(nextClaimed?.attempts).toBe(1)

    // Only the one whose run_after is still in the future is left, and it is not claimable yet.
    expect(await claimNextJob(handle.db, { now: NOW, workerId: 'worker-1' })).toBeUndefined()
    expect((await getRecomputeJobById(handle.db, co.companyId, later.id))?.status).toBe('queued')

    const claimedLater = await claimNextJob(handle.db, {
      now: new Date('2026-12-07T00:00:00Z'),
      workerId: 'worker-1',
    })
    expect(claimedLater?.id).toBe(later.id)
  })

  it('breaks a run_after tie by id', async () => {
    const fx = createFixtures(handle.db)
    const co = await fx.company()
    const one = await employee(fx, co, 'Ada Lovelace')
    const two = await employee(fx, co, 'Sam Reed')
    const runAfter = new Date('2026-12-06T09:00:00Z')

    const a = await fx.job(co, { type: 'employees', ids: [one], from: '2026-10-01' }, { runAfter })
    const b = await fx.job(co, { type: 'employees', ids: [two], from: '2026-10-01' }, { runAfter })

    const claimed = await claimNextJob(handle.db, { now: NOW, workerId: 'worker-1' })
    expect(claimed?.id).toBe(sorted([a.id, b.id])[0])
  })

  it('widens a queued job to the earlier date only, both ways', async () => {
    const fx = createFixtures(handle.db)
    const co = await fx.company()
    const id = await employee(fx, co, 'Ada Lovelace')
    const job = await fx.job(co, { type: 'employees', ids: [id], from: '2026-12-06' })

    await widenQueuedJobFrom(handle.db, co.companyId, job.id, '2026-12-01', NOW)
    expect((await getRecomputeJobById(handle.db, co.companyId, job.id))?.scope).toEqual({
      type: 'employees',
      ids: [id],
      from: '2026-12-01',
    })

    // A later date never moves the start forward.
    await widenQueuedJobFrom(handle.db, co.companyId, job.id, '2026-12-04', NOW)
    const afterLater = await getRecomputeJobById(handle.db, co.companyId, job.id)
    expect(afterLater?.scope).toEqual({ type: 'employees', ids: [id], from: '2026-12-01' })
    expect(afterLater?.updatedAt).toEqual(NOW)

    // A still earlier date wins.
    await widenQueuedJobFrom(handle.db, co.companyId, job.id, '2026-11-15', NOW)
    const afterEarlier = await getRecomputeJobById(handle.db, co.companyId, job.id)
    expect(afterEarlier?.scope).toEqual({ type: 'employees', ids: [id], from: '2026-11-15' })
  })

  it('refuses markJobDone from a worker that does not hold the lock', async () => {
    const fx = createFixtures(handle.db)
    const co = await fx.company()
    const employeeId = await employee(fx, co, 'Ada Lovelace')
    const job = await fx.job(co, { type: 'employees', ids: [employeeId], from: '2026-12-01' })

    // Not claimed yet, so nothing to finish.
    expect(
      await markJobDone(handle.db, co.companyId, job.id, { workerId: 'worker-1', now: NOW }),
    ).toBe(false)

    const claimed = await claimNextJob(handle.db, { now: NOW, workerId: 'worker-1' })
    expect(claimed?.id).toBe(job.id)

    expect(
      await markJobDone(handle.db, co.companyId, job.id, { workerId: 'worker-2', now: NOW }),
    ).toBe(false)
    expect((await getRecomputeJobById(handle.db, co.companyId, job.id))?.status).toBe('running')

    expect(
      await markJobDone(handle.db, co.companyId, job.id, { workerId: 'worker-1', now: NOW }),
    ).toBe(true)
    const done = await getRecomputeJobById(handle.db, co.companyId, job.id)
    expect(done?.status).toBe('done')
    expect(done?.finishedAt).toEqual(NOW)
    expect(done?.error).toBeNull()
    expect(done?.lockedBy).toBe('worker-1')
  })

  it('reads assignments that still reach from: a row ending exactly at from is included', async () => {
    const fx = createFixtures(handle.db)
    const co = await fx.company()
    const cat = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const policy = await fx.policy(co, cat, 'Semi-monthly')
    const otherPolicy = await fx.policy(co, cat, 'Bi-weekly')
    const employeeId = await employee(fx, co, 'Sam Reed')
    const otherEmployeeId = await employee(fx, co, 'Priya Raman')
    const job = await fx.job(co, { type: 'employees', ids: [employeeId], from: '2026-06-02' })

    const assignment = (
      forEmployee: string,
      policyId: string,
      validFrom: string,
      validTo: string | null,
    ) => ({
      id: uuidv7(),
      employeeId: forEmployee,
      policyId,
      categoryId: cat.id,
      single: true,
      validFrom,
      validTo,
      source: 'rule' as const,
      reason: {},
      jobId: job.id,
    })

    await insertPolicyAssignments(handle.db, co.companyId, [
      // ends before `from`: out of scope.
      assignment(employeeId, policy.id, '2026-01-01', '2026-06-01'),
      // ends exactly at `from`: still extendable, so in scope.
      assignment(employeeId, policy.id, '2026-06-01', '2026-06-02'),
      // another employee's open-ended row: never in this employee's list.
      assignment(otherEmployeeId, otherPolicy.id, '2026-06-02', null),
    ])

    const rows = await listAssignmentsFromDate(handle.db, co.companyId, employeeId, '2026-06-02')
    expect(rows.map((row) => row.validFrom)).toEqual(['2026-06-01'])
    expect(rows.map((row) => row.validTo)).toEqual(['2026-06-02'])
    expect(rows.every((row) => row.employeeId === employeeId)).toBe(true)

    const otherRows = await listAssignmentsFromDate(
      handle.db,
      co.companyId,
      otherEmployeeId,
      '2026-06-02',
    )
    expect(otherRows.map((row) => row.validFrom)).toEqual(['2026-06-02'])
    expect(otherRows.map((row) => row.validTo)).toEqual([null])
  })

  it('clears valid_to with null and leaves the reason alone when it is not given', async () => {
    const fx = createFixtures(handle.db)
    const co = await fx.company()
    const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const pto = await fx.category(co, { key: 'pto', cardinality: 'one' })
    const payPolicy = await fx.policy(co, pay, 'Semi-monthly')
    const ptoPolicy = await fx.policy(co, pto, 'Unlimited')
    const employeeId = await employee(fx, co, 'Sam Reed')
    const job = await fx.job(co, { type: 'employees', ids: [employeeId], from: '2026-12-01' })
    const secondJob = await fx.job(
      co,
      { type: 'employees', ids: [employeeId], from: '2026-12-02' },
      { status: 'done' },
    )

    const base = {
      employeeId,
      single: true,
      source: 'rule' as const,
      jobId: job.id,
    }
    const [clearEnd, keepEnd] = [
      {
        ...base,
        id: uuidv7(),
        policyId: payPolicy.id,
        categoryId: pay.id,
        validFrom: '2026-01-01',
        validTo: '2027-01-01',
        reason: { decidedAt: 'specificity' },
      },
      {
        ...base,
        id: uuidv7(),
        policyId: ptoPolicy.id,
        categoryId: pto.id,
        validFrom: '2026-01-01',
        validTo: '2027-01-01',
        reason: { decidedAt: 'specificity' },
      },
    ]
    await insertPolicyAssignments(handle.db, co.companyId, [clearEnd, keepEnd])

    await updatePolicyAssignment(
      handle.db,
      co.companyId,
      clearEnd.id,
      { validTo: null, jobId: secondJob.id },
      NOW,
    )
    const cleared = await listAssignmentsFromDate(handle.db, co.companyId, employeeId, '2026-12-01')
    const clearedRow = cleared.find((row) => row.id === clearEnd.id)
    expect(clearedRow?.validTo).toBeNull()
    expect(clearedRow?.jobId).toBe(secondJob.id)
    expect(clearedRow?.reason).toEqual({ decidedAt: 'specificity' })
    expect(clearedRow?.updatedAt).toEqual(NOW)

    await updatePolicyAssignment(
      handle.db,
      co.companyId,
      keepEnd.id,
      { reason: { decidedAt: 'priority' }, jobId: secondJob.id },
      NOW,
    )
    const changedReason = await listAssignmentsFromDate(
      handle.db,
      co.companyId,
      employeeId,
      '2026-12-01',
    )
    const keptRow = changedReason.find((row) => row.id === keepEnd.id)
    expect(keptRow?.validTo).toBe('2027-01-01')
    expect(keptRow?.reason).toEqual({ decidedAt: 'priority' })
  })

  it('finds employees whose current versions overlap [from, to] and ignores superseded rows', async () => {
    const fx = createFixtures(handle.db)
    const co = await fx.company()
    const sales = await fx.department(co, 'Sales')
    const range = { from: '2026-06-01', to: '2026-06-30' }

    const openEnded = await employee(fx, co, 'Priya Raman')
    await employee(fx, co, 'Sam Reed', { validFrom: '2026-07-01' })
    const startsOnTo = await employee(fx, co, 'Ada Lovelace', {
      validFrom: '2026-06-30',
      departmentId: sales,
    })
    await employee(fx, co, 'Raj Patel', { validFrom: '2025-01-01', validTo: '2026-06-01' })
    const superseded = await fx.employee(co, {
      fullName: 'Kit Marlowe',
      versions: [{ validFrom: '2025-02-01' }],
    })
    await supersedeEmployeeVersions(handle.db, co.companyId, superseded.versionIds, NOW)

    const ids = await listEmployeeIdsWithVersionBetween(handle.db, co.companyId, range)
    expect(ids).toEqual(sorted([openEnded, startsOnTo]))

    // A caller's condition narrows the same lookup.
    const inSales = await listEmployeeIdsMatchingVersionFilter(
      handle.db,
      co.companyId,
      range,
      eq(employeeVersions.departmentId, sales),
    )
    expect(inSales).toEqual([startsOnTo])
  })

  it('lists the employees holding any of the policies on or after from', async () => {
    const fx = createFixtures(handle.db)
    const co = await fx.company()
    const cat = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
    const policy = await fx.policy(co, cat, 'Semi-monthly')
    const otherPolicy = await fx.policy(co, cat, 'Bi-weekly')
    const holder = await employee(fx, co, 'Priya Raman')
    const otherHolder = await employee(fx, co, 'Sam Reed')
    const endedBefore = await employee(fx, co, 'Ada Lovelace')
    const job = await fx.job(co, { type: 'cat', categoryId: cat.id, from: '2026-06-01' })

    const assignment = (
      forEmployee: string,
      policyId: string,
      validFrom: string,
      validTo: string | null,
    ) => ({
      id: uuidv7(),
      employeeId: forEmployee,
      policyId,
      categoryId: cat.id,
      single: true,
      validFrom,
      validTo,
      source: 'rule' as const,
      reason: {},
      jobId: job.id,
    })

    await insertPolicyAssignments(handle.db, co.companyId, [
      assignment(holder, policy.id, '2026-01-01', null),
      assignment(otherHolder, otherPolicy.id, '2026-01-01', null),
      // ended before `from` is not holding it any more.
      assignment(endedBefore, policy.id, '2025-01-01', '2025-06-01'),
    ])

    expect(
      await listEmployeeIdsHoldingPolicies(handle.db, co.companyId, [policy.id], '2026-06-01'),
    ).toEqual([holder])
    expect(
      await listEmployeeIdsHoldingPolicies(
        handle.db,
        co.companyId,
        [policy.id, otherPolicy.id],
        '2026-06-01',
      ),
    ).toEqual(sorted([holder, otherHolder]))
    expect(await listEmployeeIdsHoldingPolicies(handle.db, co.companyId, [], '2026-06-01')).toEqual(
      [],
    )
  })
})
