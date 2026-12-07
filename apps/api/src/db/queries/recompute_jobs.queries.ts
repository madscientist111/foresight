import { and, asc, eq } from 'drizzle-orm'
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

export const recomputeJobQueries = {
  insertRecomputeJob,
  getRecomputeJobById,
  listQueuedJobs,
}
