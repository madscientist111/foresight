import type { Employee } from '../db/schema/index.js'
import type { Db } from '../db/client.js'
import type { getEmployeeById } from '../db/queries/employees.queries.js'

export type EmployeeServiceDeps = {
  db: Db
  employeeQueries: { getEmployeeById: typeof getEmployeeById }
}

/**
 * Reads one employee, always scoped to the caller's company: an id from another company is
 * simply not found, so the route can answer 404 without leaking that the row exists.
 */
export const createEmployeeService = (deps: EmployeeServiceDeps) => ({
  getEmployee: (companyId: string, id: string): Promise<Employee | undefined> =>
    deps.employeeQueries.getEmployeeById(deps.db, companyId, id),
})

export type EmployeeService = ReturnType<typeof createEmployeeService>
