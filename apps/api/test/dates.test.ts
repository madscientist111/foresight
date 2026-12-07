import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonths,
  inRange,
  isValidIsoDate,
  maxDate,
  minDate,
  tenureBoundary,
  tenureMonths,
} from '../src/lib/dates.js'

describe('addDays', () => {
  const cases: Array<[string, number, string]> = [
    ['2024-12-06', 1, '2024-12-07'],
    ['2024-01-31', 1, '2024-02-01'],
    ['2024-02-28', 1, '2024-02-29'],
    ['2023-02-28', 1, '2023-03-01'],
    ['2024-02-29', 1, '2024-03-01'],
    ['2024-12-31', 1, '2025-01-01'],
    ['2024-02-29', 0, '2024-02-29'],
    ['2024-12-31', -1, '2024-12-30'],
    ['2024-03-01', -1, '2024-02-29'],
    ['2024-03-01', -2, '2024-02-28'],
    ['2024-01-01', -1, '2023-12-31'],
  ]

  it.each(cases)('addDays(%s, %s) is %s', (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected)
  })

  it('returns a date string, not a Date object', () => {
    expect(typeof addDays('2024-01-31', 1)).toBe('string')
  })
})

describe('addMonths', () => {
  const cases: Array<[string, number, string]> = [
    ['2024-01-31', 1, '2024-02-29'],
    ['2024-01-31', 2, '2024-03-31'],
    ['2023-01-31', 1, '2023-02-28'],
    ['2024-02-29', 12, '2025-02-28'],
    ['2024-02-29', 48, '2028-02-29'],
    ['2024-03-31', 1, '2024-04-30'],
    ['2024-08-31', 6, '2025-02-28'],
    ['2024-11-15', 2, '2025-01-15'],
    ['2024-12-31', 1, '2025-01-31'],
    ['2024-12-31', 2, '2025-02-28'],
  ]

  it.each(cases)(
    'addMonths(%s, %s) is %s (clamped to the last day of the month)',
    (date, months, expected) => {
      expect(addMonths(date, months)).toBe(expected)
    },
  )

  const negativeCases: Array<[string, number, string]> = [
    ['2024-03-31', -1, '2024-02-29'],
    ['2023-03-31', -1, '2023-02-28'],
    ['2024-01-15', -1, '2023-12-15'],
    ['2024-01-31', -12, '2023-01-31'],
  ]

  it.each(negativeCases)('addMonths(%s, %s) is %s (negative n)', (date, months, expected) => {
    expect(addMonths(date, months)).toBe(expected)
  })

  it('returns the original day for n = 0', () => {
    expect(addMonths('2024-03-31', 0)).toBe('2024-03-31')
    expect(addMonths('2024-02-29', 0)).toBe('2024-02-29')
  })

  it('returns a date string, not a Date object', () => {
    expect(typeof addMonths('2024-01-31', 1)).toBe('string')
  })
})

describe('tenureMonths', () => {
  const cases: Array<[string, string, number]> = [
    ['2024-01-31', '2024-01-31', 0],
    ['2024-01-31', '2024-01-30', 0],
    ['2024-01-31', '2024-02-28', 0],
    ['2024-01-31', '2024-02-29', 1],
    ['2024-12-07', '2026-12-06', 23],
    ['2024-12-07', '2026-12-07', 24],
    ['2024-01-15', '2024-02-14', 0],
    ['2024-01-15', '2024-02-15', 1],
    ['2020-01-01', '2026-12-06', 83],
  ]

  it.each(cases)('tenureMonths(%s, %s) is %s', (hire, date, expected) => {
    expect(tenureMonths(hire, date)).toBe(expected)
  })

  it('does not go negative for a date before the hire date', () => {
    expect(tenureMonths('2024-05-01', '2024-04-30')).toBe(0)
    expect(tenureMonths('2024-05-01', '2020-01-01')).toBe(0)
  })
})

describe('tenureBoundary', () => {
  it('is the hire date itself at n = 0', () => {
    expect(tenureBoundary('2024-01-31', 0)).toBe('2024-01-31')
  })

  it('is 2024-02-29 for a 31 Jan hire and one month of tenure (R8)', () => {
    expect(tenureBoundary('2024-01-31', 1)).toBe('2024-02-29')
  })

  it('is 2026-12-07 for a 2024-12-07 hire and 24 months of tenure', () => {
    expect(tenureBoundary('2024-12-07', 24)).toBe('2026-12-07')
  })
})

describe('tenureMonths and tenureBoundary agree', () => {
  const HIRE_DATES = [
    '2023-01-28',
    '2023-01-29',
    '2023-01-30',
    '2023-01-31',
    '2024-01-29',
    '2024-01-31',
    '2024-02-29',
    '2024-03-31',
    '2024-05-31',
    '2024-08-30',
    '2024-12-31',
    '2025-06-15',
  ]
  const LAST_TENURE = 60

  it('reports n at the boundary of n months and n - 1 a day earlier', () => {
    const failures: string[] = []

    for (const hire of HIRE_DATES) {
      for (let n = 0; n <= LAST_TENURE; n += 1) {
        const boundary = tenureBoundary(hire, n)
        const tenureAtBoundary = tenureMonths(hire, boundary)
        if (tenureAtBoundary !== n) {
          failures.push(
            `${hire} + ${n} months is ${boundary}, which reports tenure ${tenureAtBoundary}`,
          )
        }

        if (n === 0) continue

        const dayBefore = addDays(boundary, -1)
        const tenureDayBefore = tenureMonths(hire, dayBefore)
        if (tenureDayBefore !== n - 1) {
          failures.push(
            `${hire} + ${n} months minus one day (${dayBefore}) reports tenure ${tenureDayBefore}, expected ${n - 1}`,
          )
        }
      }
    }

    expect(failures).toEqual([])
  })
})

describe('inRange', () => {
  const cases: Array<[string, string, string | null, boolean]> = [
    ['2024-01-01', '2024-01-01', '2024-02-01', true],
    ['2024-01-15', '2024-01-01', '2024-02-01', true],
    ['2024-02-01', '2024-01-01', '2024-02-01', false],
    ['2023-12-31', '2024-01-01', '2024-02-01', false],
    ['2024-01-01', '2024-01-01', null, true],
    ['2030-01-01', '2024-01-01', null, true],
    ['2023-12-31', '2024-01-01', null, false],
  ]

  it.each(cases)(
    'inRange(%s, %s, %s) is %s (from inclusive, to exclusive, null open)',
    (date, from, to, expected) => {
      expect(inRange(date, from, to)).toBe(expected)
    },
  )
})

describe('minDate and maxDate', () => {
  it('minDate picks the earlier date', () => {
    expect(minDate('2024-01-01', '2023-12-31')).toBe('2023-12-31')
    expect(minDate('2023-12-31', '2024-01-01')).toBe('2023-12-31')
  })

  it('maxDate picks the later date', () => {
    expect(maxDate('2024-01-01', '2023-12-31')).toBe('2024-01-01')
    expect(maxDate('2023-12-31', '2024-01-01')).toBe('2024-01-01')
  })

  it('returns the date itself when both arguments are equal', () => {
    expect(minDate('2024-01-01', '2024-01-01')).toBe('2024-01-01')
    expect(maxDate('2024-01-01', '2024-01-01')).toBe('2024-01-01')
  })
})

describe('isValidIsoDate', () => {
  const cases: Array<[string, boolean]> = [
    ['2024-02-29', true],
    ['2024-01-31', true],
    ['2023-02-29', false],
    ['2024-13-01', false],
    ['2024-1-01', false],
    ['', false],
  ]

  it.each(cases)('isValidIsoDate(%s) is %s', (value, expected) => {
    expect(isValidIsoDate(value)).toBe(expected)
  })
})

describe('invalid input', () => {
  it('addDays rejects a date that does not exist on the calendar', () => {
    expect(() => addDays('2023-02-29', 1)).toThrow(RangeError)
    expect(() => addDays('2023-02-29', 1)).toThrow('Invalid date: 2023-02-29')
  })

  it('addMonths rejects a string that is not a date', () => {
    expect(() => addMonths('nope', 1)).toThrow(RangeError)
    expect(() => addMonths('nope', 1)).toThrow('Invalid date: nope')
  })

  it('tenureMonths rejects an invalid second date', () => {
    expect(() => tenureMonths('2024-01-31', 'bad')).toThrow(RangeError)
    expect(() => tenureMonths('2024-01-31', 'bad')).toThrow('Invalid date: bad')
  })

  it('tenureMonths rejects an invalid hire date', () => {
    expect(() => tenureMonths('2024-02-30', '2024-03-01')).toThrow(RangeError)
    expect(() => tenureMonths('2024-02-30', '2024-03-01')).toThrow('Invalid date: 2024-02-30')
  })

  it('addMonths rejects a fractional month count', () => {
    expect(() => addMonths('2024-01-31', 1.5)).toThrow(RangeError)
  })

  it('addDays and tenureBoundary reject a fractional day or month count', () => {
    expect(() => addDays('2024-01-01', 1.5)).toThrow(RangeError)
    expect(() => tenureBoundary('2024-01-01', 0.5)).toThrow(RangeError)
  })
})
