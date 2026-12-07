import type { IsoDate } from '../lib/dates.js'
import { boundaryDates, policySetByDate } from './build.js'
import type { CompanyContext, EmployeeTimeline } from './types.js'

/** One category whose policy set differs between the two timelines on `date`. */
export type TimelineChange = {
  categoryId: string
  date: IsoDate
  fromPolicyIds: string[]
  toPolicyIds: string[]
}

type Pair = { fromPolicyIds: string[]; toPolicyIds: string[] }

// Code-unit order; ISO dates sort correctly as strings.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

// The dates a diff has to look at: `from` plus every boundary of either timeline inside the window.
// boundaryDates already returns nothing for an inverted window, so `from` is always checked alone.
const checkedDates = (
  ctx: CompanyContext,
  oldTl: EmployeeTimeline,
  newTl: EmployeeTimeline,
  from: IsoDate,
  to: IsoDate,
): IsoDate[] =>
  [
    ...new Set([
      from,
      ...boundaryDates(ctx, oldTl, from, to),
      ...boundaryDates(ctx, newTl, from, to),
    ]),
  ].toSorted(compareStrings)

// The policy sets of one timeline on one date, keyed by category. policySetByDate with from = to
// resolves exactly one date, which keeps this module reading the same sets the stored segments do.
const setsOn = (
  ctx: CompanyContext,
  tl: EmployeeTimeline,
  date: IsoDate,
): Map<string, string[]> => {
  const [resolved] = policySetByDate(ctx, tl, date, date)

  return new Map(
    (resolved?.categories ?? []).map(({ categoryId, policyIds }) => [categoryId, policyIds]),
  )
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index])

const samePair = (a: Pair, b: Pair): boolean =>
  sameSet(a.fromPolicyIds, b.fromPolicyIds) && sameSet(a.toPolicyIds, b.toPolicyIds)

/**
 * What changed between the old and the new timeline, per category, over `[from, to]`. A run of
 * consecutive dates with the same difference is reported once, at the date it started, so a rule
 * change that lands on a department change does not double the rows.
 */
export const diffTimelines = (
  ctx: CompanyContext,
  oldTl: EmployeeTimeline,
  newTl: EmployeeTimeline,
  from: IsoDate,
  to: IsoDate,
): TimelineChange[] => {
  const changes: TimelineChange[] = []
  const previous = new Map<string, Pair>()

  for (const date of checkedDates(ctx, oldTl, newTl, from, to)) {
    const oldSets = setsOn(ctx, oldTl, date)
    const newSets = setsOn(ctx, newTl, date)

    for (const category of ctx.categories) {
      const pair: Pair = {
        fromPolicyIds: oldSets.get(category.id) ?? [],
        toPolicyIds: newSets.get(category.id) ?? [],
      }
      const before = previous.get(category.id)
      const differs = !sameSet(pair.fromPolicyIds, pair.toPolicyIds)
      // A run of equal differences starts on the first checked date or when the pair itself moves.
      if (differs && (before === undefined || !samePair(before, pair))) {
        changes.push({
          categoryId: category.id,
          date,
          fromPolicyIds: pair.fromPolicyIds,
          toPolicyIds: pair.toPolicyIds,
        })
      }
      previous.set(category.id, pair)
    }
  }

  return changes
}
