import { and, asc, count, desc, eq, gt, ilike, isNull, lte, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import {
  employees,
  employeeVersions,
  type Employee,
  type EmployeeVersion,
  type NewEmployee,
} from '../schema/index.js'
import type { Executor } from '../types.js'
import { keysetAfter, likePattern, touch } from './helpers.js'

export const insertEmployee = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewEmployee, 'companyId'>,
): Promise<Employee> => {
  const rows = await ex
    .insert(employees)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getEmployeeById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Employee | undefined> => {
  const rows = await ex
    .select()
    .from(employees)
    .where(and(eq(employees.companyId, companyId), eq(employees.id, id)))
    .limit(1)
  return rows[0]
}

export const getEmployeeByEmail = async (
  ex: Executor,
  companyId: string,
  email: string,
): Promise<Employee | undefined> => {
  const rows = await ex
    .select()
    .from(employees)
    .where(and(eq(employees.companyId, companyId), eq(employees.email, email)))
    .limit(1)
  return rows[0]
}

export const listEmployees = async (ex: Executor, companyId: string): Promise<Employee[]> =>
  ex
    .select()
    .from(employees)
    .where(eq(employees.companyId, companyId))
    .orderBy(asc(employees.fullName), asc(employees.id))

export const countEmployees = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex
    .select({ value: count() })
    .from(employees)
    .where(eq(employees.companyId, companyId))
  return rows[0]?.value ?? 0
}

export const getEmployeeByUserId = async (
  ex: Executor,
  companyId: string,
  userId: string,
): Promise<Employee | undefined> => {
  const rows = await ex
    .select()
    .from(employees)
    .where(and(eq(employees.companyId, companyId), eq(employees.userId, userId)))
    .limit(1)
  return rows[0]
}

/** Links a login to the employee record it belongs to; the employees table has one unique slot per user. */
export const setEmployeeUser = async (
  ex: Executor,
  companyId: string,
  employeeId: string,
  userId: string,
  now: Date,
): Promise<void> => {
  await ex
    .update(employees)
    .set(touch({ userId }, now))
    .where(and(eq(employees.companyId, companyId), eq(employees.id, employeeId)))
}

export const employeeUserQueries = { getEmployeeByUserId, setEmployeeUser }

/** The fields a list of employees can be ordered by; `id` is always the tie-breaker after them. */
export type EmployeeListSort = 'fullName' | 'email' | 'hireDate'

/** Where a keyset page resumes: the last row's sort value and its id. */
export type EmployeeListCursor = { value: string | number | null; id: string }

export type EmployeeListOptions = {
  asOf: string
  query?: string
  departmentId?: string
  country?: string
  employmentType?: EmployeeVersion['employmentType']
  managerId?: string
  sortBy: EmployeeListSort
  sortOrder: 'asc' | 'desc'
  cursor?: EmployeeListCursor
  limit: number
}

/** One row of the employee list: the person, the version in force on `asOf`, and its sort value. */
export type EmployeePageRow = {
  employee: Employee
  version: EmployeeVersion | null
  sortKey: string
}

// An employee with no current hire date sorts after every real one, so it never hides a row.
const HIRE_DATE_FALLBACK = '9999-12-31'

/** The version in force on a date: `valid_from <= date < valid_to`, current rows only. */
const versionInForceOn = (companyId: string, asOf: string): SQL | undefined =>
  and(
    eq(employeeVersions.companyId, companyId),
    eq(employeeVersions.employeeId, employees.id),
    isNull(employeeVersions.supersededAt),
    lte(employeeVersions.validFrom, asOf),
    or(isNull(employeeVersions.validTo), gt(employeeVersions.validTo, asOf)),
  )

/** The search over the fields a person is looked up by: name and email, case-insensitively. */
const matchesQuery = (query: string | undefined): SQL | undefined =>
  query === undefined
    ? undefined
    : or(ilike(employees.fullName, likePattern(query)), ilike(employees.email, likePattern(query)))

// Filters read the version in force on `asOf`, which the join has already narrowed to one row.
const matchesVersionFilters = (opts: EmployeeListOptions): (SQL | undefined)[] => [
  opts.departmentId === undefined
    ? undefined
    : eq(employeeVersions.departmentId, opts.departmentId),
  opts.country === undefined ? undefined : eq(employeeVersions.country, opts.country),
  opts.employmentType === undefined
    ? undefined
    : eq(employeeVersions.employmentType, opts.employmentType),
  opts.managerId === undefined ? undefined : eq(employeeVersions.managerId, opts.managerId),
]

// Every sort value is text, so a cursor resumes with one comparison; the hire-date key is the
// earliest hire date of the employee's current versions, which a later version never moves.
const sortValueOf = (companyId: string, sortBy: EmployeeListSort): SQL<string> => {
  if (sortBy === 'email') return sql<string>`${employees.email}`
  if (sortBy === 'fullName') return sql<string>`${employees.fullName}`

  return sql<string>`coalesce(
    (select min(${employeeVersions.hireDate}::text)
      from ${employeeVersions}
      where ${employeeVersions.employeeId} = ${employees.id}
        and ${employeeVersions.companyId} = ${companyId}
        and ${employeeVersions.supersededAt} is null),
    ${HIRE_DATE_FALLBACK})`
}

/**
 * One page of employees with the version in force on `asOf`, ordered by the requested sort value
 * and then by id. A filter on the version keeps only the employees who have one on `asOf`.
 */
export const listEmployeesPage = async (
  ex: Executor,
  companyId: string,
  opts: EmployeeListOptions,
): Promise<EmployeePageRow[]> => {
  const sortValue = sortValueOf(companyId, opts.sortBy)
  const direction = opts.sortOrder === 'desc' ? desc : asc

  return (
    ex
      .select({ employee: employees, version: employeeVersions, sortKey: sortValue })
      .from(employees)
      .leftJoin(employeeVersions, versionInForceOn(companyId, opts.asOf))
      .where(
        and(
          eq(employees.companyId, companyId),
          matchesQuery(opts.query),
          ...matchesVersionFilters(opts),
          keysetAfter(sortValue, employees.id, opts.sortOrder, opts.cursor),
        ),
      )
      .orderBy(direction(sortValue), direction(employees.id))
      // One row beyond the page proves there is a next one; the service cuts it off.
      .limit(opts.limit + 1)
  )
}

export const employeeQueries = {
  insertEmployee,
  getEmployeeById,
  getEmployeeByEmail,
  listEmployees,
  countEmployees,
  listEmployeesPage,
}
