import { addDays, addMonths, type IsoDate } from '../lib/dates.js'

// The pure half of the nightly run: which days it covers, and who or what has a boundary in them.
// Nothing here reads the database or a clock, so every rule below is testable on its own.

/** Both ends are inclusive: a span `2026-12-06..2026-12-08` is three days. */
export type DateSpan = { from: IsoDate; to: IsoDate }

/** Code-unit order (never localeCompare) keeps every list here reproducible on any machine. */
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

/**
 * The days the run has to account for: the day after its last run up to and including `target`.
 * A target already covered returns [] so the caller can do nothing at all.
 */
export const runDatesAfter = (last: IsoDate, target: IsoDate): IsoDate[] => {
  const dates: IsoDate[] = []
  let date = addDays(last, 1)

  while (date <= target) {
    dates.push(date)
    date = addDays(date, 1)
  }

  return dates
}

/** Whether `date` falls inside `span`; an open end (`null`) never does. */
export const isInSpan = (date: IsoDate | null, span: DateSpan): boolean =>
  date !== null && span.from <= date && date <= span.to

/**
 * The whole-month tenure thresholds the rules ask about, from the raw `values` arrays of their
 * conditions. Anything that is not a non-negative integer is not a threshold and is dropped.
 */
export const tenureThresholdsOf = (valueLists: readonly unknown[][]): number[] =>
  [
    ...new Set(
      valueLists
        .flat()
        .filter(
          (value): value is number =>
            typeof value === 'number' && Number.isInteger(value) && value >= 0,
        ),
    ),
  ].toSorted((a, b) => a - b)

// `Date.UTC` reads years 0-99 as 1900-1999, so the date maths is only safe from year 100 on. A
// window that would reach before this month is clamped to it; a hire date that early is not real.
const EARLIEST_HIRE_DATE: IsoDate = '0100-02-01'

/** Months since year 0 of the month `date` falls in. */
const monthIndexOf = (date: IsoDate): number =>
  Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1

const EARLIEST_MONTH_INDEX = monthIndexOf(EARLIEST_HIRE_DATE)

/**
 * The hire dates that could reach `months` of tenure inside `span`. Three days of slack on both
 * ends covers the month-end clamping of `addMonths` (a hire on the 31st reaches a month on the last
 * day of a shorter month), so the caller can filter exactly without missing anyone.
 *
 * `null` when the threshold reaches back before any real hire date: it names no one, and shifting a
 * date that far (a stored `tenure_months` of 30000, or 1e308) must not throw and stop the run.
 */
export const hireDateWindow = (span: DateSpan, months: number): DateSpan | null => {
  if (monthIndexOf(span.to) - months <= EARLIEST_MONTH_INDEX) return null

  return {
    from:
      monthIndexOf(span.from) - months <= EARLIEST_MONTH_INDEX
        ? EARLIEST_HIRE_DATE
        : addDays(addMonths(span.from, -months), -3),
    to: addDays(addMonths(span.to, -months), 3),
  }
}

/** Employees whose `months`-month anniversary falls inside `span`, distinct and sorted. */
export const hiresReachingTenure = (
  hires: readonly { employeeId: string; hireDate: IsoDate }[],
  months: number,
  span: DateSpan,
): string[] =>
  [
    ...new Set(
      hires
        .filter((hire) => isInSpan(addMonths(hire.hireDate, months), span))
        .map((hire) => hire.employeeId),
    ),
  ].toSorted(compareStrings)

/**
 * For each key, the earliest of its rows' `valid_from`/`valid_to` that lies inside `span`: the date
 * a job built for the key has to recompute from. Keys without a boundary in the span are absent.
 */
export const earliestBoundaryByKey = <K extends string>(
  rows: readonly { key: K; validFrom: IsoDate; validTo: IsoDate | null }[],
  span: DateSpan,
): Map<K, IsoDate> => {
  const earliest = new Map<K, IsoDate>()

  const consider = (key: K, date: IsoDate | null): void => {
    if (date === null || !isInSpan(date, span)) return

    const current = earliest.get(key)
    if (current === undefined || date < current) earliest.set(key, date)
  }

  for (const row of rows) {
    consider(row.key, row.validFrom)
    consider(row.key, row.validTo)
  }

  return earliest
}
