import { isAppError, type AppError } from '../../src/api/errors.js'
import type { Db } from '../../src/db/client.js'
import { insertNightlyRuns } from '../../src/db/queries/nightly_runs.queries.js'
import { getRecomputeJobById } from '../../src/db/queries/recompute_jobs.queries.js'
import type { Clock } from '../../src/lib/clock.js'
import type { IsoDate } from '../../src/lib/dates.js'
import { createSilentLogger } from '../../src/lib/logger.js'
import { createNightly } from '../../src/nightly/index.js'
import { parseJobScope, type JobScope } from '../../src/recompute/index.js'
import type { CompanyRef, Fixtures } from '../fixtures/index.js'
import { createTestRecompute, type Snapshot, type TestClock } from '../recompute/helpers.js'

/** What every nightly case takes: the worker that settles the queued jobs, the service under test. */
export type NightlyKit = {
  clock: TestClock
  recompute: ReturnType<typeof createTestRecompute>
  nightly: ReturnType<typeof createNightly>
}

export const createNightlyKit = (db: Db, clock: TestClock): NightlyKit => ({
  clock,
  recompute: createTestRecompute(db, clock),
  nightly: createNightly({ db, clock, logger: createSilentLogger() }),
})

/**
 * The state every case starts from: the inputs resolved and stored as of the pinned today, through
 * one ordinary employees job from the earliest date the case needs.
 */
export const drainInitial = async (
  kit: NightlyKit,
  fx: Fixtures,
  co: CompanyRef,
  ids: readonly string[],
  from: IsoDate,
): Promise<void> => {
  await fx.job(co, { type: 'employees', ids, from })
  await kit.recompute.drain()
}

/** A finished `nightly_runs` row, so a case can choose the last run date (or the gap before it). */
export const insertDoneNightlyRun = async (
  db: Db,
  companyId: string,
  runDate: IsoDate,
  clock: Clock,
): Promise<void> => {
  const now = clock.now()
  await insertNightlyRuns(db, companyId, [
    { runDate, status: 'done', startedAt: now, finishedAt: now, createdAt: now, updatedAt: now },
  ])
}

/** The parsed scope of a job the nightly run queued. */
export const scopeOfJob = async (db: Db, companyId: string, jobId: string): Promise<JobScope> => {
  const job = await getRecomputeJobById(db, companyId, jobId)
  if (job === undefined) throw new Error(`nightly test: job ${jobId} not found`)
  return parseJobScope(job.scope)
}

/** Every employee id the nightly jobs name, batch jobs only (a rule/cat job names no employees). */
export const employeeIdsOfJobs = async (
  db: Db,
  companyId: string,
  jobIds: readonly string[],
): Promise<string[]> => {
  const scopes = await Promise.all(jobIds.map((jobId) => scopeOfJob(db, companyId, jobId)))
  return scopes.flatMap((scope) => (scope.type === 'employees' ? scope.ids : []))
}

/** The `scope_key` of each nightly job; null for a multi-employee batch. */
export const scopeKeysOfJobs = async (
  db: Db,
  companyId: string,
  jobIds: readonly string[],
): Promise<(string | null)[]> => {
  const jobs = await Promise.all(jobIds.map((jobId) => getRecomputeJobById(db, companyId, jobId)))
  return jobs.map((job) => job?.scopeKey ?? null)
}

// [policyId, source, validFrom, validTo]: enough to see a row open, close or move.
export type CategoryRow = [string, string, string, string | null]

/** The stored rows of one employee in one category, in the snapshot's validFrom order. */
export const rowsOfCategory = (
  snap: Snapshot,
  employeeId: string,
  categoryId: string,
): CategoryRow[] =>
  snap.rows
    .filter((row) => row.employeeId === employeeId && row.categoryId === categoryId)
    .map((row) => [row.policyId, row.source, row.validFrom, row.validTo])

/** Awaits a promise that must reject with an AppError, and returns it typed for the assertions. */
export const catchAppError = async (promise: Promise<unknown>): Promise<AppError> => {
  try {
    await promise
  } catch (error) {
    if (isAppError(error)) return error
    throw error
  }
  throw new Error('nightly test: expected the promise to reject with an AppError')
}
