import { describe, expect, it } from 'vitest'
import { uuidv7 } from '../src/lib/uuid.js'

const UUIDV7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('uuidv7', () => {
  it('generates 10 000 unique ids that stay in ascending string order', () => {
    const ids = Array.from({ length: 10_000 }, () => uuidv7())
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual(ids.toSorted())
  })

  it('matches the UUIDv7 layout for every id', () => {
    const ids = Array.from({ length: 1_000 }, () => uuidv7())
    for (const id of ids) expect(id).toMatch(UUIDV7_PATTERN)
  })
})
