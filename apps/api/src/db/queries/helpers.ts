import { and, gt, lt, or, sql } from 'drizzle-orm'
import type { AnyColumn, SQL } from 'drizzle-orm'

/** Every UPDATE goes through this so updated_at is always set (AGENTS.md convention 7). */
export const touch = <T extends object>(values: T, now: Date): T & { updatedAt: Date } => ({
  ...values,
  updatedAt: now,
})

// A cursor value is a runtime string/number while the column's TS type is fixed per table, so the
// comparison is written as SQL; the operator comes from a closed union, the value stays a bound
// parameter and is never interpolated into the statement text.
const compareTo = (
  column: AnyColumn | SQL,
  operator: '=' | '>' | '<',
  value: string | number,
): SQL => sql`${column} ${sql.raw(operator)} ${value}`

/**
 * Keyset condition for "rows after the cursor" in (sort, id) order; id is the tie-breaker, so a
 * page boundary never skips or repeats a row. `undefined` means the first page. Sort columns used
 * for keyset are NOT NULL, so a null cursor value compares on the id alone.
 */
export const keysetAfter = (
  sort: AnyColumn | SQL,
  id: AnyColumn,
  order: 'asc' | 'desc',
  cursor: { value: string | number | null; id: string } | undefined,
): SQL | undefined => {
  if (cursor === undefined) return undefined

  const afterId = order === 'asc' ? gt(id, cursor.id) : lt(id, cursor.id)
  if (cursor.value === null) return afterId

  const beyondValue = compareTo(sort, order === 'asc' ? '>' : '<', cursor.value)
  const atSameValue = and(compareTo(sort, '=', cursor.value), afterId)

  return or(beyondValue, atSameValue)
}

/** `%query%` for a case-insensitive `ilike` search, with `%`, `_` and `\` in the query matched literally. */
export const likePattern = (query: string): string => `%${query.replace(/[\\%_]/g, '\\$&')}%`
