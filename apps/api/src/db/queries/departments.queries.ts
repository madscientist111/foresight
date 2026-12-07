import { and, asc, count, eq, isNull } from 'drizzle-orm'
import { departments, type Department, type NewDepartment } from '../schema/index.js'
import type { Executor } from '../types.js'

export const insertDepartment = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewDepartment, 'companyId'>,
): Promise<Department> => {
  const rows = await ex
    .insert(departments)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getDepartmentById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Department | undefined> => {
  const rows = await ex
    .select()
    .from(departments)
    .where(and(eq(departments.companyId, companyId), eq(departments.id, id)))
    .limit(1)
  return rows[0]
}

export const listLiveDepartments = async (ex: Executor, companyId: string): Promise<Department[]> =>
  ex
    .select()
    .from(departments)
    .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt)))
    .orderBy(asc(departments.name), asc(departments.id))

export const countDepartments = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex
    .select({ value: count() })
    .from(departments)
    .where(eq(departments.companyId, companyId))
  return rows[0]?.value ?? 0
}

export const departmentQueries = {
  insertDepartment,
  getDepartmentById,
  listLiveDepartments,
  countDepartments,
}
