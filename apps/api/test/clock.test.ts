import { describe, expect, it } from 'vitest'
import {
  clockFromEnv,
  createPinnedClock,
  createSystemClock,
  isCalendarDate,
} from '../src/lib/clock.js'

describe('createPinnedClock', () => {
  it('starts on the pinned calendar date', () => {
    expect(createPinnedClock('2026-12-06').today()).toBe('2026-12-06')
  })

  it('moves when setToday is called', () => {
    const clock = createPinnedClock('2026-12-06')
    clock.setToday('2027-03-01')
    expect(clock.today()).toBe('2027-03-01')
  })

  it('rejects an impossible date', () => {
    expect(() => createPinnedClock('2027-02-30')).toThrow('Invalid calendar date: 2027-02-30')
  })

  it('rejects a string that is not a calendar date', () => {
    expect(() => createPinnedClock('nope')).toThrow('Invalid calendar date: nope')
  })

  it('validates setToday without moving the clock', () => {
    const clock = createPinnedClock('2026-12-06')
    expect(() => clock.setToday('2027-02-30')).toThrow('Invalid calendar date: 2027-02-30')
    expect(clock.today()).toBe('2026-12-06')
  })
})

describe('createSystemClock', () => {
  it('reads the calendar day in a timezone behind UTC', () => {
    const clock = createSystemClock('America/Los_Angeles', {
      now: () => new Date('2026-12-07T05:00:00Z'),
    })
    expect(clock.today()).toBe('2026-12-06')
  })

  it('reads the calendar day in a timezone ahead of UTC', () => {
    const clock = createSystemClock('Asia/Kolkata', {
      now: () => new Date('2026-12-07T05:00:00Z'),
    })
    expect(clock.today()).toBe('2026-12-07')
  })

  it('reads the calendar day in UTC', () => {
    const clock = createSystemClock('UTC', { now: () => new Date('2026-12-31T23:59:59Z') })
    expect(clock.today()).toBe('2026-12-31')
  })
})

describe('clockFromEnv', () => {
  it('defaults to the pinned demo date', () => {
    expect(clockFromEnv(undefined).today()).toBe('2026-12-06')
  })

  it('pins an explicit calendar date', () => {
    expect(clockFromEnv('2025-01-15').today()).toBe('2025-01-15')
  })

  it('uses the real system day for "real"', () => {
    const clock = clockFromEnv('real')
    expect(clock.setToday).toBeUndefined()
    expect(clock.today()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('rejects anything else', () => {
    expect(() => clockFromEnv('tomorrow')).toThrow(/FORESIGHT_TODAY/)
  })
})

describe('isCalendarDate', () => {
  const cases: Array<[string, boolean]> = [
    ['2024-02-29', true],
    ['2025-02-29', false],
    ['2026-1-01', false],
    ['2026-12-06T00:00', false],
  ]

  it.each(cases)('isCalendarDate(%s) is %s', (value, expected) => {
    expect(isCalendarDate(value)).toBe(expected)
  })
})
