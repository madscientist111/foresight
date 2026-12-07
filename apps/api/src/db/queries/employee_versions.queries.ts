import { and, asc, between, eq, gt, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm'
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

// ---------------------------------------------------------------------------------------------
// Recompute lookups (Step 6): who has a boundary in a date span.
// ---------------------------------------------------------------------------------------------

/** A current version that overlaps `[from, to]`; both ends are inclusive in the filter. */
const overlappingCurrentVersions = (companyId: string, range: { from: string; to: string }) =>
  and(
    eq(employeeVersions.companyId, companyId),
    isNull(employeeVersions.supersededAt),
    lte(employeeVersions.validFrom, range.to),
    or(isNull(employeeVersions.validTo), gt(employeeVersions.validTo, range.from)),
  )

export const listEmployeeIdsWithVersionBetween = async (
  ex: Executor,
  companyId: string,
  range: { from: string; to: string },
): Promise<string[]> => {
  const rows = await ex
    .selectDistinct({ employeeId: employeeVersions.employeeId })
    .from(employeeVersions)
    .where(overlappingCurrentVersions(companyId, range))
    .orderBy(asc(employeeVersions.employeeId))
  return rows.map((row) => row.employeeId)
}

/**
 * The same lookup narrowed by a Drizzle condition over employee_versions columns: the rule/cat
 * job's "everyone the version matches" is this, with the rule's conditions turned into SQL.
 */
export const listEmployeeIdsMatchingVersionFilter = async (
  ex: Executor,
  companyId: string,
  range: { from: string; to: string },
  filter: SQL,
): Promise<string[]> => {
  const rows = await ex
    .selectDistinct({ employeeId: employeeVersions.employeeId })
    .from(employeeVersions)
    .where(and(overlappingCurrentVersions(companyId, range), filter))
    .orderBy(asc(employeeVersions.employeeId))
  return rows.map((row) => row.employeeId)
}

/** The earliest `valid_from` among current versions, or null when the company has none. */
export const earliestCurrentVersionStart = async (
  ex: Executor,
  companyId: string,
): Promise<string | null> => {
  const rows = await ex
    .select({ earliest: sql<string | null>`min(${employeeVersions.validFrom})` })
    .from(employeeVersions)
    .where(and(eq(employeeVersions.companyId, companyId), isNull(employeeVersions.supersededAt)))
  return rows[0]?.earliest ?? null
}

/** The Step 6 Recompute employee lookups, grouped so a service can take them as one dependency. */
export const recomputeEmployeeVersionQueries = {
  listEmployeeIdsWithVersionBetween,
  listEmployeeIdsMatchingVersionFilter,
  earliestCurrentVersionStart,
}

// ---------------------------------------------------------------------------------------------
// Nightly lookups (Step 8): the version boundaries and hire dates a nightly span has to resolve.
// ---------------------------------------------------------------------------------------------

/**
 * Current versions that start or end inside `span` (both ends inclusive), as the employee whose
 * record moved and the manager whose report it was. The runs of a version are not merged here: the
 * caller only needs the people.
 */
export const listVersionBoundariesBetween = async (
  ex: Executor,
  companyId: string,
  span: { from: string; to: string },
): Promise<{ employeeId: string; managerId: string | null }[]> =>
  ex
    .select({ employeeId: employeeVersions.employeeId, managerId: employeeVersions.managerId })
    .from(employeeVersions)
    .where(
      and(
        eq(employeeVersions.companyId, companyId),
        isNull(employeeVersions.supersededAt),
        or(
          between(employeeVersions.validFrom, span.from, span.to),
          between(employeeVersions.validTo, span.from, span.to),
        ),
      ),
    )
    .orderBy(asc(employeeVersions.employeeId), asc(employeeVersions.id))

/**
 * The `(employee, hire_date)` pairs whose current version was recorded with a hire date in `range`,
 * so a tenure anniversary can be found from the employee_versions index instead of a full scan.
 */
export const listCurrentHireDatesBetween = async (
  ex: Executor,
  companyId: string,
  range: { from: string; to: string },
): Promise<{ employeeId: string; hireDate: string }[]> =>
  ex
    .selectDistinct({
      employeeId: employeeVersions.employeeId,
      hireDate: employeeVersions.hireDate,
    })
    .from(employeeVersions)
    .where(
      and(
        eq(employeeVersions.companyId, companyId),
        isNull(employeeVersions.supersededAt),
        between(employeeVersions.hireDate, range.from, range.to),
      ),
    )
    .orderBy(asc(employeeVersions.employeeId), asc(employeeVersions.hireDate))
