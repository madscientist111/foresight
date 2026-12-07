import { and, asc, count, eq, isNull } from 'drizzle-orm'
import { workLocations, type NewWorkLocation, type WorkLocation } from '../schema/index.js'
import type { Executor } from '../types.js'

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

export const workLocationQueries = {
  insertWorkLocation,
  getWorkLocationById,
  listLiveWorkLocations,
  countWorkLocations,
}
