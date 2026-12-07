import { describe, expect, it } from 'vitest'
import { changedFrom, jobFrom } from '../../src/define/changed-from.js'
import type { Dated } from '../../src/define/changed-from.js'
import type { IsoDate } from '../../src/lib/dates.js'

const row = (validFrom: IsoDate, validTo: IsoDate | null, content: unknown = 'X'): Dated => ({
  validFrom,
  validTo,
  content,
})

const start = '2026-07-01'

describe('changedFrom', () => {
  const cases: Array<{
    name: string
    old: Dated | null
    next: Dated | null
    expected: IsoDate | null
  }> = [
    { name: 'both null', old: null, next: null, expected: null },
    {
      name: 'new row',
      old: null,
      next: row('2026-07-01', null),
      expected: '2026-07-01',
    },
    {
      name: 'removed row',
      old: row('2026-07-01', null),
      next: null,
      expected: '2026-07-01',
    },
    {
      name: 'start moved later',
      old: row('2026-06-01', null),
      next: row('2026-07-01', null),
      expected: '2026-06-01',
    },
    {
      name: 'start moved earlier',
      old: row('2026-07-01', null),
      next: row('2026-06-01', null),
      expected: '2026-06-01',
    },
    {
      name: 'same start, different content',
      old: row(start, null, 'X'),
      next: row(start, null, 'Y'),
      expected: start,
    },
    {
      name: 'same start, equal content in another key order',
      old: row(start, null, { a: 1, b: 2 }),
      next: row(start, null, { b: 2, a: 1 }),
      expected: null,
    },
    {
      name: 'shortened from open-ended',
      old: row(start, null),
      next: row(start, '2027-01-01'),
      expected: '2027-01-01',
    },
    {
      name: 'lengthened to open-ended',
      old: row(start, '2027-01-01'),
      next: row(start, null),
      expected: '2027-01-01',
    },
    {
      name: 'shortened to a later end',
      old: row(start, '2027-01-01'),
      next: row(start, '2027-03-01'),
      expected: '2027-01-01',
    },
    {
      name: 'lengthened to an earlier end',
      old: row(start, '2027-03-01'),
      next: row(start, '2027-01-01'),
      expected: '2027-01-01',
    },
    {
      name: 'identical',
      old: row(start, '2027-01-01', { a: 1 }),
      next: row(start, '2027-01-01', { a: 1 }),
      expected: null,
    },
    {
      name: 'identical and open-ended',
      old: row(start, null, [1, 2]),
      next: row(start, null, [1, 2]),
      expected: null,
    },
  ]

  it.each(cases)('$name', ({ old, next, expected }) => {
    expect(changedFrom(old, next)).toBe(expected)
  })
})

describe('jobFrom', () => {
  const today = '2026-12-06'
  const cases: Array<[string, readonly (IsoDate | null)[], IsoDate]> = [
    ['a past date and null', ['2026-07-01', null], '2026-07-01'],
    ['a future date', ['2027-01-05'], today],
    ['no dates', [], today],
    ['only nulls', [null], today],
    ['several nulls', [null, null], today],
    ['the earliest of several', ['2026-07-03', '2026-07-01', null], '2026-07-01'],
    ['today itself', [today], today],
    ['a past date', ['2025-01-01'], '2025-01-01'],
  ]

  it.each(cases)('%s', (_name, dates, expected) => {
    expect(jobFrom(dates, today)).toBe(expected)
  })

  it('is always today or earlier', () => {
    expect(jobFrom(['2027-01-05', '2028-02-02'], today)).toBe(today)
  })
})
