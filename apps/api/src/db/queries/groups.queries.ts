import { and, asc, count, eq, isNull } from 'drizzle-orm'
import { groups, type Group, type NewGroup } from '../schema/index.js'
import type { Executor } from '../types.js'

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

export const groupQueries = { insertGroup, getGroupById, listLiveGroups, countGroups }
