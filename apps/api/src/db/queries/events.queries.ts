import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm'
import { events, type Event, type NewEvent } from '../schema/index.js'
import type { Executor } from '../types.js'
import { keysetAfter, likePattern } from './helpers.js'

export const insertEvent = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewEvent, 'companyId'>,
): Promise<Event> => {
  const rows = await ex
    .insert(events)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getEventById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Event | undefined> => {
  const rows = await ex
    .select()
    .from(events)
    .where(and(eq(events.companyId, companyId), eq(events.id, id)))
    .limit(1)
  return rows[0]
}

export const listEventsForEntity = async (
  ex: Executor,
  companyId: string,
  entityType: string,
  entityId: string,
): Promise<Event[]> =>
  ex
    .select()
    .from(events)
    .where(
      and(
        eq(events.companyId, companyId),
        eq(events.entityType, entityType),
        eq(events.entityId, entityId),
      ),
    )
    .orderBy(asc(events.createdAt), asc(events.id))

export const eventQueries = { insertEvent, getEventById, listEventsForEntity }

// ---------------------------------------------------------------------------------------------
// Read and audit queries (Step 7): the event log page. They only read.
// ---------------------------------------------------------------------------------------------

/** One page request: the keyword, the named filters, the sort, the keyset position, the size. */
export type EventListOptions = {
  query?: string
  entityType?: string
  entityId?: string
  actorId?: string
  sortOrder: 'asc' | 'desc'
  cursor?: { value: string | number | null; id: string }
  limit: number
}

/**
 * One page of the event log, newest first unless asked otherwise. Postgres keeps microseconds but
 * the cursor is a JS Date (milliseconds), so both the order and the keyset comparison use the
 * truncated timestamp: the boundary then never skips a row or repeats one.
 */
export const listEventsPage = async (
  ex: Executor,
  companyId: string,
  opts: EventListOptions,
): Promise<Event[]> => {
  const sortValue = sql<string>`date_trunc('milliseconds', ${events.createdAt})`
  const direction = opts.sortOrder === 'asc' ? asc : desc

  return (
    ex
      .select()
      .from(events)
      .where(
        and(
          eq(events.companyId, companyId),
          opts.query === undefined
            ? undefined
            : or(
                ilike(events.action, likePattern(opts.query)),
                ilike(events.entityType, likePattern(opts.query)),
              ),
          opts.entityType === undefined ? undefined : eq(events.entityType, opts.entityType),
          opts.entityId === undefined ? undefined : eq(events.entityId, opts.entityId),
          opts.actorId === undefined ? undefined : eq(events.actorId, opts.actorId),
          keysetAfter(sortValue, events.id, opts.sortOrder, opts.cursor),
        ),
      )
      .orderBy(direction(sortValue), direction(events.id))
      // One row beyond the page proves there is a next one; the service cuts it off.
      .limit(opts.limit + 1)
  )
}

/** The Step 7 read queries, grouped so a service can take them as one dependency. */
export const readEventQueries = { listEventsPage }
