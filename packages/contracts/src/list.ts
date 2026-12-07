import { z } from 'zod'
import { textSchema } from './common.js'

// Every list endpoint pages in one direction over (sortBy, id); `id` is the tie-breaker, so the
// same rows come back in the same order on every machine.
export const SortOrderSchema = z.enum(['asc', 'desc'])

export type SortOrder = z.infer<typeof SortOrderSchema>

/**
 * Builds the strict query schema of a list endpoint: keyword search, the endpoint's own named
 * filters, sort, keyset cursor and page size. Unknown query parameters are refused, so a typo can
 * never be silently ignored. `sortBy` and `defaultSortBy` are typed against the same tuple, which
 * keeps a schema from defaulting to a field it does not allow. Query values arrive as strings, so
 * `limit` coerces.
 */
export const listQuerySchema = <
  const S extends readonly [string, ...string[]],
  F extends z.ZodRawShape,
>(opts: {
  sortBy: S
  defaultSortBy: S[number]
  filters: F
}) =>
  z.strictObject({
    query: textSchema(200).optional(),
    sortBy: z.enum(opts.sortBy).default(opts.defaultSortBy),
    sortOrder: SortOrderSchema.default('asc'),
    cursor: z.string().min(1).max(1000).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(50),
    ...opts.filters,
  })

/** One page of a list endpoint: the items plus the cursor to fetch the next page, if any. */
export const pageSchema = <T extends z.ZodType>(item: T) =>
  z.strictObject({ items: z.array(item), nextCursor: z.string().nullable() })
