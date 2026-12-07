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

/**
 * What the sort column a cursor resumes on holds, so a forged value never reaches SQL:
 * - `string`: a text column (names, emails, keys, ISO dates kept as text).
 * - `timestamp`: an ISO instant as `toISOString` writes it, which must be a real date.
 * - `none`: an id-only list; the value is always null.
 * Without a kind, any string, finite number or null passes, as before.
 */
export type CursorValueKind = 'string' | 'timestamp' | 'none'

// The ids every list pages over are Postgres uuids; anything else would fail the cast in SQL.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// What `Date.toISOString` writes; Postgres has no year 0, so neither does a cursor.
const ISO_INSTANT = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/

// Date.parse rolls 2026-02-30 over to March, so the parsed instant has to print back the same.
const isIsoInstant = (value: string): boolean => {
  if (!ISO_INSTANT.test(value)) return false

  const parsed = Date.parse(value)
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 19) === value.slice(0, 19)
}

const fitsKind = (value: CursorValue, kind: CursorValueKind | undefined): boolean => {
  switch (kind) {
    case undefined:
      return true
    case 'string':
      return typeof value === 'string'
    case 'timestamp':
      return typeof value === 'string' && isIsoInstant(value)
    case 'none':
      return value === null
  }
}

/** Decodes a cursor produced by `encodeCursor`; anything else is a 422 on `query.cursor`. */
export const decodeCursor = (raw: string, kind?: CursorValueKind): Cursor => {
  const parsed = parseCursorJson(raw)

  if (!isCursorTuple(parsed)) throw invalidCursor()

  const [value, id] = parsed
  if (!isCursorValue(value) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor()
  if (!fitsKind(value, kind)) throw invalidCursor()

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
