import { and, asc, count, desc, eq, ilike, inArray, or } from 'drizzle-orm'
import { categories, type Category, type NewCategory } from '../schema/index.js'
import type { Executor } from '../types.js'
import { keysetAfter, likePattern } from './helpers.js'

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

/** One page request: the keyword, the sort column, the keyset position and the page size. */
export type CategoryListSpec = {
  query: string | undefined
  sortBy: 'key' | 'name'
  sortOrder: 'asc' | 'desc'
  cursor: { value: string | number | null; id: string } | undefined
  limit: number
}

/**
 * Rows after the cursor in (sort column, id) order, searching key and name. Categories are never
 * archived, so every row of the company is offered; the caller asks for `limit + 1`.
 */
export const listCategoriesPage = async (
  ex: Executor,
  companyId: string,
  spec: CategoryListSpec,
): Promise<Category[]> => {
  const sort = spec.sortBy === 'key' ? categories.key : categories.name

  return ex
    .select()
    .from(categories)
    .where(
      and(
        eq(categories.companyId, companyId),
        spec.query === undefined
          ? undefined
          : or(
              ilike(categories.key, likePattern(spec.query)),
              ilike(categories.name, likePattern(spec.query)),
            ),
        keysetAfter(sort, categories.id, spec.sortOrder, spec.cursor),
      ),
    )
    .orderBy(
      spec.sortOrder === 'asc' ? asc(sort) : desc(sort),
      spec.sortOrder === 'asc' ? asc(categories.id) : desc(categories.id),
    )
    .limit(spec.limit)
}

export const categoryQueries = {
  insertCategory,
  getCategoryById,
  getCategoryByKey,
  listCategories,
  countCategories,
  listCategoriesPage,
}

// ---------------------------------------------------------------------------------------------
// Read and audit queries (Step 7). They only read.
// ---------------------------------------------------------------------------------------------

/** The subset of `ids` that belongs to the company, in id order; [] for an empty list, no query. */
export const listExistingCategoryIds = async (
  ex: Executor,
  companyId: string,
  ids: readonly string[],
): Promise<string[]> => {
  if (ids.length === 0) return []

  const rows = await ex
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.companyId, companyId), inArray(categories.id, ids)))
    .orderBy(asc(categories.id))
  return rows.map((row) => row.id)
}

/** The Step 7 read queries, grouped so a service can take them as one dependency. */
export const readCategoryQueries = { listExistingCategoryIds }
