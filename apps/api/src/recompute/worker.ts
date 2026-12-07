import { resolveAt, segments } from '../derive/build.js'
import { createDerive, deriveQueries, type Derive } from '../derive/load.js'
import type { CompanyContext } from '../derive/types.js'
import type { Db } from '../db/client.js'
import { insertAssignmentChanges } from '../db/queries/assignment_changes.queries.js'
import {
  listEmployeeIdsMatchingVersionFilter,
  listEmployeeIdsWithVersionBetween,
} from '../db/queries/employee_versions.queries.js'
import {
  deletePolicyAssignments,
  insertPolicyAssignments,
  listAssignmentsFromDate,
  listEmployeeIdsHoldingPolicies,
  lockEmployeeForRecompute,
  updatePolicyAssignment,
} from '../db/queries/policy_assignments.queries.js'
import {
  claimNextJob,
  getQueuedJobByScopeKey,
  insertRecomputeJobs,
  listStaleRunningJobs,
  markJobDone,
  markJobFailed,
  markJobMerged,
  markJobQueuedForRetry,
  widenQueuedJobFrom,
} from '../db/queries/recompute_jobs.queries.js'
import { listGroupsForRuleVersions } from '../db/queries/rule_condition_groups.queries.js'
import { listConditionsForRuleVersions } from '../db/queries/rule_conditions.queries.js'
import { listPolicyIdsOfRule } from '../db/queries/rule_version_policies.queries.js'
import { listVersionsOfRuleFrom } from '../db/queries/rule_versions.queries.js'
import type { PolicyAssignment, RecomputeJob } from '../db/schema/index.js'
import { inTransaction } from '../db/tx.js'
import type { Executor } from '../db/types.js'
import type { Clock } from '../lib/clock.js'
import { minDate, type IsoDate } from '../lib/dates.js'
import type { Logger } from '../lib/logger.js'
import { uuidv7 } from '../lib/uuid.js'
import type { CategoryDecision } from '../resolver/types.js'
import { createAffected } from './affected.js'
import {
  isEmptyPlan,
  planEmployeeWrites,
  refreshOpenReasons,
  type EmployeePlan,
  type PlannedUpdate,
  type StoredAssignment,
} from './plan.js'
import { parseJobScope } from './scope.js'

/**
 * Every query the worker runs, in one place: they are plain functions of the query modules, so the
 * whole dependency surface of the worker is visible here.
 */
const queries = {
  claimNextJob,
  listStaleRunningJobs,
  getQueuedJobByScopeKey,
  widenQueuedJobFrom,
  markJobDone,
  markJobQueuedForRetry,
  markJobFailed,
  markJobMerged,
  insertRecomputeJobs,
  lockEmployeeForRecompute,
  listAssignmentsFromDate,
  insertPolicyAssignments,
  updatePolicyAssignment,
  deletePolicyAssignments,
  insertAssignmentChanges,
  // The affected-people lookups, handed to `createAffected` as its dependencies too.
  listVersionsOfRuleFrom,
  listGroupsForRuleVersions,
  listConditionsForRuleVersions,
  listPolicyIdsOfRule,
  listEmployeeIdsMatchingVersionFilter,
  listEmployeeIdsHoldingPolicies,
  listEmployeeIdsWithVersionBetween,
}

// LLD Confirmed details 6: 500 employees per batch job.
const DEFAULT_BATCH_SIZE = 500
// LLD Confirmed details 6: a lock is dead once it is 5 minutes old.
const DEFAULT_LOCK_TIMEOUT_MS = 5 * 60_000
// LLD Confirmed details 6: the fifth attempt fails the job and shows it on the attention list.
const DEFAULT_MAX_ATTEMPTS = 5
// A retry waits this much longer per attempt; the LLD's 30-second feed lag leaves room to be quick.
const DEFAULT_RETRY_DELAY_MS = 2_000
// One reclaim pass empties a burst of dead locks; anything left is picked up by the next pass.
const STALE_LOCK_LIMIT = 50
// An empty queue is polled at this gap, so an idle worker costs one query per gap.
const DEFAULT_POLL_MS = 500

export type RecomputeDeps = {
  db: Db
  clock: Clock
  logger: Logger
  derive?: Pick<Derive, 'loadCompanyContext' | 'loadEmployeeTimeline'>
  batchSize?: number
  lockTimeoutMs?: number
  maxAttempts?: number
  retryDelayMs?: number
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

// A decision is a plain object; jsonb stores it as it is, so this is a widening, not a conversion.
const reasonColumn = (decision: CategoryDecision): Record<string, unknown> => ({ ...decision })

const storedOf = (row: PolicyAssignment): StoredAssignment => ({
  id: row.id,
  categoryId: row.categoryId,
  policyId: row.policyId,
  source: row.source,
  validFrom: row.validFrom,
  validTo: row.validTo,
  reason: row.reason,
})

// Only the keys the plan moved are sent, so a reason-only change never rewrites `valid_to`.
const updateSet = (
  update: PlannedUpdate,
  jobId: string,
): { validTo?: string | null; reason?: Record<string, unknown>; jobId: string } => {
  const set: { validTo?: string | null; reason?: Record<string, unknown>; jobId: string } = {
    jobId,
  }
  if (update.validTo !== undefined) set.validTo = update.validTo
  if (update.reason !== undefined) set.reason = reasonColumn(update.reason)
  return set
}

/** People in chunks of at most `size`, in the given order. Start-up splits a company the same way. */
export const chunk = <T>(items: readonly T[], size: number): T[][] => {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

// Code-unit order (never localeCompare) keeps every sort here reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const sortedDistinct = (values: readonly string[]): string[] =>
  [...new Set(values)].toSorted(compareStrings)

// The date a job's scope names, or nothing when the scope cannot be read: a rejected scope must not
// stop the job that absorbed it from running.
const scopeFrom = (scope: unknown): IsoDate | undefined => {
  try {
    return parseJobScope(scope).from
  } catch {
    return undefined
  }
}

export const createRecompute = (deps: RecomputeDeps) => {
  const { db, clock, logger } = deps
  const derive = deps.derive ?? createDerive({ queries: deriveQueries })
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE
  const lockTimeoutMs = deps.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS
  const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
  const affected = createAffected({ queries })

  // Wakes the loops that are sleeping between polls, so stop() does not wait for a timer.
  const sleepers = new Set<() => void>()
  let loops: Promise<void>[] = []
  let stopping = false

  const sleep = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const wake = (): void => {
        if (timer !== undefined) {
          clearTimeout(timer)
          timer = undefined
        }
        sleepers.delete(wake)
        resolve()
      }

      timer = setTimeout(wake, ms)
      sleepers.add(wake)
    })

  /**
   * A reclaimed job whose key is queued again cannot sit next to it: the unique index allows one
   * queued row per scope key. The queued job absorbs it and starts from the earlier date.
   */
  const requeueOrMerge = async (
    tx: Executor,
    job: RecomputeJob,
    opts: { runAfter: Date; error: string },
  ): Promise<void> => {
    const now = clock.now()
    const queued =
      job.scopeKey === null
        ? undefined
        : await queries.getQueuedJobByScopeKey(tx, job.companyId, job.scopeKey)

    if (queued === undefined) {
      await queries.markJobQueuedForRetry(tx, job.companyId, job.id, {
        error: opts.error,
        runAfter: opts.runAfter,
        now,
      })
      return
    }

    const from = scopeFrom(job.scope)
    if (from !== undefined) {
      await queries.widenQueuedJobFrom(tx, job.companyId, queued.id, from, now)
    }
    await queries.markJobMerged(tx, job.companyId, job.id, { error: opts.error, now })
  }

  // A dead worker's job goes back to the queue (or into the job already waiting for its scope); a
  // job that has used its attempts fails instead of looping forever.
  const reclaimStaleLocks = async (): Promise<void> => {
    const now = clock.now()
    const lockedBefore = new Date(now.getTime() - lockTimeoutMs)

    await inTransaction(db, async (tx) => {
      const stale = await queries.listStaleRunningJobs(tx, {
        lockedBefore,
        limit: STALE_LOCK_LIMIT,
      })

      for (const job of stale) {
        if (job.attempts >= maxAttempts) {
          logger.error('recompute job lock expired out of attempts', {
            jobId: job.id,
            companyId: job.companyId,
            attempts: job.attempts,
          })
          await queries.markJobFailed(tx, job.companyId, job.id, {
            error: `lock expired after ${job.attempts} attempts`,
            now,
          })
          continue
        }

        logger.warn('reclaiming a stale recompute job lock', {
          jobId: job.id,
          companyId: job.companyId,
          attempts: job.attempts,
        })
        await requeueOrMerge(tx, job, { runAfter: now, error: 'lock expired' })
      }
    })
  }

  const handleFailure = async (job: RecomputeJob, error: unknown): Promise<void> => {
    const message = errorMessage(error)
    const now = clock.now()

    logger.error('recompute job failed', {
      jobId: job.id,
      companyId: job.companyId,
      attempts: job.attempts,
      err: error,
    })

    await inTransaction(db, async (tx) => {
      if (job.attempts >= maxAttempts) {
        await queries.markJobFailed(tx, job.companyId, job.id, { error: message, now })
        return
      }

      // Later attempts wait longer, so a database that is down is not hammered by its own retries.
      await requeueOrMerge(tx, job, {
        runAfter: new Date(now.getTime() + job.attempts * retryDelayMs),
        error: message,
      })
    })
  }

  const applyPlan = async (
    tx: Executor,
    job: RecomputeJob,
    employeeId: string,
    singles: ReadonlyMap<string, boolean>,
    plan: EmployeePlan,
  ): Promise<void> => {
    const now = clock.now()

    for (const update of plan.updates) {
      await queries.updatePolicyAssignment(
        tx,
        job.companyId,
        update.id,
        updateSet(update, job.id),
        now,
      )
    }

    await queries.deletePolicyAssignments(tx, job.companyId, plan.deletes)

    await queries.insertPolicyAssignments(
      tx,
      job.companyId,
      plan.inserts.map((insert) => ({
        id: uuidv7(),
        employeeId,
        categoryId: insert.categoryId,
        policyId: insert.policyId,
        single: singles.get(insert.categoryId) === true,
        validFrom: insert.validFrom,
        validTo: insert.validTo,
        source: insert.source,
        reason: reasonColumn(insert.reason),
        jobId: job.id,
        createdAt: now,
        updatedAt: now,
      })),
    )

    await queries.insertAssignmentChanges(
      tx,
      job.companyId,
      plan.changes.map((change) => ({
        employeeId,
        categoryId: change.categoryId,
        effectiveDate: change.effectiveDate,
        before: [...change.before],
        after: [...change.after],
        jobId: job.id,
        causeEventId: job.causeEventId,
        createdAt: now,
        updatedAt: now,
      })),
    )
  }

  // One transaction per employee: a rerun after a failure starts from a state that already holds
  // every person the crashed run finished, so those people write nothing again.
  const recomputeEmployee = async (
    job: RecomputeJob,
    ctx: CompanyContext,
    singles: ReadonlyMap<string, boolean>,
    employeeId: string,
    scopeFromDate: IsoDate,
  ): Promise<void> => {
    await inTransaction(db, async (tx) => {
      await queries.lockEmployeeForRecompute(tx, job.companyId, employeeId)

      const today = clock.today()
      const from = minDate(scopeFromDate, today)
      const timeline = await derive.loadEmployeeTimeline(tx, job.companyId, employeeId)
      const desired = refreshOpenReasons(
        segments(ctx, timeline, from, today),
        resolveAt(ctx, timeline, today),
      )
      const stored = (
        await queries.listAssignmentsFromDate(tx, job.companyId, employeeId, from)
      ).map(storedOf)
      const plan = planEmployeeWrites({ stored, desired, from, today })

      // A run that changes nothing issues no insert, update or delete: `updated_at` and the change
      // feed stay exactly as they were.
      if (isEmptyPlan(plan)) return

      await applyPlan(tx, job, employeeId, singles, plan)
    })
  }

  const recomputeEmployees = async (
    job: RecomputeJob,
    workerId: string,
    ids: readonly string[],
    from: IsoDate,
  ): Promise<void> => {
    const ctx = await derive.loadCompanyContext(db, job.companyId)
    const singles = new Map(
      ctx.categories.map((category) => [category.id, category.cardinality === 'one']),
    )

    for (const employeeId of ids) {
      await recomputeEmployee(job, ctx, singles, employeeId, from)
      // On PGlite one connection serves the API too; yielding between people keeps it answering.
      await new Promise<void>((resolve) => {
        setImmediate(() => {
          resolve()
        })
      })
    }

    await queries.markJobDone(db, job.companyId, job.id, { workerId, now: clock.now() })
  }

  // A rule or cat job only finds its people and finishes: the work itself is one batch job per
  // chunk of employees, so a big company is retried and observed in pieces.
  const splitIntoBatches = async (
    job: RecomputeJob,
    workerId: string,
    ids: readonly string[],
    from: IsoDate,
  ): Promise<void> => {
    const now = clock.now()
    const batches = chunk(sortedDistinct(ids), batchSize).map((batch) => ({
      id: uuidv7(),
      scope: { type: 'employees' as const, ids: batch, from },
      scopeKey: null,
      batchOf: job.id,
      causeEventId: job.causeEventId,
      status: 'queued' as const,
      attempts: 0,
      runAfter: now,
    }))

    // Batches and the parent's `done` commit together, so a reader never sees a finished parent
    // whose batches are missing.
    await inTransaction(db, async (tx) => {
      await queries.insertRecomputeJobs(tx, job.companyId, batches)
      await queries.markJobDone(tx, job.companyId, job.id, { workerId, now })
    })
  }

  const processJob = async (job: RecomputeJob, workerId: string): Promise<void> => {
    const scope = parseJobScope(job.scope)
    const today = clock.today()
    // Nothing is stored after today: a job for a future date rewrites only the window that exists.
    const from = minDate(scope.from, today)

    switch (scope.type) {
      case 'rule':
        await splitIntoBatches(
          job,
          workerId,
          await affected.ruleAffected(db, job.companyId, scope.ruleId, { from, today }),
          from,
        )
        return
      case 'cat':
        await splitIntoBatches(
          job,
          workerId,
          await affected.categoryAffected(db, job.companyId, scope.categoryId, { from, today }),
          from,
        )
        return
      case 'employees':
        await recomputeEmployees(job, workerId, scope.ids, from)
    }
  }

  /** Claims and processes at most one job; false when the queue had nothing claimable. */
  const runOne = async (workerId: string): Promise<boolean> => {
    await reclaimStaleLocks()

    const job = await queries.claimNextJob(db, { now: clock.now(), workerId })
    if (job === undefined) return false

    try {
      await processJob(job, workerId)
    } catch (error) {
      // The claim counted an attempt; the queue owns what happens next, the caller never sees a
      // processing error as a crash.
      await handleFailure(job, error)
    }

    return true
  }

  /** Processes jobs until the queue is empty, for start-up, tests and the nightly endpoint. */
  const drain = async (): Promise<number> => {
    let processed = 0
    while (await runOne('drain')) processed += 1
    return processed
  }

  const runLoop = async (workerId: string, pollMs: number): Promise<void> => {
    // stop() sets `stopping` from another task, which no loop condition here can see.
    // oxlint-disable-next-line no-unmodified-loop-condition
    while (!stopping) {
      let claimed = false
      try {
        claimed = await runOne(workerId)
      } catch (error) {
        // A failed claim is the database's problem; the loop stays alive and tries again.
        logger.error('recompute worker loop failed', { workerId, err: error })
      }
      if (!claimed && !stopping) await sleep(pollMs)
    }
  }

  const startWorkers = (opts: { count: number; pollMs?: number }): void => {
    if (loops.length > 0) throw new Error('Recompute workers are already running')

    const pollMs = opts.pollMs ?? DEFAULT_POLL_MS
    stopping = false
    loops = Array.from({ length: opts.count }, (_, index) => runLoop(`worker-${index + 1}`, pollMs))
  }

  const stop = async (): Promise<void> => {
    stopping = true
    // Waking a sleeper removes it from the set; the remaining ones are still visited.
    for (const wake of sleepers) wake()

    const running = loops
    loops = []
    await Promise.all(running)
  }

  return { runOne, drain, startWorkers, stop }
}

export type Recompute = ReturnType<typeof createRecompute>
