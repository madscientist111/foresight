// Business dates are calendar days in the company timezone. Everything that needs "today" reads it
// from an injected Clock; nothing calls new Date() for a business date anywhere else.

export type Clock = { today: () => string; now: () => Date; setToday?: (date: string) => void }

export type PinnedClock = Clock & { setToday: (date: string) => void }

export const DEFAULT_TODAY = '2026-12-06'

export const DEFAULT_TIMEZONE = 'America/Los_Angeles'

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

// Strict YYYY-MM-DD that also has to be a real calendar day (2026-02-30 is not).
export const isCalendarDate = (value: string): boolean => {
  const match = DATE_PATTERN.exec(value)
  if (!match) return false

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))

  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

const assertCalendarDate = (value: string): string => {
  if (!isCalendarDate(value)) throw new Error(`Invalid calendar date: ${value}`)
  return value
}

export const createPinnedClock = (today: string, opts: { now?: () => Date } = {}): PinnedClock => {
  const now = opts.now ?? (() => new Date())
  let current = assertCalendarDate(today)

  return {
    today: () => current,
    now,
    setToday: (date) => {
      current = assertCalendarDate(date)
    },
  }
}

const partValue = (parts: Intl.DateTimeFormatPart[], type: 'year' | 'month' | 'day'): string =>
  parts.find((part) => part.type === type)?.value ?? ''

// today() is the calendar day of the real instant in `timezone`; now() stays a real instant.
export const createSystemClock = (timezone: string, opts: { now?: () => Date } = {}): Clock => {
  const now = opts.now ?? (() => new Date())
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })

  const today = (): string => {
    const parts = formatter.formatToParts(now())
    return `${partValue(parts, 'year')}-${partValue(parts, 'month')}-${partValue(parts, 'day')}`
  }

  return { today, now }
}

// undefined or '' -> pinned demo date, 'real' -> system clock, YYYY-MM-DD -> pinned clock.
export const clockFromEnv = (
  value: string | undefined,
  timezone: string = DEFAULT_TIMEZONE,
): Clock => {
  if (value === undefined || value === '') return createPinnedClock(DEFAULT_TODAY)
  if (value === 'real') return createSystemClock(timezone)
  if (isCalendarDate(value)) return createPinnedClock(value)

  throw new Error(`FORESIGHT_TODAY must be unset, "real" or YYYY-MM-DD; got "${value}"`)
}

/**
 * The calendar day (YYYY-MM-DD) of `instant` in `timezone`, read the same way as `createSystemClock`
 * but for a caller that holds one instant and a timezone it did not build the clock with.
 */
export const calendarDateIn = (instant: Date, timezone: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant)

  return `${partValue(parts, 'year')}-${partValue(parts, 'month')}-${partValue(parts, 'day')}`
}
