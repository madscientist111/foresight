import { notFound, unprocessable } from '../api/errors.js'
import type { Db } from '../db/client.js'
import { listCategoryDefaultBoundariesBetween } from '../db/queries/category_defaults.queries.js'
import {
  listCurrentHireDatesBetween,
  listVersionBoundariesBetween,
} from '../db/queries/employee_versions.queries.js'
import { insertEvent } from '../db/queries/events.queries.js'
import { listEmployeeIdsWithMembershipBoundaryBetween } from '../db/queries/group_memberships.queries.js'
import {
  getLastNightlyRunDate,
  insertNightlyRuns,
  lockNightlyForCompany,
} from '../db/queries/nightly_runs.queries.js'
import { getOrganizationById } from '../db/queries/organization.queries.js'
import { listEmployeeIdsWithOverrideBoundaryBetween } from '../db/queries/overrides.queries.js'
import {
  countOpenJobsForCompany,
  enqueueJob,
  insertRecomputeJobs,
} from '../db/queries/recompute_jobs.queries.js'
import { listTenureConditionValuesLiveBetween } from '../db/queries/rule_conditions.queries.js'
import { listRuleVersionBoundariesBetween } from '../db/queries/rule_versions.queries.js'
import { inTransaction } from '../db/tx.js'
import type { Executor } from '../db/types.js'
import { calendarDateIn, type Clock } from '../lib/clock.js'
import { addDays, type IsoDate } from '../lib/dates.js'
import type { Logger } from '../lib/logger.js'
import { uuidv7 } from '../lib/uuid.js'
import { chunk, type Recompute } from '../recompute/worker.js'
import {
  earliestBoundaryByKey,
  hireDateWindow,
  hiresReachingTenure,
  runDatesAfter,
  tenureThresholdsOf,
  type DateSpan,
} from './boundaries.js'

// LLD Confirmed details 6: 500 employees per batch job.
const DEFAULT_BATCH_SIZE = 500
// The endpoint waits for the queue it just filled at most this long, then returns as it is.
const DEFAULT_WAIT_TIMEOUT_MS = 60_000
const DEFAULT_WAIT_POLL_MS = 50

// Code-unit order (never localeCompare) keeps the batch order reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const sortedDistinct = (values: readonly string[]): string[] =>
  [...new Set(values)].toSorted(compareStrings)

export type NightlyDeps = {
  db: Db
  clock: Clock
  logger: Logger
  // Used by runAndWait only: a caller that does not drain (or a read-only process) can omit it.
  recompute?: Pick<Recompute, 'drain'>
  batchSize?: number
  waitTimeoutMs?: number
  waitPollMs?: number
}

export type NightlyResult = { runDates: string[]; jobIds: string[]; today: string }

/** A rule or category that moved in the span, with the scope key its job merges on. */
type BoundaryJob = { id: string; from: IsoDate; scopeKey: string }

/**
 * Keyed boundaries in key order, each with the scope key `enqueueJob` merges on: `rule:<id>` or
 * `cat:<id>`, so a second nightly run for the same rule never queues a second job.
 */
const boundaryJobsOf = <K extends string>(
  earliest: Map<K, IsoDate>,
  prefix: 'rule' | 'cat',
): BoundaryJob[] =>
  [...earliest.entries()]
    .toSorted(([a], [b]) => compareStrings(a, b))
    .map(([id, from]) => ({ id, from, scopeKey: `${prefix}:${id}` }))

/**
 * Everyone the span can move: people whose version or override starts or ends in it, people whose
 * membership does, the managers whose reports changed, and the people whose tenure anniversary
 * falls in it. Distinct and in code-unit order, so batches are the same on every machine.
 */
const discoverEmployeeIds = async (
  tx: Executor,
  companyId: string,
  span: DateSpan,
): Promise<string[]> => {
  const versions = await listVersionBoundariesBetween(tx, companyId, span)
  const memberships = await listEmployeeIdsWithMembershipBoundaryBetween(tx, companyId, span)
  const overrides = await listEmployeeIdsWithOverrideBoundaryBetween(tx, companyId, span)
  const thresholds = tenureThresholdsOf(
    await listTenureConditionValuesLiveBetween(tx, companyId, span),
  )

  // The query is a coarse hire-date index range; the exact anniversary is checked here.
  const tenure: string[] = []
  for (const months of thresholds) {
    const window = hireDateWindow(span, months)
    if (window === null) continue

    const hires = await listCurrentHireDatesBetween(tx, companyId, window)
    tenure.push(...hiresReachingTenure(hires, months, span))
  }

  return sortedDistinct([
    ...versions.map((version) => version.employeeId),
    ...versions.flatMap((version) => (version.managerId === null ? [] : [version.managerId])),
    ...memberships,
    ...overrides,
    ...tenure,
  ])
}

/**
 * Runs the nightly catch-up for one company: every day since its last run gets the work that the
 * inputs moving on that day imply. Nothing here writes an assignment; it only fills the queue.
 */
export const createNightly = (deps: NightlyDeps) => {
  const { db, clock, logger } = deps
  const recompute = deps.recompute
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE
  const waitTimeoutMs = deps.waitTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS
  const waitPollMs = deps.waitPollMs ?? DEFAULT_WAIT_POLL_MS

  // The company row holds the timezone every business date is read in; an unknown company is a 404
  // before the run can write anything.
  const companyTimezone = async (companyId: string): Promise<string> => {
    const organization = await getOrganizationById(db, companyId)
    if (organization === undefined) throw notFound('not_found', `company ${companyId} not found`)
    return organization.timezone
  }

  /** The company's business date: the pinned demo date, or the timezone's day of the real instant. */
  const companyToday = async (companyId: string): Promise<IsoDate> => {
    const timezone = await companyTimezone(companyId)
    return clock.setToday !== undefined ? clock.today() : calendarDateIn(clock.now(), timezone)
  }

  /**
   * Refuses a date after the company's local today on the real clock. The pinned demo clock never
   * refuses: its dates are the time travel, and the run itself moves the clock forward instead.
   */
  const assertNotFuture = async (companyId: string, date: IsoDate): Promise<void> => {
    const today = await companyToday(companyId)
    if (clock.setToday !== undefined || date <= today) return

    throw unprocessable(
      'date_in_future',
      `${date} is after today (${today}) in the company timezone`,
    )
  }

  const runInTransaction = async (
    companyId: string,
    targetDate: IsoDate,
  ): Promise<{ runDates: string[]; jobIds: string[] }> =>
    inTransaction(db, async (tx) => {
      // Two nightly runs for one company at once must not both discover the same boundaries.
      await lockNightlyForCompany(tx, companyId)

      const last = (await getLastNightlyRunDate(tx, companyId)) ?? addDays(targetDate, -1)
      const runDates = runDatesAfter(last, targetDate)
      // A target the company already ran for writes nothing at all: no clock move, no rows, no jobs.
      if (runDates.length === 0) return { runDates: [], jobIds: [] }

      const span: DateSpan = { from: addDays(last, 1), to: targetDate }
      const employeeIds = await discoverEmployeeIds(tx, companyId, span)

      const ruleJobs = boundaryJobsOf(
        earliestBoundaryByKey(
          (await listRuleVersionBoundariesBetween(tx, companyId, span)).map((row) => ({
            key: row.ruleId,
            validFrom: row.validFrom,
            validTo: row.validTo,
          })),
          span,
        ),
        'rule',
      )
      const categoryJobs = boundaryJobsOf(
        earliestBoundaryByKey(
          (await listCategoryDefaultBoundariesBetween(tx, companyId, span)).map((row) => ({
            key: row.categoryId,
            validFrom: row.validFrom,
            validTo: row.validTo,
          })),
          span,
        ),
        'cat',
      )

      const now = clock.now()
      const eventId = uuidv7()
      await insertEvent(tx, companyId, {
        id: eventId,
        actorType: 'system',
        actorId: null,
        entityType: 'nightly_run',
        entityId: uuidv7(),
        action: 'run',
        before: null,
        after: { runDates },
        createdAt: now,
        updatedAt: now,
      })

      // A rule or cat job only finds its people and splits into batches; the batches below carry
      // the people the span already names.
      const boundaryJobIds: string[] = []
      for (const job of ruleJobs) {
        const queued = await enqueueJob(tx, companyId, {
          scope: { type: 'rule', ruleId: job.id, from: job.from },
          scopeKey: job.scopeKey,
          causeEventId: eventId,
          now,
        })
        boundaryJobIds.push(queued.id)
      }
      for (const job of categoryJobs) {
        const queued = await enqueueJob(tx, companyId, {
          scope: { type: 'cat', categoryId: job.id, from: job.from },
          scopeKey: job.scopeKey,
          causeEventId: eventId,
          now,
        })
        boundaryJobIds.push(queued.id)
      }

      const batches = chunk(employeeIds, batchSize).map((ids) => ({
        id: uuidv7(),
        scope: { type: 'employees' as const, ids, from: span.from },
        scopeKey: null,
        batchOf: null,
        causeEventId: eventId,
        status: 'queued' as const,
        attempts: 0,
        runAfter: now,
      }))
      const batchJobs = await insertRecomputeJobs(tx, companyId, batches)

      // One row per covered day, all done: the run is the queueing, the queue is the work.
      await insertNightlyRuns(
        tx,
        companyId,
        runDates.map((runDate) => ({
          runDate,
          status: 'done',
          startedAt: now,
          finishedAt: now,
          createdAt: now,
          updatedAt: now,
        })),
      )

      return { runDates, jobIds: [...boundaryJobIds, ...batchJobs.map((job) => job.id)] }
    })

  const runNightly = async (companyId: string, targetDate: IsoDate): Promise<NightlyResult> => {
    await assertNotFuture(companyId, targetDate)

    const outcome = await runInTransaction(companyId, targetDate)
    if (outcome.runDates.length > 0) {
      // Step 2: the demo clock follows the date the run is for, so the rest of the app reads the
      // same "today" the run just caught up with. Real time only ever moves forward in the UI.
      // Only a committed run moves it: a run that rolled back has caught up with nothing.
      if (clock.setToday !== undefined && targetDate > clock.today()) clock.setToday(targetDate)

      logger.info('nightly run', {
        companyId,
        runDates: outcome.runDates,
        jobs: outcome.jobIds.length,
      })
    }

    return { ...outcome, today: await companyToday(companyId) }
  }

  /** Runs for the company and, when asked, waits until its queue is empty or the wait times out. */
  const runAndWait = async (
    companyId: string,
    targetDate: IsoDate,
    opts: { wait: boolean },
  ): Promise<NightlyResult> => {
    const result = await runNightly(companyId, targetDate)
    if (!opts.wait || recompute === undefined || result.jobIds.length === 0) return result

    const deadline = Date.now() + waitTimeoutMs
    while (true) {
      await recompute.drain()
      if ((await countOpenJobsForCompany(db, companyId)) === 0) return result

      if (Date.now() >= deadline) {
        logger.warn('nightly wait timed out', {
          companyId,
          runDates: result.runDates,
          jobs: result.jobIds.length,
        })
        return result
      }

      await new Promise<void>((resolve) => {
        setTimeout(resolve, waitPollMs)
      })
    }
  }

  return { companyToday, assertNotFuture, runNightly, runAndWait }
}

export type Nightly = ReturnType<typeof createNightly>
