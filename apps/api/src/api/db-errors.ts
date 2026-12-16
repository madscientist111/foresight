import { conflict, unprocessable } from './errors.js'

/** The fields of a driver error the mapping reads; porsager/pg and PGlite both set them. */
type PostgresError = { code: string; constraint?: string | undefined }

/** Walks err, err.cause, err.cause.cause ... for the first object with a string SQLSTATE `code`. */
const postgresErrorOf = (err: unknown): PostgresError | undefined => {
  const seen = new Set<unknown>()
  let current: unknown = err

  while (current !== null && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const candidate = current as { code?: unknown; constraint?: unknown }
    if (typeof candidate.code === 'string') {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
      }
    }
    current = (current as { cause?: unknown }).cause
  }

  return undefined
}

const named = (sentence: string, constraint: string | undefined): string =>
  constraint === undefined ? sentence : `${sentence} (${constraint})`

/**
 * Maps a database constraint violation to the typed error the error boundary turns into Problem
 * Details. Constraint names are listed in docs/working-notes/project-setup.md; anything unknown is returned
 * unchanged so it reaches the 500 handler and the log as the driver threw it.
 */
export const mapDbError = (err: unknown): unknown => {
  const pgError = postgresErrorOf(err)
  if (pgError === undefined) return err

  const { code, constraint } = pgError

  if (code === '23P01') {
    return constraint?.startsWith('overrides_')
      ? conflict('override_conflict', named('the override overlaps an existing one', constraint))
      : conflict('overlap', named('the new dates overlap an existing row', constraint))
  }

  if (code === '23505') {
    return constraint === 'rule_versions_rule_version_uq'
      ? conflict('version_conflict', 'that rule version already exists')
      : conflict('duplicate', named('a row with that name or key already exists', constraint))
  }

  if (code === '23503') {
    return unprocessable('unknown_reference', named('a referenced row does not exist', constraint))
  }

  if (code === '23514') {
    if (constraint === 'overrides_block_not_single_ck') {
      return unprocessable(
        'block_on_one_category',
        'a block is only allowed in a category that holds several policies',
      )
    }
    if (constraint?.endsWith('_valid_range_ck')) {
      return unprocessable('invalid_range', 'validTo must be after validFrom')
    }
  }

  return err
}

/**
 * Wraps one unit of work, usually `inTransaction(...)`: exclusion constraints are deferred, so
 * their violation only surfaces at COMMIT and must be thrown through this.
 */
export const withDbErrors = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn()
  } catch (err) {
    throw mapDbError(err)
  }
}
