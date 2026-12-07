import type { insertEvent } from '../db/queries/events.queries.js'
import type { enqueueJob } from '../db/queries/recompute_jobs.queries.js'
import type { Executor } from '../db/types.js'
import { uuidv7 } from '../lib/uuid.js'
import { mergeJobs, scopeOf, type JobRequest } from './jobs.js'

export type RecordChangeInput = {
  /** The signed-in user the event is attributed to. */
  actor: { id: string }
  /** e.g. 'employee', 'department', 'group_membership' */
  entityType: string
  entityId: string
  /** e.g. 'employee.created', 'department.archived' */
  action: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  /** May be empty for reference data writes; merged per scope key before queueing. */
  jobs: readonly JobRequest[]
  now: Date
}

export type RecordChangeDeps = {
  insertEvent: typeof insertEvent
  enqueueJob: typeof enqueueJob
}

/** JSON only: turns any Date a caller left in a snapshot into an ISO string. */
const plainJson = (value: Record<string, unknown> | null): Record<string, unknown> | null =>
  value === null ? null : JSON.parse(JSON.stringify(value))

/**
 * Writes the audit row for one input change and queues the recompute it needs, in the caller's
 * transaction: the input rows, the event and the job(s) commit together or not at all.
 */
export const createRecordChange =
  (deps: RecordChangeDeps) =>
  async (
    ex: Executor,
    companyId: string,
    input: RecordChangeInput,
  ): Promise<{ eventId: string; jobIds: string[] }> => {
    const event = await deps.insertEvent(ex, companyId, {
      id: uuidv7(),
      actorType: 'user',
      actorId: input.actor.id,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      before: plainJson(input.before),
      after: plainJson(input.after),
      createdAt: input.now,
      updatedAt: input.now,
    })

    const jobIds: string[] = []
    for (const job of mergeJobs(input.jobs)) {
      const { scope, scopeKey } = scopeOf(job)
      const queued = await deps.enqueueJob(ex, companyId, {
        scope,
        scopeKey,
        causeEventId: event.id,
        now: input.now,
      })
      jobIds.push(queued.id)
    }

    return { eventId: event.id, jobIds }
  }

export type RecordChange = ReturnType<typeof createRecordChange>
