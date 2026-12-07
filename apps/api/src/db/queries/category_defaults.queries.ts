import { and, asc, between, eq, inArray, isNull, or } from 'drizzle-orm'
import { categoryDefaults, type CategoryDefault, type NewCategoryDefault } from '../schema/index.js'
import type { Executor } from '../types.js'
import { touch } from './helpers.js'

export const insertCategoryDefault = async (
  ex: Executor,
  companyId: string,
  row: Omit<NewCategoryDefault, 'companyId'>,
): Promise<CategoryDefault> => {
  const rows = await ex
    .insert(categoryDefaults)
    .values({ ...row, companyId })
    .returning()
  const inserted = rows[0]
  if (!inserted) throw new Error('insert returned no row')
  return inserted
}

export const getCategoryDefaultById = async (
  ex: Executor,
  companyId: string,
  id: string,
): Promise<CategoryDefault | undefined> => {
  const rows = await ex
    .select()
    .from(categoryDefaults)
    .where(and(eq(categoryDefaults.companyId, companyId), eq(categoryDefaults.id, id)))
    .limit(1)
  return rows[0]
}

export const listCurrentDefaultsForCategory = async (
  ex: Executor,
  companyId: string,
  categoryId: string,
): Promise<CategoryDefault[]> =>
  ex
    .select()
    .from(categoryDefaults)
    .where(
      and(
        eq(categoryDefaults.companyId, companyId),
        eq(categoryDefaults.categoryId, categoryId),
        isNull(categoryDefaults.supersededAt),
      ),
    )
    .orderBy(asc(categoryDefaults.validFrom), asc(categoryDefaults.id))

export const supersedeCategoryDefaults = async (
  ex: Executor,
  companyId: string,
  ids: string[],
  now: Date,
): Promise<number> => {
  if (ids.length === 0) return 0
  const rows = await ex
    .update(categoryDefaults)
    .set(touch({ supersededAt: now }, now))
    .where(
      and(
        eq(categoryDefaults.companyId, companyId),
        inArray(categoryDefaults.id, ids),
        isNull(categoryDefaults.supersededAt),
      ),
    )
    .returning({ id: categoryDefaults.id })
  return rows.length
}

export const categoryDefaultQueries = {
  insertCategoryDefault,
  getCategoryDefaultById,
  listCurrentDefaultsForCategory,
  supersedeCategoryDefaults,
}

/** The current default of every category, so a company context needs one query, not one per category. */
export const listCurrentDefaults = async (
  ex: Executor,
  companyId: string,
): Promise<CategoryDefault[]> =>
  ex
    .select()
    .from(categoryDefaults)
    .where(and(eq(categoryDefaults.companyId, companyId), isNull(categoryDefaults.supersededAt)))
    .orderBy(
      asc(categoryDefaults.categoryId),
      asc(categoryDefaults.validFrom),
      asc(categoryDefaults.id),
    )

/** Current category defaults that start or end inside `span` (both ends inclusive). */
export const listCategoryDefaultBoundariesBetween = async (
  ex: Executor,
  companyId: string,
  span: { from: string; to: string },
): Promise<{ categoryId: string; validFrom: string; validTo: string | null }[]> =>
  ex
    .select({
      categoryId: categoryDefaults.categoryId,
      validFrom: categoryDefaults.validFrom,
      validTo: categoryDefaults.validTo,
    })
    .from(categoryDefaults)
    .where(
      and(
        eq(categoryDefaults.companyId, companyId),
        isNull(categoryDefaults.supersededAt),
        or(
          between(categoryDefaults.validFrom, span.from, span.to),
          between(categoryDefaults.validTo, span.from, span.to),
        ),
      ),
    )
    .orderBy(
      asc(categoryDefaults.categoryId),
      asc(categoryDefaults.validFrom),
      asc(categoryDefaults.id),
    )
