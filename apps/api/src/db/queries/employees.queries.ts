import { and, asc, count, eq } from 'drizzle-orm'
import { employees, type Employee, type NewEmployee } from '../schema/index.js'
import type { Executor } from '../types.js'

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

export const employeeQueries = {
  insertEmployee,
  getEmployeeById,
  getEmployeeByEmail,
  listEmployees,
  countEmployees,
}
