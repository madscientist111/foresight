import { canonicalJson } from './canonical-json.js'
import { minDate } from '../lib/dates.js'
import type { IsoDate } from '../lib/dates.js'

// A dated row as the write helpers see it: the range it is live for, plus whatever content makes it
// that row (an employee snapshot, a rule version, a membership, an override).
export type Dated = { validFrom: IsoDate; validTo: IsoDate | null; content: unknown }

// The earliest date on which the old and the new row disagree, so Recompute can start there.
// `validTo: null` is infinity, which is why "shortened" reports the new end and "lengthened" the old
// end: both are the first day the stored row stops matching what was asked for.
export const changedFrom = (old: Dated | null, next: Dated | null): IsoDate | null => {
  if (old === null) return next === null ? null : next.validFrom
  if (next === null) return old.validFrom

  if (old.validFrom !== next.validFrom) return minDate(old.validFrom, next.validFrom)
  if (canonicalJson(old.content) !== canonicalJson(next.content)) return old.validFrom
  if (old.validTo === next.validTo) return null

  // The ends differ, so the earlier one is the first day the ranges disagree. A null end is
  // infinity and can only be the later one here.
  if (old.validTo === null) return next.validTo === null ? null : next.validTo
  if (next.validTo === null) return old.validTo

  return minDate(old.validTo, next.validTo)
}

// The date Recompute starts from: the earliest date any write touched, but never later than today,
// because no stored row starts after today.
export const jobFrom = (dates: readonly (IsoDate | null)[], today: IsoDate): IsoDate =>
  dates.reduce<IsoDate>(
    (earliest, date) => (date !== null && date < earliest ? date : earliest),
    today,
  )
