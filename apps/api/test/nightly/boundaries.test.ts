import { describe, expect, it } from 'vitest'
import {
  earliestBoundaryByKey,
  hireDateWindow,
  hiresReachingTenure,
  isInSpan,
  runDatesAfter,
  tenureThresholdsOf,
  type DateSpan,
} from '../../src/nightly/boundaries.js'

const span = (from: string, to: string): DateSpan => ({ from, to })

const hire = (employeeId: string, hireDate: string) => ({ employeeId, hireDate })

describe('runDatesAfter', () => {
  it('lists every day after the last run, up to and including the target', () => {
    expect(runDatesAfter('2026-12-06', '2026-12-10')).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
    ])
  })

  it('runs nothing when the target is the last run date', () => {
    expect(runDatesAfter('2026-12-06', '2026-12-06')).toEqual([])
  })

  it('runs nothing when the target is before the last run date', () => {
    expect(runDatesAfter('2026-12-10', '2026-12-06')).toEqual([])
  })

  it('crosses a month end and a year end', () => {
    expect(runDatesAfter('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ])
  })

  it('crosses a leap day', () => {
    expect(runDatesAfter('2024-02-28', '2024-03-01')).toEqual(['2024-02-29', '2024-03-01'])
  })
})

describe('isInSpan', () => {
  const days = span('2026-12-07', '2026-12-10')

  it('includes both ends', () => {
    expect(isInSpan('2026-12-07', days)).toBe(true)
    expect(isInSpan('2026-12-10', days)).toBe(true)
  })

  it('excludes the days just outside', () => {
    expect(isInSpan('2026-12-06', days)).toBe(false)
    expect(isInSpan('2026-12-11', days)).toBe(false)
  })

  it('treats a null boundary (an open end) as not in the span', () => {
    expect(isInSpan(null, days)).toBe(false)
  })
})

describe('tenureThresholdsOf', () => {
  it('keeps distinct whole months, sorted ascending, and drops everything else', () => {
    expect(tenureThresholdsOf([[24], [1, 6], [24], ['x'], [-1], [2.5]])).toEqual([1, 6, 24])
  })

  it('keeps 0 and drops nothing it should keep', () => {
    expect(tenureThresholdsOf([[0], [0, 0], [36]])).toEqual([0, 36])
  })

  it('returns nothing for conditions that carry no tenure at all', () => {
    expect(tenureThresholdsOf([])).toEqual([])
    expect(tenureThresholdsOf([[], ['24']])).toEqual([])
  })
})

describe('hireDateWindow', () => {
  it('pads a one-day span by three days on each side of the clamped month shift', () => {
    expect(hireDateWindow(span('2025-02-28', '2025-02-28'), 6)).toEqual({
      from: '2024-08-25',
      to: '2024-08-31',
    })
  })

  it('widens a whole catch-up span the same way', () => {
    expect(hireDateWindow(span('2026-12-07', '2026-12-10'), 24)).toEqual({
      from: '2024-12-04',
      to: '2024-12-13',
    })
  })

  it('handles a threshold of 0 months', () => {
    expect(hireDateWindow(span('2026-12-07', '2026-12-10'), 0)).toEqual({
      from: '2026-12-04',
      to: '2026-12-13',
    })
  })

  // docs/working-notes/exploratory-findings.md #1: a stored threshold of 30000 months reached year -474 and
  // threw a RangeError that failed every nightly run of the company.
  it.each([30000, 1e308, 2 ** 53, 2026 * 12])(
    'names no one, without throwing, for a threshold of %s months',
    (months) => {
      expect(hireDateWindow(span('2026-12-07', '2026-12-10'), months)).toBeNull()
    },
  )

  it('clamps the start of a window that reaches before year 100', () => {
    // 1926 years back from 2026 lands in 0100-12 for the end and before 0100-02 for the start.
    expect(hireDateWindow(span('2026-01-15', '2026-12-10'), 1926 * 12)).toEqual({
      from: '0100-02-01',
      to: '0100-12-13',
    })
  })

  it('still computes a 1200-month (100-year) window, the rule cap', () => {
    expect(hireDateWindow(span('2026-12-07', '2026-12-10'), 1200)).toEqual({
      from: '1926-12-04',
      to: '1926-12-13',
    })
  })
})

describe('hiresReachingTenure', () => {
  it('clamps a hire on the 31st to the last day of a short month', () => {
    const hires = [hire('jan-31', '2024-01-31')]

    // 31 Jan + 1 month is 29 Feb in a leap year, not 28 Feb and not 1 Mar.
    expect(hiresReachingTenure(hires, 1, span('2024-02-29', '2024-02-29'))).toEqual(['jan-31'])
    expect(hiresReachingTenure(hires, 1, span('2024-02-28', '2024-02-28'))).toEqual([])
    expect(hiresReachingTenure(hires, 1, span('2024-03-01', '2024-03-01'))).toEqual([])
  })

  it('picks every hire clamped onto the same boundary day', () => {
    const hires = [hire('aug-31', '2024-08-31'), hire('aug-28', '2024-08-28')]

    expect(hiresReachingTenure(hires, 6, span('2025-02-28', '2025-02-28'))).toEqual([
      'aug-28',
      'aug-31',
    ])
    expect(hiresReachingTenure(hires, 6, span('2025-03-01', '2025-03-01'))).toEqual([])
  })

  it('picks a 24-month anniversary on its exact day', () => {
    const hires = [hire('sam', '2024-12-07')]

    expect(hiresReachingTenure(hires, 24, span('2026-12-07', '2026-12-07'))).toEqual(['sam'])
    expect(hiresReachingTenure(hires, 24, span('2026-12-06', '2026-12-06'))).toEqual([])
  })

  it('picks each hire whose anniversary falls inside a multi-day span, distinct and sorted', () => {
    const hires = [
      hire('hire-2024-09-02', '2024-09-02'), // 2025-03-02: outside the span
      hire('hire-2024-09-01', '2024-09-01'), // 2025-03-01: inside
      hire('hire-2024-08-28', '2024-08-28'), // 2025-02-28: inside
      hire('hire-2024-08-27', '2024-08-27'), // 2025-02-27: inside
      hire('hire-2024-08-27', '2024-08-27'), // the same row twice must not repeat the id
    ]

    expect(hiresReachingTenure(hires, 6, span('2025-02-27', '2025-03-01'))).toEqual([
      'hire-2024-08-27',
      'hire-2024-08-28',
      'hire-2024-09-01',
    ])
  })

  it('returns nothing for no hires', () => {
    expect(hiresReachingTenure([], 24, span('2026-12-07', '2026-12-10'))).toEqual([])
  })
})

describe('earliestBoundaryByKey', () => {
  const days = span('2026-12-07', '2026-12-10')

  it('takes the earliest boundary in the span across all rows of a key', () => {
    const boundaries = earliestBoundaryByKey(
      [
        { key: 'r1', validFrom: '2026-12-08', validTo: null },
        { key: 'r1', validFrom: '2020-01-01', validTo: '2026-12-09' },
      ],
      days,
    )

    expect(boundaries.get('r1')).toBe('2026-12-08')
    expect(boundaries.size).toBe(1)
  })

  it('omits a key whose rows have nothing in the span', () => {
    const boundaries = earliestBoundaryByKey(
      [{ key: 'r2', validFrom: '2020-01-01', validTo: null }],
      days,
    )

    expect(boundaries.has('r2')).toBe(false)
    expect(boundaries.size).toBe(0)
  })

  it('keeps one entry per key, not one per row', () => {
    const boundaries = earliestBoundaryByKey(
      [
        { key: 'cat-1', validFrom: '2026-12-09', validTo: null },
        { key: 'cat-1', validFrom: '2020-01-01', validTo: '2026-12-10' },
        { key: 'cat-2', validFrom: '2026-12-07', validTo: '2026-12-08' },
      ],
      days,
    )

    expect(boundaries.size).toBe(2)
    expect(boundaries.get('cat-1')).toBe('2026-12-09')
    expect(boundaries.get('cat-2')).toBe('2026-12-07')
  })
})
