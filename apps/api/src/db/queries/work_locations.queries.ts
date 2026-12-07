import { and, asc, count, desc, eq, ilike, isNull } from 'drizzle-orm'
import { workLocations, type NewWorkLocation, type WorkLocation } from '../schema/index.js'
import type { Executor } from '../types.js'
import { keysetAfter, likePattern, touch } from './helpers.js'

export const insertWorkLocation = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewWorkLocation, 'companyId'>,
): Promise<WorkLocation> => {
  const rows = await ex
    .insert(workLocations)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getWorkLocationById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<WorkLocation | undefined> => {
  const rows = await ex
    .select()
    .from(workLocations)
    .where(and(eq(workLocations.companyId, companyId), eq(workLocations.id, id)))
    .limit(1)
  return rows[0]
}

export const listLiveWorkLocations = async (
  ex: Executor,
  companyId: string,
): Promise<WorkLocation[]> =>
  ex
    .select()
    .from(workLocations)
    .where(and(eq(workLocations.companyId, companyId), isNull(workLocations.archivedAt)))
    .orderBy(asc(workLocations.name), asc(workLocations.id))

export const countWorkLocations = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex
    .select({ value: count() })
    .from(workLocations)
    .where(eq(workLocations.companyId, companyId))
  return rows[0]?.value ?? 0
}

/** One page request: the keyword, the archived and country filters, the keyset position, the size. */
export type WorkLocationListSpec = {
  query: string | undefined
  includeArchived: boolean
  country: string | undefined
  sortOrder: 'asc' | 'desc'
  cursor: { value: string | number | null; id: string } | undefined
  limit: number
}

/** Rows after the cursor in (name, id) order; the caller asks for `limit + 1` to see if more exist. */
export const listWorkLocationsPage = async (
  ex: Executor,
  companyId: string,
  spec: WorkLocationListSpec,
): Promise<WorkLocation[]> =>
  ex
    .select()
    .from(workLocations)
    .where(
      and(
        eq(workLocations.companyId, companyId),
        spec.includeArchived ? undefined : isNull(workLocations.archivedAt),
        spec.country === undefined ? undefined : eq(workLocations.country, spec.country),
        spec.query === undefined ? undefined : ilike(workLocations.name, likePattern(spec.query)),
        keysetAfter(workLocations.name, workLocations.id, spec.sortOrder, spec.cursor),
      ),
    )
    .orderBy(
      spec.sortOrder === 'asc' ? asc(workLocations.name) : desc(workLocations.name),
      spec.sortOrder === 'asc' ? asc(workLocations.id) : desc(workLocations.id),
    )
    .limit(spec.limit)

/**
 * Sets `archived_at` on a live row. An already archived row (or another company's) matches nothing,
 * so a repeated archive writes no second event and no second timestamp.
 */
export const archiveWorkLocation = async (
  ex: Executor,
  companyId: string,
  id: string,
  now: Date,
): Promise<WorkLocation | undefined> => {
  const rows = await ex
    .update(workLocations)
    .set(touch({ archivedAt: now }, now))
    .where(
      and(
        eq(workLocations.companyId, companyId),
        eq(workLocations.id, id),
        isNull(workLocations.archivedAt),
      ),
    )
    .returning()
  return rows[0]
}

export const workLocationQueries = {
  insertWorkLocation,
  getWorkLocationById,
  listLiveWorkLocations,
  countWorkLocations,
  listWorkLocationsPage,
  archiveWorkLocation,
}
