import { and, asc, eq, sql } from 'drizzle-orm'
import { uuidv7 } from '../../lib/uuid.js'
import { recomputeJobs, type NewRecomputeJob, type RecomputeJob } from '../schema/index.js'
import type { Executor } from '../types.js'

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
