import { and, asc, count, desc, eq, ilike, isNull } from 'drizzle-orm'
import { departments, type Department, type NewDepartment } from '../schema/index.js'
import type { Executor } from '../types.js'
import { keysetAfter, likePattern, touch } from './helpers.js'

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

/** One page request: the keyword, the archived filter, the keyset position and the page size. */
export type DepartmentListSpec = {
  query: string | undefined
  includeArchived: boolean
  sortOrder: 'asc' | 'desc'
  cursor: { value: string | number | null; id: string } | undefined
  limit: number
}

/** Rows after the cursor in (name, id) order; the caller asks for `limit + 1` to see if more exist. */
export const listDepartmentsPage = async (
  ex: Executor,
  companyId: string,
  spec: DepartmentListSpec,
): Promise<Department[]> =>
  ex
    .select()
    .from(departments)
    .where(
      and(
        eq(departments.companyId, companyId),
        spec.includeArchived ? undefined : isNull(departments.archivedAt),
        spec.query === undefined ? undefined : ilike(departments.name, likePattern(spec.query)),
        keysetAfter(departments.name, departments.id, spec.sortOrder, spec.cursor),
      ),
    )
    .orderBy(
      spec.sortOrder === 'asc' ? asc(departments.name) : desc(departments.name),
      spec.sortOrder === 'asc' ? asc(departments.id) : desc(departments.id),
    )
    .limit(spec.limit)

/**
 * Sets `archived_at` on a live row. An already archived row (or another company's) matches nothing,
 * so a repeated archive writes no second event and no second timestamp.
 */
export const archiveDepartment = async (
  ex: Executor,
  companyId: string,
  id: string,
  now: Date,
): Promise<Department | undefined> => {
  const rows = await ex
    .update(departments)
    .set(touch({ archivedAt: now }, now))
    .where(
      and(
        eq(departments.companyId, companyId),
        eq(departments.id, id),
        isNull(departments.archivedAt),
      ),
    )
    .returning()
  return rows[0]
}

export const departmentQueries = {
  insertDepartment,
  getDepartmentById,
  listLiveDepartments,
  countDepartments,
  listDepartmentsPage,
  archiveDepartment,
}
