import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { employeeVersions, type EmployeeVersion, type NewEmployeeVersion } from '../schema/index.js'
import type { Executor } from '../types.js'
import { touch } from './helpers.js'

export const insertEmployeeVersion = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewEmployeeVersion, 'companyId'>,
): Promise<EmployeeVersion> => {
  const rows = await ex
    .insert(employeeVersions)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getEmployeeVersionById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<EmployeeVersion | undefined> => {
  const rows = await ex
    .select()
    .from(employeeVersions)
    .where(and(eq(employeeVersions.companyId, companyId), eq(employeeVersions.id, id)))
    .limit(1)
  return rows[0]
}

export const listCurrentVersionsForEmployee = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
): Promise<EmployeeVersion[]> =>
  ex
    .select()
    .from(employeeVersions)
    .where(
      and(
        eq(employeeVersions.companyId, companyId),
        eq(employeeVersions.employeeId, employeeId),
        isNull(employeeVersions.supersededAt),
      ),
    )
    .orderBy(asc(employeeVersions.validFrom), asc(employeeVersions.id))

export const supersedeEmployeeVersions = async (
  ex: Executor,
  companyId: string,
  ids: string[],
  now: Date,
): Promise<number> => {
  if (ids.length === 0) return 0
  const rows = await ex
    .update(employeeVersions)
    .set(touch({ supersededAt: now }, now))
    .where(
      and(
        eq(employeeVersions.companyId, companyId),
        inArray(employeeVersions.id, ids),
        isNull(employeeVersions.supersededAt),
      ),
    )
    .returning({ id: employeeVersions.id })
  return rows.length
}

export const employeeVersionQueries = {
  insertEmployeeVersion,
  getEmployeeVersionById,
  listCurrentVersionsForEmployee,
  supersedeEmployeeVersions,
}
