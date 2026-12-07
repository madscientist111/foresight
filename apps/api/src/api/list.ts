import { Buffer } from 'node:buffer'
import { unprocessable } from './errors.js'

/** The sort value a cursor resumes after; null for endpoints whose sort column may be empty. */
export type CursorValue = string | number | null

export type Cursor = { value: CursorValue; id: string }

/** Opaque, URL-safe encoding of a cursor: base64url of the JSON 2-tuple `[value, id]`. */
export const encodeCursor = (value: CursorValue, id: string): string =>
  Buffer.from(JSON.stringify([value, id]), 'utf8').toString('base64url')

const isCursorValue = (value: unknown): value is CursorValue =>
  value === null ||
  typeof value === 'string' ||
  (typeof value === 'number' && Number.isFinite(value))

// A hand-made or stale cursor is a client error on the query, not a server fault.
const invalidCursor = () =>
  unprocessable('validation_error', 'Request validation failed', [
    { path: 'query.cursor', message: 'Invalid cursor' },
  ])

const isCursorTuple = (value: unknown): value is [unknown, unknown] =>
  Array.isArray(value) && value.length === 2

// Buffer's base64url decoding is lenient, so the JSON parse is the real gate: whatever garbage
// arrives, it either parses to a tuple or becomes a 422.
const parseCursorJson = (raw: string): unknown => {
  try {
    return JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    throw invalidCursor()
  }
}

/** Decodes a cursor produced by `encodeCursor`; anything else is a 422 on `query.cursor`. */
export const decodeCursor = (raw: string): Cursor => {
  const parsed = parseCursorJson(raw)

  if (!isCursorTuple(parsed)) throw invalidCursor()

  const [value, id] = parsed
  if (!isCursorValue(value) || typeof id !== 'string' || id === '') throw invalidCursor()

  return { value, id }
}

/**
 * Cuts a page out of rows fetched with `limit + 1`. The extra row is only a probe: it proves more
 * rows exist, and the cursor of the last returned row is how the next request asks for them.
 */
export const toPage = <T>(
  rows: readonly T[],
  limit: number,
  cursorOf: (row: T) => [CursorValue, string],
): { items: T[]; nextCursor: string | null } => {
  const items = rows.slice(0, limit)
  const last = items[items.length - 1]

  if (rows.length <= limit || last === undefined) return { items, nextCursor: null }

  const [value, id] = cursorOf(last)

  return { items, nextCursor: encodeCursor(value, id) }
}
