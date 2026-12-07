import { and, asc, eq } from 'drizzle-orm'
import { events, type Event, type NewEvent } from '../schema/index.js'
import type { Executor } from '../types.js'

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
