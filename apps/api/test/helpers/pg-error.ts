import { expect } from 'vitest'

export type PostgresError = { code: string; constraint?: string; message: string }

/**
 * Walks err, err.cause, err.cause.cause ... and returns the first object that has a string `code`
 * (a Postgres error). Drizzle wraps driver errors in a `cause`.
 */
export const pgErrorOf = (err: unknown): PostgresError | undefined => {
  const seen = new Set<unknown>()
  let current: unknown = err

  while (current !== null && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const candidate = current as { code?: unknown; constraint?: unknown; message?: unknown }
    if (typeof candidate.code === 'string') {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
        message: typeof candidate.message === 'string' ? candidate.message : '',
      }
    }
    current = (current as { cause?: unknown }).cause
  }

  return undefined
}

/**
 * Awaits p; fails the test if it resolves; asserts the Postgres error has this SQLSTATE and
 * constraint name.
 */
export const expectViolation = async (
  p: Promise<unknown>,
  expected: { code: '23P01' | '23505' | '23514'; constraint: string },
): Promise<void> => {
  let threw = false
  let error: unknown

  try {
    await p
  } catch (err) {
    threw = true
    error = err
  }

  if (!threw) {
    throw new Error(`expected violation of ${expected.constraint} but the write succeeded`)
  }

  const pgError = pgErrorOf(error)
  expect(pgError, `expected a Postgres error, got ${String(error)}`).toBeDefined()
  expect(pgError?.message).toBeTruthy()
  expect(pgError?.code).toBe(expected.code)
  expect(pgError?.constraint).toBe(expected.constraint)
}
