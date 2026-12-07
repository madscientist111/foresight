/**
 * The audit surface: the event log, the recompute jobs and one job with its batch counts. Nothing
 * here writes, and every row is scoped to the caller's company.
 */
import type {
  Event,
  EventListQuery,
  EventPage,
  Job,
  JobListQuery,
  JobPage,
} from '@foresight/contracts'
import { decodeCursor, toPage } from '../api/list.js'
import type { Db } from '../db/client.js'
import { listEventsPage } from '../db/queries/events.queries.js'
import type { Event as EventRow } from '../db/schema/index.js'
import {
  getJobWithBatches,
  listTopLevelJobsPage,
  type JobWithBatches,
} from '../db/queries/recompute_jobs.queries.js'

export type AuditQueries = {
  event: { listEventsPage: typeof listEventsPage }
  job: {
    listTopLevelJobsPage: typeof listTopLevelJobsPage
    getJobWithBatches: typeof getJobWithBatches
  }
}

export type AuditDeps = { db: Db; queries: AuditQueries }

const toEvent = (row: EventRow): Event => ({
  id: row.id,
  actorType: row.actorType,
  actorId: row.actorId,
  entityType: row.entityType,
  entityId: row.entityId,
  action: row.action,
  before: row.before,
  after: row.after,
  createdAt: row.createdAt.toISOString(),
})

/** One job as the API shows it: the status a consumer should read, its counts and ISO times. */
export const toJob = (row: JobWithBatches): Job => ({
  id: row.job.id,
  status: row.reportedStatus,
  scope: row.job.scope,
  attempts: row.job.attempts,
  error: row.job.error,
  createdAt: row.job.createdAt.toISOString(),
  finishedAt: row.job.finishedAt === null ? null : row.job.finishedAt.toISOString(),
  batches: row.batches,
})

export const createAuditService = (deps: AuditDeps) => {
  const { db, queries } = deps

  const eventsPage = async (companyId: string, query: EventListQuery): Promise<EventPage> => {
    const rows = await queries.event.listEventsPage(db, companyId, {
      query: query.query,
      entityType: query.entityType,
      entityId: query.entityId,
      actorId: query.actorId,
      sortOrder: query.sortOrder,
      cursor: query.cursor === undefined ? undefined : decodeCursor(query.cursor, 'timestamp'),
      limit: query.limit,
    })
    const page = toPage(rows, query.limit, (row) => [row.createdAt.toISOString(), row.id])

    return { items: page.items.map(toEvent), nextCursor: page.nextCursor }
  }

  // Top-level jobs only, newest first: the cursor is the last id the caller saw.
  const jobsPage = async (companyId: string, query: JobListQuery): Promise<JobPage> => {
    const rows = await queries.job.listTopLevelJobsPage(db, companyId, {
      status: query.status,
      afterId: query.cursor === undefined ? undefined : decodeCursor(query.cursor).id,
      limit: query.limit,
    })
    const page = toPage(rows, query.limit, (row) => [null, row.job.id])

    return { items: page.items.map(toJob), nextCursor: page.nextCursor }
  }

  const getJob = async (companyId: string, id: string): Promise<Job | undefined> => {
    const row = await queries.job.getJobWithBatches(db, companyId, id)

    return row === undefined ? undefined : toJob(row)
  }

  return { eventsPage, jobsPage, getJob }
}

export type AuditService = ReturnType<typeof createAuditService>
