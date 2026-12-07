import { isCalendarDate } from './clock.js'

// Business dates are calendar days (YYYY-MM-DD). They compare correctly as strings, so no Date
// object ever crosses a function boundary; arithmetic uses Date.UTC internally.
export type IsoDate = string

export const isValidIsoDate = isCalendarDate

type DateParts = { year: number; month: number; day: number }

const assertInteger = (value: number, unit: 'day' | 'month'): number => {
  if (!Number.isInteger(value)) throw new RangeError(`Invalid ${unit} count: ${value}`)
  return value
}

// A strict YYYY-MM-DD calendar day can be read straight off the string; anything else is refused
// with the same message wherever it enters.
const parseDate = (value: IsoDate): DateParts => {
  if (!isCalendarDate(value)) throw new RangeError(`Invalid date: ${value}`)

  return {
    year: Number(value.slice(0, 4)),
    month: Number(value.slice(5, 7)),
    day: Number(value.slice(8, 10)),
  }
}

const pad = (value: number, width: number): string => String(value).padStart(width, '0')

const formatDate = ({ year, month, day }: DateParts): IsoDate =>
  `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`

// Day 0 of the following month is the last day of `month` (1-based), leap years included.
const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate()

export const addDays = (date: IsoDate, days: number): IsoDate => {
  const { year, month, day } = parseDate(date)
  const shifted = new Date(Date.UTC(year, month - 1, day + assertInteger(days, 'day')))

  return formatDate({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  })
}

export const addMonths = (date: IsoDate, months: number): IsoDate => {
  const { year, month, day } = parseDate(date)
  const total = year * 12 + (month - 1) + assertInteger(months, 'month')
  const targetYear = Math.floor(total / 12)
  const targetMonth = total - targetYear * 12 + 1

  // The day is always taken from the original date and clamped, so 31 Jan + 1 month is the last day
  // of February rather than 2 or 3 March.
  return formatDate({
    year: targetYear,
    month: targetMonth,
    day: Math.min(day, daysInMonth(targetYear, targetMonth)),
  })
}

export const tenureMonths = (hire: IsoDate, date: IsoDate): number => {
  const hireParts = parseDate(hire)
  const dateParts = parseDate(date)
  if (date < hire) return 0

  // Whole months between the two calendar months, stepped back at most once when the day of the
  // month has not arrived yet (2024-01-31 is 0 months in on 2024-02-28, 1 month in on 02-29).
  const months = (dateParts.year - hireParts.year) * 12 + (dateParts.month - hireParts.month)

  return Math.max(addMonths(hire, months) > date ? months - 1 : months, 0)
}

export const tenureBoundary = (hire: IsoDate, n: number): IsoDate => addMonths(hire, n)

export const minDate = (a: IsoDate, b: IsoDate): IsoDate => (a <= b ? a : b)

export const maxDate = (a: IsoDate, b: IsoDate): IsoDate => (a >= b ? a : b)

export const inRange = (date: IsoDate, from: IsoDate, to: IsoDate | null): boolean =>
  from <= date && (to === null || date < to)
