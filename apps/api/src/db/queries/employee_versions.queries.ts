import { and, asc, eq, gt, inArray, isNull, lte, ne, or } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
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

export type EmployeeVersionsOptions = {
  knownAt?: Date
  includeSuperseded?: boolean
}

// `knownAt` asks for the rows the system believed at that instant: recorded by then and not yet
// replaced. Without it, the current rows are the answer unless replaced ones were asked for.
const believedAt = (opts: EmployeeVersionsOptions): SQL | undefined => {
  const knownAt = opts.knownAt

  if (knownAt !== undefined) {
    return and(
      lte(employeeVersions.recordedAt, knownAt),
      or(isNull(employeeVersions.supersededAt), gt(employeeVersions.supersededAt, knownAt)),
    )
  }

  return opts.includeSuperseded === true ? undefined : isNull(employeeVersions.supersededAt)
}

/** Every version of one employee, oldest first, with the rows recorded at the same time in id order. */
export const listVersionsForEmployee = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
  opts: EmployeeVersionsOptions = {},
): Promise<EmployeeVersion[]> =>
  ex
    .select()
    .from(employeeVersions)
    .where(
      and(
        eq(employeeVersions.companyId, companyId),
        eq(employeeVersions.employeeId, employeeId),
        believedAt(opts),
      ),
    )
    .orderBy(
      asc(employeeVersions.validFrom),
      asc(employeeVersions.recordedAt),
      asc(employeeVersions.id),
    )

export type ReportRange = {
  managerId: string
  employeeId: string
  validFrom: string
  validTo: string | null
}

/** Current versions of several employees, so a batch never needs one query per employee. */
export const listCurrentVersionsForEmployees = async (
  ex: Executor,
  companyId: string,
  employeeIds: string[],
): Promise<EmployeeVersion[]> => {
  if (employeeIds.length === 0) return []

  return ex
    .select()
    .from(employeeVersions)
    .where(
      and(
        eq(employeeVersions.companyId, companyId),
        inArray(employeeVersions.employeeId, employeeIds),
        isNull(employeeVersions.supersededAt),
      ),
    )
    .orderBy(
      asc(employeeVersions.employeeId),
      asc(employeeVersions.validFrom),
      asc(employeeVersions.id),
    )
}

/**
 * The ranges over which each manager has a report: current versions that name the manager, minus the
 * row a manager would get from their own version, which says nothing about managing anyone.
 */
export const listCurrentReportRangesForManagers = async (
  ex: Executor,
  companyId: string,
  managerIds: string[],
): Promise<ReportRange[]> => {
  if (managerIds.length === 0) return []

  const rows = await ex
    .select({
      managerId: employeeVersions.managerId,
      employeeId: employeeVersions.employeeId,
      validFrom: employeeVersions.validFrom,
      validTo: employeeVersions.validTo,
    })
    .from(employeeVersions)
    .where(
      and(
        eq(employeeVersions.companyId, companyId),
        inArray(employeeVersions.managerId, managerIds),
        ne(employeeVersions.employeeId, employeeVersions.managerId),
        isNull(employeeVersions.supersededAt),
      ),
    )
    .orderBy(
      asc(employeeVersions.managerId),
      asc(employeeVersions.validFrom),
      asc(employeeVersions.id),
    )

  // manager_id is nullable on the table; the filter keeps only the rows that have one.
  return rows.flatMap((row) =>
    row.managerId === null ? [] : [{ ...row, managerId: row.managerId }],
  )
}

export const employeeVersionQueries = {
  insertEmployeeVersion,
  getEmployeeVersionById,
  listCurrentVersionsForEmployee,
  listCurrentVersionsForEmployees,
  listVersionsForEmployee,
  supersedeEmployeeVersions,
}
