import { and, asc, count, eq } from 'drizzle-orm'
import { categories, type Category, type NewCategory } from '../schema/index.js'
import type { Executor } from '../types.js'

export const insertCategory = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewCategory, 'companyId'>,
): Promise<Category> => {
  const rows = await ex
    .insert(categories)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getCategoryById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<Category | undefined> => {
  const rows = await ex
    .select()
    .from(categories)
    .where(and(eq(categories.companyId, companyId), eq(categories.id, id)))
    .limit(1)
  return rows[0]
}

export const getCategoryByKey = async (
  ex: Executor,
  companyId: string,
  key: string,
): Promise<Category | undefined> => {
  const rows = await ex
    .select()
    .from(categories)
    .where(and(eq(categories.companyId, companyId), eq(categories.key, key)))
    .limit(1)
  return rows[0]
}

export const listCategories = async (ex: Executor, companyId: string): Promise<Category[]> =>
  ex
    .select()
    .from(categories)
    .where(eq(categories.companyId, companyId))
    .orderBy(asc(categories.key), asc(categories.id))

export const countCategories = async (ex: Executor, companyId: string): Promise<number> => {
  const rows = await ex
    .select({ value: count() })
    .from(categories)
    .where(eq(categories.companyId, companyId))
  return rows[0]?.value ?? 0
}

export const categoryQueries = {
  insertCategory,
  getCategoryById,
  getCategoryByKey,
  listCategories,
  countCategories,
}
