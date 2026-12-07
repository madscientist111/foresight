import { and, asc, count, eq, lt, lte, or, sql } from 'drizzle-orm'
import { uuidv7 } from '../../lib/uuid.js'
import { recomputeJobs, type NewRecomputeJob, type RecomputeJob } from '../schema/index.js'
import type { Executor } from '../types.js'
import { touch } from './helpers.js'

export const insertRecomputeJob = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewRecomputeJob, 'companyId'>,
): Promise<RecomputeJob> => {
  const rows = await ex
    .insert(recomputeJobs)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getRecomputeJobById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<RecomputeJob | undefined> => {
  const rows = await ex
    .select()
    .from(recomputeJobs)
    .where(and(eq(recomputeJobs.companyId, companyId), eq(recomputeJobs.id, id)))
    .limit(1)
  return rows[0]
}

export const listQueuedJobs = async (ex: Executor, companyId: string): Promise<RecomputeJob[]> =>
  ex
    .select()
    .from(recomputeJobs)
    .where(and(eq(recomputeJobs.companyId, companyId), eq(recomputeJobs.status, 'queued')))
    .orderBy(asc(recomputeJobs.runAfter), asc(recomputeJobs.id))

export type JobScope =
  | { type: 'employees'; ids: string[]; from: string }
  | { type: 'rule'; ruleId: string; from: string }
  | { type: 'cat'; categoryId: string; from: string }

export type EnqueueJobInput = {
  scope: JobScope
  scopeKey: string
  causeEventId: string
  now: Date
}

/**
 * Queues a job for a scope key, or merges into the job already queued for it: the merged job
 * keeps the earliest `from` (dates are ISO strings, so `least` compares them correctly), the
 * cause event and the run time of the first write. The partial unique index only covers queued
 * jobs, so a job that is already running is left alone and a new one is queued beside it.
 */
export const enqueueJob = async (
  ex: Executor,
  companyId: string,
  input: EnqueueJobInput,
): Promise<{ id: string }> => {
  const rows = await ex
    .insert(recomputeJobs)
    .values({
      id: uuidv7(),
      companyId,
      scope: input.scope,
      scopeKey: input.scopeKey,
      causeEventId: input.causeEventId,
      status: 'queued',
      runAfter: input.now,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoUpdate({
      target: [recomputeJobs.companyId, recomputeJobs.scopeKey],
      targetWhere: sql`status = 'queued'`,
      set: {
        scope: sql`jsonb_set(${recomputeJobs.scope}, '{from}', to_jsonb(least(${recomputeJobs.scope}->>'from', excluded.scope->>'from')))`,
        updatedAt: sql`excluded.updated_at`,
      },
    })
    .returning({ id: recomputeJobs.id })
  const row = rows[0]
  if (!row) throw new Error('enqueueJob returned no row')
  return row
}

export const recomputeJobQueries = {
  insertRecomputeJob,
  getRecomputeJobById,
  listQueuedJobs,
  enqueueJob,
}

// ---------------------------------------------------------------------------------------------
// Worker queries (Step 6). `claimNextJob` and `listStaleRunningJobs` are the only queries in the
// codebase without a companyId: one worker serves every company, so it cannot be scoped to one.
// ---------------------------------------------------------------------------------------------

/**
 * Cross-company: the worker serves every company, so this query has no companyId.
 * Takes the oldest claimable job with `FOR UPDATE SKIP LOCKED` and marks it running for this worker.
 */
export const claimNextJob = async (
  ex: Executor,
  opts: { now: Date; workerId: string },
): Promise<RecomputeJob | undefined> => {
  const claimable = ex
    .select({ id: recomputeJobs.id })
    .from(recomputeJobs)
    .where(and(eq(recomputeJobs.status, 'queued'), lte(recomputeJobs.runAfter, opts.now)))
    .orderBy(asc(recomputeJobs.runAfter), asc(recomputeJobs.id))
    .limit(1)
    .for('update', { skipLocked: true })

  const rows = await ex
    .update(recomputeJobs)
    .set(
      touch(
        {
          status: 'running' as const,
          lockedAt: opts.now,
          lockedBy: opts.workerId,
          attempts: sql`${recomputeJobs.attempts} + 1`,
        },
        opts.now,
      ),
    )
    .where(eq(recomputeJobs.id, claimable))
    .returning()
  return rows[0]
}

/**
 * Cross-company: the worker serves every company, so this query has no companyId.
 * Jobs whose lock is older than the reclaim window; the caller re-queues or merges each one.
 */
export const listStaleRunningJobs = async (
  ex: Executor,
  opts: { lockedBefore: Date; limit: number },
): Promise<RecomputeJob[]> =>
  ex
    .select()
    .from(recomputeJobs)
    .where(and(eq(recomputeJobs.status, 'running'), lt(recomputeJobs.lockedAt, opts.lockedBefore)))
    .orderBy(asc(recomputeJobs.lockedAt), asc(recomputeJobs.id))
    .limit(opts.limit)
    .for('update', { skipLocked: true })

/** The queued job for a scope key, locked so a merge and the writer cannot both win. */
export const getQueuedJobByScopeKey = async (
  ex: Executor,
  companyId: string,
  scopeKey: string,
): Promise<RecomputeJob | undefined> => {
  const rows = await ex
    .select()
    .from(recomputeJobs)
    .where(
      and(
        eq(recomputeJobs.companyId, companyId),
        eq(recomputeJobs.scopeKey, scopeKey),
        eq(recomputeJobs.status, 'queued'),
      ),
    )
    .limit(1)
    .for('update')
  return rows[0]
}

/**
 * Moves a queued job's `scope.from` earlier (never later): the merge rule of the LLD.
 * ISO date strings sort as text, so `least()` on them is the earlier date.
 */
export const widenQueuedJobFrom = async (
  ex: Executor,
  companyId: string,
  id: string,
  from: string,
  now: Date,
): Promise<void> => {
  await ex
    .update(recomputeJobs)
    .set(
      touch(
        {
          scope: sql`jsonb_set(${recomputeJobs.scope}, '{from}', to_jsonb(least(${recomputeJobs.scope} ->> 'from', ${from}::text)))`,
        },
        now,
      ),
    )
    .where(
      and(
        eq(recomputeJobs.companyId, companyId),
        eq(recomputeJobs.id, id),
        eq(recomputeJobs.status, 'queued'),
      ),
    )
}

/** True only for the worker that holds the lock; a stale worker's write is refused here. */
export const markJobDone = async (
  ex: Executor,
  companyId: string,
  id: string,
  opts: { workerId: string; now: Date },
): Promise<boolean> => {
  const rows = await ex
    .update(recomputeJobs)
    .set(touch({ status: 'done' as const, finishedAt: opts.now, error: null }, opts.now))
    .where(
      and(
        eq(recomputeJobs.companyId, companyId),
        eq(recomputeJobs.id, id),
        eq(recomputeJobs.status, 'running'),
        eq(recomputeJobs.lockedBy, opts.workerId),
      ),
    )
    .returning({ id: recomputeJobs.id })
  return rows.length > 0
}

/** Back to the queue with a delay: a transient failure the worker may retry. */
export const markJobQueuedForRetry = async (
  ex: Executor,
  companyId: string,
  id: string,
  opts: { error: string; runAfter: Date; now: Date },
): Promise<void> => {
  await ex
    .update(recomputeJobs)
    .set(
      touch(
        {
          status: 'queued' as const,
          error: opts.error,
          runAfter: opts.runAfter,
          lockedAt: null,
          lockedBy: null,
        },
        opts.now,
      ),
    )
    .where(
      and(
        eq(recomputeJobs.companyId, companyId),
        eq(recomputeJobs.id, id),
        eq(recomputeJobs.status, 'running'),
      ),
    )
}

/** Out of attempts: the job shows on the attention report. */
export const markJobFailed = async (
  ex: Executor,
  companyId: string,
  id: string,
  opts: { error: string; now: Date },
): Promise<void> => {
  await ex
    .update(recomputeJobs)
    .set(
      touch(
        {
          status: 'failed' as const,
          error: opts.error,
          finishedAt: opts.now,
          lockedAt: null,
          lockedBy: null,
        },
        opts.now,
      ),
    )
    .where(
      and(
        eq(recomputeJobs.companyId, companyId),
        eq(recomputeJobs.id, id),
        eq(recomputeJobs.status, 'running'),
      ),
    )
}

/** A reclaimed job whose scope key is queued again: folded into that job instead of running twice. */
export const markJobMerged = async (
  ex: Executor,
  companyId: string,
  id: string,
  opts: { error: string | null; now: Date },
): Promise<void> => {
  await ex
    .update(recomputeJobs)
    .set(
      touch(
        {
          status: 'merged' as const,
          error: opts.error,
          finishedAt: opts.now,
          lockedAt: null,
          lockedBy: null,
        },
        opts.now,
      ),
    )
    .where(
      and(
        eq(recomputeJobs.companyId, companyId),
        eq(recomputeJobs.id, id),
        eq(recomputeJobs.status, 'running'),
      ),
    )
}

/** Batch jobs split from a rule/cat job; nothing is written for an empty batch list. */
export const insertRecomputeJobs = async (
  ex: Executor,
  companyId: string,
  rows: Omit<NewRecomputeJob, 'companyId'>[],
): Promise<RecomputeJob[]> => {
  if (rows.length === 0) return []

  return ex
    .insert(recomputeJobs)
    .values(rows.map((row) => ({ ...row, companyId })))
    .returning()
}

export const listJobsForCompany = async (
  ex: Executor,
  companyId: string,
): Promise<RecomputeJob[]> =>
  ex
    .select()
    .from(recomputeJobs)
    .where(eq(recomputeJobs.companyId, companyId))
    .orderBy(asc(recomputeJobs.createdAt), asc(recomputeJobs.id))

export const listBatchesOfJob = async (
  ex: Executor,
  companyId: string,
  parentId: string,
): Promise<RecomputeJob[]> =>
  ex
    .select()
    .from(recomputeJobs)
    .where(and(eq(recomputeJobs.companyId, companyId), eq(recomputeJobs.batchOf, parentId)))
    .orderBy(asc(recomputeJobs.id))

export const countJobsForCompany = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex
    .select({ value: count() })
    .from(recomputeJobs)
    .where(eq(recomputeJobs.companyId, companyId))
  return rows[0]?.value ?? 0
}

/** The Step 6 worker's queries, grouped so a service can take them as one dependency. */
export const recomputeJobWorkerQueries = {
  claimNextJob,
  listStaleRunningJobs,
  getQueuedJobByScopeKey,
  widenQueuedJobFrom,
  markJobDone,
  markJobQueuedForRetry,
  markJobFailed,
  markJobMerged,
  insertRecomputeJobs,
  listJobsForCompany,
  listBatchesOfJob,
  countJobsForCompany,
}

/** Jobs the company still has to finish: queued or running. The nightly wait polls this. */
export const countOpenJobsForCompany = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex
    .select({ value: count() })
    .from(recomputeJobs)
    .where(
      and(
        eq(recomputeJobs.companyId, companyId),
        or(eq(recomputeJobs.status, 'queued'), eq(recomputeJobs.status, 'running')),
      ),
    )
  return rows[0]?.value ?? 0
}
