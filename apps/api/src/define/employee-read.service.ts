import type {
  EmployeeDetail,
  EmployeeDetailQuery,
  EmployeeListQuery,
  EmployeeListItem,
  EmployeePage,
  EmployeeVersionList,
  EmployeeVersionsQuery,
  EmploymentStatus,
  EmployeeVersion as EmployeeVersionView,
} from '@foresight/contracts'
import type { Db } from '../db/client.js'
import type { getEmployeeById, listEmployeesPage } from '../db/queries/employees.queries.js'
import type {
  listCurrentVersionsForEmployees,
  listVersionsForEmployee,
} from '../db/queries/employee_versions.queries.js'
import type { Employee, EmployeeVersion } from '../db/schema/index.js'
import { decodeCursor, toPage } from '../api/list.js'
import type { Clock } from '../lib/clock.js'
import { inRange, type IsoDate } from '../lib/dates.js'

/**
 * A version row as the API shows it. Exported because every employee read (and the write service
 * that answers with the version it just stored) must show timestamps the same way: ISO strings.
 */
export const toEmployeeVersion = (row: EmployeeVersion): EmployeeVersionView => ({
  id: row.id,
  employeeId: row.employeeId,
  validFrom: row.validFrom,
  validTo: row.validTo,
  employmentType: row.employmentType,
  payType: row.payType,
  country: row.country,
  state: row.state,
  departmentId: row.departmentId,
  workLocationId: row.workLocationId,
  positionType: row.positionType,
  positionLevel: row.positionLevel,
  workMode: row.workMode,
  managerId: row.managerId,
  hireDate: row.hireDate,
  recordedAt: row.recordedAt.toISOString(),
  supersededAt: row.supersededAt === null ? null : row.supersededAt.toISOString(),
})

/** The row covering `asOf`, if any: `valid_from <= asOf < valid_to`. */
const versionInForce = (rows: readonly EmployeeVersion[], asOf: IsoDate): EmployeeVersion | null =>
  rows.find((row) => inRange(asOf, row.validFrom, row.validTo)) ?? null

// `not_started` and `ended` both mean "no version on that date"; the difference is whether a
// version the caller can see is still ahead of it.
const statusOf = (
  version: EmployeeVersion | null,
  visible: readonly EmployeeVersion[],
  asOf: IsoDate,
): EmploymentStatus => {
  if (version !== null) return 'employed'
  return visible.some((row) => row.validFrom > asOf) ? 'not_started' : 'ended'
}

const groupByEmployee = (rows: readonly EmployeeVersion[]): Map<string, EmployeeVersion[]> => {
  const grouped = new Map<string, EmployeeVersion[]>()

  for (const row of rows) {
    const group = grouped.get(row.employeeId)
    if (group === undefined) grouped.set(row.employeeId, [row])
    else group.push(row)
  }

  return grouped
}

export type EmployeeReadDeps = {
  db: Db
  clock: Clock
  employeeQueries: {
    getEmployeeById: typeof getEmployeeById
    listEmployeesPage: typeof listEmployeesPage
  }
  employeeVersionQueries: {
    listVersionsForEmployee: typeof listVersionsForEmployee
    listCurrentVersionsForEmployees: typeof listCurrentVersionsForEmployees
  }
}

/**
 * Reads employees for HR: the list, one employee as of a date and instant, and their versions.
 * Every answer is scoped to the caller's company, so an id from another company is simply not
 * found and the route can answer 404 without leaking that the row exists.
 */
export const createEmployeeReadService = (deps: EmployeeReadDeps) => {
  const { db, clock } = deps

  const getEmployee = (companyId: string, id: string): Promise<Employee | undefined> =>
    deps.employeeQueries.getEmployeeById(db, companyId, id)

  const asOfOf = (query: { asOf?: IsoDate }): IsoDate => query.asOf ?? clock.today()

  const listEmployees = async (
    companyId: string,
    query: EmployeeListQuery,
  ): Promise<EmployeePage> => {
    const asOf = asOfOf(query)

    const rows = await deps.employeeQueries.listEmployeesPage(db, companyId, {
      asOf,
      query: query.query,
      departmentId: query.departmentId,
      country: query.country,
      employmentType: query.employmentType,
      managerId: query.managerId,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      cursor: query.cursor === undefined ? undefined : decodeCursor(query.cursor, 'string'),
      limit: query.limit,
    })

    const page = toPage(rows, query.limit, (row) => [row.sortKey, row.employee.id])

    // Only the employees without a version on `asOf` need their current rows: those say whether
    // the person has not started yet or has already left.
    const withoutVersion = page.items.flatMap((row) =>
      row.version === null ? [row.employee.id] : [],
    )
    const currentVersions = await deps.employeeVersionQueries.listCurrentVersionsForEmployees(
      db,
      companyId,
      withoutVersion,
    )
    const currentByEmployee = groupByEmployee(currentVersions)

    return {
      items: page.items.map((row): EmployeeListItem => ({
        id: row.employee.id,
        fullName: row.employee.fullName,
        email: row.employee.email,
        status: statusOf(row.version, currentByEmployee.get(row.employee.id) ?? [], asOf),
        version: row.version === null ? null : toEmployeeVersion(row.version),
      })),
      nextCursor: page.nextCursor,
    }
  }

  const getEmployeeDetail = async (
    companyId: string,
    employee: Employee,
    query: EmployeeDetailQuery,
  ): Promise<EmployeeDetail> => {
    const asOf = asOfOf(query)
    const knownAt = query.knownAt === undefined ? null : new Date(query.knownAt)

    const visible = await deps.employeeVersionQueries.listVersionsForEmployee(
      db,
      companyId,
      employee.id,
      knownAt === null ? {} : { knownAt },
    )
    const version = versionInForce(visible, asOf)

    return {
      id: employee.id,
      fullName: employee.fullName,
      email: employee.email,
      asOf,
      knownAt: knownAt === null ? null : knownAt.toISOString(),
      status: statusOf(version, visible, asOf),
      version: version === null ? null : toEmployeeVersion(version),
    }
  }

  const listVersions = async (
    companyId: string,
    employeeId: string,
    query: EmployeeVersionsQuery,
  ): Promise<EmployeeVersionList> => {
    const rows = await deps.employeeVersionQueries.listVersionsForEmployee(
      db,
      companyId,
      employeeId,
      { includeSuperseded: query.includeSuperseded === true },
    )

    return { items: rows.map(toEmployeeVersion) }
  }

  return { getEmployee, listEmployees, getEmployeeDetail, listVersions }
}

export type EmployeeReadService = ReturnType<typeof createEmployeeReadService>
