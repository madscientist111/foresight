import { and, asc, count, desc, eq, ilike, isNull } from 'drizzle-orm'
import { groups, type Group, type NewGroup } from '../schema/index.js'
import type { Executor } from '../types.js'
import { keysetAfter, likePattern, touch } from './helpers.js'

export const insertGroup = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewGroup, 'companyId'>,
): Promise<Group> => {
  const rows = await ex
    .insert(groups)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getGroupById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Group | undefined> => {
  const rows = await ex
    .select()
    .from(groups)
    .where(and(eq(groups.companyId, companyId), eq(groups.id, id)))
    .limit(1)
  return rows[0]
}

export const listLiveGroups = async (ex: Executor, companyId: string): Promise<Group[]> =>
  ex
    .select()
    .from(groups)
    .where(and(eq(groups.companyId, companyId), isNull(groups.archivedAt)))
    .orderBy(asc(groups.name), asc(groups.id))

export const countGroups = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex
    .select({ value: count() })
    .from(groups)
    .where(eq(groups.companyId, companyId))
  return rows[0]?.value ?? 0
}

/** One page request: the keyword, the archived filter, the keyset position and the page size. */
export type GroupListSpec = {
  query: string | undefined
  includeArchived: boolean
  sortOrder: 'asc' | 'desc'
  cursor: { value: string | number | null; id: string } | undefined
  limit: number
}

/** Rows after the cursor in (name, id) order; the caller asks for `limit + 1` to see if more exist. */
export const listGroupsPage = async (
  ex: Executor,
  companyId: string,
  spec: GroupListSpec,
): Promise<Group[]> =>
  ex
    .select()
    .from(groups)
    .where(
      and(
        eq(groups.companyId, companyId),
        spec.includeArchived ? undefined : isNull(groups.archivedAt),
        spec.query === undefined ? undefined : ilike(groups.name, likePattern(spec.query)),
        keysetAfter(groups.name, groups.id, spec.sortOrder, spec.cursor),
      ),
    )
    .orderBy(
      spec.sortOrder === 'asc' ? asc(groups.name) : desc(groups.name),
      spec.sortOrder === 'asc' ? asc(groups.id) : desc(groups.id),
    )
    .limit(spec.limit)

/**
 * Sets `archived_at` on a live row. An already archived row (or another company's) matches nothing,
 * so a repeated archive writes no second event and no second timestamp.
 */
export const archiveGroup = async (
  ex: Executor,
  companyId: string,
  id: string,
  now: Date,
): Promise<Group | undefined> => {
  const rows = await ex
    .update(groups)
    .set(touch({ archivedAt: now }, now))
    .where(and(eq(groups.companyId, companyId), eq(groups.id, id), isNull(groups.archivedAt)))
    .returning()
  return rows[0]
}

export const groupQueries = {
  insertGroup,
  getGroupById,
  listLiveGroups,
  countGroups,
  listGroupsPage,
  archiveGroup,
}
