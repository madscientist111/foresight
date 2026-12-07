import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { listQuerySchema, pageSchema } from '@foresight/contracts'
import { AppError } from '../src/api/errors.js'
import { decodeCursor, encodeCursor, toPage, type CursorValueKind } from '../src/api/list.js'

// Row ids are Postgres uuids; a cursor id must be one.
const ID_1 = '0190a3c4-0000-7000-8000-000000000001'
const ID_2 = '0190a3c4-0000-7000-8000-000000000002'
const ID_3 = '0190a3c4-0000-7000-8000-000000000003'
const ID_7 = '0190a3c4-0000-7000-8000-000000000007'

// base64url of an arbitrary JSON text, so the tests can spell out the payload they feed the decoder.
const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64url')

const cursorError = (raw: string, kind?: CursorValueKind): AppError => {
  try {
    decodeCursor(raw, kind)
  } catch (error) {
    if (error instanceof AppError) return error
    throw error
  }
  throw new Error(`decodeCursor(${JSON.stringify(raw)}) did not throw`)
}

describe('encodeCursor/decodeCursor', () => {
  const cases: Array<[string, string | number | null]> = [
    ['a string value', 'vac-15'],
    ['a number value', 42],
    ['a null value', null],
    ['an empty string value', ''],
  ]

  it.each(cases)('round-trips %s', (_label, value) => {
    expect(decodeCursor(encodeCursor(value, ID_7))).toEqual({ value, id: ID_7 })
  })

  it('encodes a JSON 2-tuple as base64url, with no padding or URL-hostile characters', () => {
    const encoded = encodeCursor('name: a/b?', 'id-1')

    expect(encoded).toBe(Buffer.from(JSON.stringify(['name: a/b?', 'id-1'])).toString('base64url'))
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  const invalid: Array<[string, string]> = [
    ['plain garbage', 'not-a-cursor'],
    ['an empty string', ''],
    ['valid base64url of an object', b64('{}')],
    ['valid base64url of a 1-tuple', b64('[1]')],
    ['valid base64url of a 3-tuple', b64('[1,"a","b"]')],
    ['valid base64url of a number id', b64('[1, 2]')],
    ['valid base64url of a boolean value', b64(`[true, "${ID_1}"]`)],
    ['valid base64url of a nested tuple', b64(`[["a"], "${ID_1}"]`)],
    ['an id that is not a uuid (exploratory #5)', b64('["x", "notuuid"]')],
    ['an empty id', b64('["x", ""]')],
    ['valid base64url of a JSON string', b64('"abc"')],
  ]

  it.each(invalid)('refuses %s with a 422 on query.cursor', (_label, raw) => {
    const error = cursorError(raw)

    expect(error.status).toBe(422)
    expect(error.code).toBe('validation_error')
    expect(error.errors?.[0]?.path).toBe('query.cursor')
    expect(error.errors?.[0]?.message).toBe('Invalid cursor')
  })

  it('accepts a uuid id in any letter case', () => {
    expect(decodeCursor(encodeCursor('a', ID_1.toUpperCase()))).toEqual({
      value: 'a',
      id: ID_1.toUpperCase(),
    })
  })

  const accepted: Array<[CursorValueKind, string | number | null]> = [
    ['string', 'Ada'],
    ['string', ''],
    ['timestamp', '2026-12-06T10:00:00.000Z'],
    ['none', null],
  ]

  it.each(accepted)('accepts a %s cursor with value %j', (kind, value) => {
    expect(decodeCursor(encodeCursor(value, ID_1), kind)).toEqual({ value, id: ID_1 })
  })

  const refused: Array<[CursorValueKind, string | number | null]> = [
    ['string', 1e300],
    ['string', null],
    ['timestamp', 'zz'],
    ['timestamp', '1'],
    ['timestamp', '2026-02-30T10:00:00.000Z'],
    ['timestamp', '0000-01-01T00:00:00.000Z'],
    ['timestamp', 1e300],
    ['timestamp', null],
    ['none', 'x'],
  ]

  it.each(refused)('refuses a %s cursor with value %j on query.cursor', (kind, value) => {
    expect(cursorError(encodeCursor(value, ID_1), kind).errors?.[0]?.path).toBe('query.cursor')
  })
})

describe('toPage', () => {
  type Row = { id: string; fullName: string }

  const rows: Row[] = [
    { id: ID_1, fullName: 'Ada' },
    { id: ID_2, fullName: 'Grace' },
    { id: ID_3, fullName: 'Linus' },
  ]
  const cursorOf = (row: Row): [string, string] => [row.fullName, row.id]

  it('returns the page and a cursor pointing at its last row when more rows were fetched', () => {
    const page = toPage(rows, 2, cursorOf)

    expect(page.items).toEqual(rows.slice(0, 2))
    expect(page.nextCursor).not.toBeNull()
    expect(decodeCursor(page.nextCursor ?? '')).toEqual({ value: 'Grace', id: ID_2 })
  })

  it('returns a null cursor when the fetched rows fit exactly in the page', () => {
    expect(toPage(rows.slice(0, 2), 2, cursorOf)).toEqual({
      items: rows.slice(0, 2),
      nextCursor: null,
    })
  })

  it('returns a null cursor for an empty result', () => {
    expect(toPage([], 50, cursorOf)).toEqual({ items: [], nextCursor: null })
  })
})

describe('listQuerySchema', () => {
  const employeeQuery = listQuerySchema({
    sortBy: ['fullName', 'createdAt'],
    defaultSortBy: 'fullName',
    filters: { departmentId: z.string().optional() },
  })

  it('applies the sort, order and limit defaults', () => {
    expect(employeeQuery.parse({})).toMatchObject({
      sortBy: 'fullName',
      sortOrder: 'asc',
      limit: 50,
    })
  })

  it('coerces the query-string limit', () => {
    expect(employeeQuery.parse({ limit: '25' })).toMatchObject({ limit: 25 })
  })

  it('trims the keyword search term', () => {
    expect(employeeQuery.parse({ query: '  ada  ' })).toMatchObject({ query: 'ada' })
  })

  const rejected: Array<[string, Record<string, string>]> = [
    ['a limit over 500', { limit: '501' }],
    ['a zero limit', { limit: '0' }],
    ['a negative limit', { limit: '-1' }],
    ['a fractional limit', { limit: '2.5' }],
    ['an unknown sort field', { sortBy: 'password' }],
    ['an unknown sort order', { sortOrder: 'sideways' }],
    ['an unknown key', { pageSize: '10' }],
    ['an empty search term', { query: '' }],
    ['a whitespace-only search term', { query: '   ' }],
    ['an over-long search term', { query: 'x'.repeat(201) }],
  ]

  it.each(rejected)('refuses %s', (_label, input) => {
    expect(employeeQuery.safeParse(input).success).toBe(false)
  })

  it('accepts a named filter supplied by the endpoint', () => {
    expect(employeeQuery.parse({ departmentId: 'dep-eng' })).toMatchObject({
      departmentId: 'dep-eng',
    })
  })
})

describe('pageSchema', () => {
  const employees = pageSchema(z.strictObject({ id: z.string() }))

  it('accepts a page of items with a null cursor', () => {
    expect(employees.parse({ items: [{ id: 'emp-1' }], nextCursor: null })).toEqual({
      items: [{ id: 'emp-1' }],
      nextCursor: null,
    })
  })

  it('refuses an unknown page key and an item of the wrong shape', () => {
    expect(employees.safeParse({ items: [], nextCursor: null, total: 0 }).success).toBe(false)
    expect(employees.safeParse({ items: [{ id: 1 }], nextCursor: null }).success).toBe(false)
    expect(employees.safeParse({ items: [], nextCursor: 'c' }).success).toBe(true)
  })
})
