import { inRange, tenureBoundary, tenureMonths } from '../lib/dates.js'
import type { IsoDate } from '../lib/dates.js'
import { resolve } from '../resolver/resolve.js'
import type {
  CategoryDecision,
  ConditionValue,
  EmployeeSnapshot,
  Override,
  ResolveInput,
  RuleVersion,
} from '../resolver/types.js'
import type {
  CompanyContext,
  EmployeeTimeline,
  PolicySetsAtDate,
  Segment,
  TimelineVersion,
} from './types.js'

type DateRange = { validFrom: IsoDate; validTo: IsoDate | null }
type ResolvedDate = { date: IsoDate; decisions: CategoryDecision[] }
type SegmentKey = Pick<Segment, 'categoryId' | 'policyId' | 'source'>
type OpenSegment = SegmentKey & { validFrom: IsoDate; reason: CategoryDecision }

// Code-unit order (never localeCompare) keeps every sort here reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const compareNumbers = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1)

const distinctSorted = (values: readonly string[]): string[] =>
  [...new Set(values)].toSorted(compareStrings)

const inRangeOn =
  (date: IsoDate) =>
  (range: DateRange): boolean =>
    inRange(date, range.validFrom, range.validTo)

// Overlapping history (malformed input) resolves to the row that started last, so the result never
// depends on the order rows arrived in.
const latestStarting = <T extends DateRange>(ranges: readonly T[]): T | null =>
  ranges.reduce<T | null>(
    (best, range) => (best === null || range.validFrom > best.validFrom ? range : best),
    null,
  )

const versionOn = (tl: EmployeeTimeline, date: IsoDate): TimelineVersion | null =>
  latestStarting(tl.versions.filter(inRangeOn(date)))

// The snapshot is a plain ResolveInput value: version bookkeeping (ids, dates) stays in derive.
const snapshotOf = (version: TimelineVersion): EmployeeSnapshot => ({
  employeeId: version.employeeId,
  employmentType: version.employmentType,
  payType: version.payType,
  country: version.country,
  state: version.state,
  departmentId: version.departmentId,
  workLocationId: version.workLocationId,
  positionType: version.positionType,
  positionLevel: version.positionLevel,
  workMode: version.workMode,
  managerId: version.managerId,
  hireDate: version.hireDate,
})

const derivedOn = (
  tl: EmployeeTimeline,
  version: TimelineVersion | null,
  date: IsoDate,
): ResolveInput['derived'] => {
  if (version === null) return { managesAnyone: false, tenureMonths: 0, groupIds: [] }

  const groupIds = distinctSorted(
    tl.memberships.filter(inRangeOn(date)).map((membership) => membership.groupId),
  )

  return {
    managesAnyone: tl.reportRanges.some(inRangeOn(date)),
    tenureMonths: tenureMonths(version.hireDate, date),
    groupIds,
  }
}

const byRuleIdThenVersion = (a: RuleVersion, b: RuleVersion): number =>
  compareStrings(a.ruleId, b.ruleId) || compareStrings(a.ruleVersionId, b.ruleVersionId)

const rulesOn = (ctx: CompanyContext, date: IsoDate): RuleVersion[] =>
  ctx.ruleVersions.filter(inRangeOn(date)).toSorted(byRuleIdThenVersion)

const byOverrideId = (a: Override, b: Override): number =>
  compareStrings(a.overrideId, b.overrideId) ||
  compareStrings(a.policyId, b.policyId) ||
  compareStrings(a.kind, b.kind)

// Overrides reach the resolver stripped of their date range: only the active ones matter there.
const overridesOn = (tl: EmployeeTimeline, date: IsoDate): Override[] =>
  tl.overrides
    .filter(inRangeOn(date))
    .map(({ overrideId, kind, policyId, categoryId }) => ({
      overrideId,
      kind,
      policyId,
      categoryId,
    }))
    .toSorted(byOverrideId)

const byNewestThenPolicy = (
  a: CompanyContext['defaults'][number],
  b: CompanyContext['defaults'][number],
): number => compareStrings(b.validFrom, a.validFrom) || compareStrings(a.policyId, b.policyId)

const defaultOn = (ctx: CompanyContext, categoryId: string, date: IsoDate): string | null => {
  const live = ctx.defaults.filter(
    (entry) => entry.categoryId === categoryId && inRange(date, entry.validFrom, entry.validTo),
  )
  const [newest] = live.toSorted(byNewestThenPolicy)

  return newest === undefined ? null : newest.policyId
}

const categoriesOn = (ctx: CompanyContext, date: IsoDate): ResolveInput['categories'] =>
  ctx.categories.map((category) => ({
    id: category.id,
    cardinality: category.cardinality,
    defaultPolicyId: defaultOn(ctx, category.id, date),
  }))

const tenureValues = (ctx: CompanyContext): ConditionValue[] =>
  ctx.ruleVersions.flatMap((rule) =>
    rule.groups.flatMap((group) =>
      group.conditions
        .filter((condition) => condition.field === 'tenure_months')
        .flatMap((condition) => condition.values),
    ),
  )

// Validation only admits whole months >= 0; anything else could not be an anniversary anyway.
const isMonthCount = (value: ConditionValue): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const distinctNumbers = (values: readonly number[]): number[] =>
  [...new Set(values)].toSorted(compareNumbers)

// Every tenure threshold any rule version tests, whatever the operator or the group kind: a rule
// can start or stop matching on each of these anniversaries.
const tenureThresholds = (ctx: CompanyContext): number[] =>
  distinctNumbers(tenureValues(ctx).filter(isMonthCount))

const rangeDates = (ranges: readonly DateRange[]): IsoDate[] =>
  ranges.flatMap(({ validFrom, validTo }) =>
    validTo === null ? [validFrom] : [validFrom, validTo],
  )

const tenureDates = (tl: EmployeeTimeline, thresholds: readonly number[]): IsoDate[] => {
  const hireDates = new Set(tl.versions.map((version) => version.hireDate))

  return [...hireDates].flatMap((hireDate) =>
    thresholds.map((months) => tenureBoundary(hireDate, months)),
  )
}

const segmentKey = ({ categoryId, policyId, source }: SegmentKey): string =>
  `${categoryId}\u0000${policyId}\u0000${source}`

const heldKeys = (decisions: readonly CategoryDecision[]): Set<string> =>
  new Set(
    decisions.flatMap((decision) =>
      decision.policies.map((policy) =>
        segmentKey({
          categoryId: decision.categoryId,
          policyId: policy.policyId,
          source: policy.source,
        }),
      ),
    ),
  )

const categoryRanks = (ctx: CompanyContext): Map<string, number> =>
  new Map(ctx.categories.map((category, index) => [category.id, index]))

const rankOf = (ranks: Map<string, number>, categoryId: string): number =>
  ranks.get(categoryId) ?? Number.MAX_SAFE_INTEGER

// Segment rows read in the order the company lists its categories, then per policy over time.
const segmentOrder =
  (ranks: Map<string, number>) =>
  (a: Segment, b: Segment): number =>
    compareNumbers(rankOf(ranks, a.categoryId), rankOf(ranks, b.categoryId)) ||
    compareStrings(a.policyId, b.policyId) ||
    compareStrings(a.validFrom, b.validFrom)

const policiesIn = (
  decisions: readonly CategoryDecision[],
  categoryId: string,
): CategoryDecision['policies'] => {
  const decision = decisions.find((entry) => entry.categoryId === categoryId)

  return decision === undefined ? [] : decision.policies
}

export const buildInput = (
  ctx: CompanyContext,
  tl: EmployeeTimeline,
  date: IsoDate,
): ResolveInput => {
  const version = versionOn(tl, date)

  return {
    date,
    employee: version === null ? null : snapshotOf(version),
    derived: derivedOn(tl, version, date),
    rules: rulesOn(ctx, date),
    overrides: overridesOn(tl, date),
    categories: categoriesOn(ctx, date),
  }
}

// `from` is where the caller starts resolving, so it is never a boundary; every date returned lies
// in (from, to] and any change inside that window must appear here.
export const boundaryDates = (
  ctx: CompanyContext,
  tl: EmployeeTimeline,
  from: IsoDate,
  to: IsoDate,
): IsoDate[] => {
  if (from >= to) return []

  const candidates = [
    ...rangeDates(tl.versions),
    ...rangeDates(tl.memberships),
    ...rangeDates(tl.overrides),
    ...rangeDates(tl.reportRanges),
    ...rangeDates(ctx.ruleVersions),
    ...rangeDates(ctx.defaults),
    ...tenureDates(tl, tenureThresholds(ctx)),
  ]

  return distinctSorted(candidates.filter((date) => from < date && date <= to))
}

export const resolveAt = (
  ctx: CompanyContext,
  tl: EmployeeTimeline,
  date: IsoDate,
): CategoryDecision[] => resolve(buildInput(ctx, tl, date))

// The dates every reader resolves on: `from` plus each boundary up to `to` (just `from` when the
// window is empty or inverted). Segments and change rows must share them or they disagree.
const resolvedDates = (
  ctx: CompanyContext,
  tl: EmployeeTimeline,
  from: IsoDate,
  to: IsoDate,
): ResolvedDate[] =>
  [from, ...boundaryDates(ctx, tl, from, to)].map((date) => ({
    date,
    decisions: resolveAt(ctx, tl, date),
  }))

// Neighbouring dates that hold the same (category, policy, source) merge into one segment; the last
// one is open-ended. `reason` is the decision of the segment's latest resolved date.
export const segments = (
  ctx: CompanyContext,
  tl: EmployeeTimeline,
  from: IsoDate,
  to: IsoDate,
): Segment[] => {
  const open = new Map<string, OpenSegment>()
  const finished: Segment[] = []

  for (const { date, decisions } of resolvedDates(ctx, tl, from, to)) {
    const held = heldKeys(decisions)
    const dropped = [...open].filter(([key]) => !held.has(key))

    for (const [key, segment] of dropped) {
      // The reason was refreshed on every date the segment was held, so it is the decision of the
      // last date before the segment closed.
      finished.push({ ...segment, validTo: date })
      open.delete(key)
    }

    for (const decision of decisions) {
      for (const policy of decision.policies) {
        const key = segmentKey({
          categoryId: decision.categoryId,
          policyId: policy.policyId,
          source: policy.source,
        })
        const existing = open.get(key)
        // A held key keeps its validFrom but takes the current decision, so the reason of a row that
        // is still open explains today, not the day the row started.
        open.set(
          key,
          existing === undefined
            ? {
                categoryId: decision.categoryId,
                policyId: policy.policyId,
                source: policy.source,
                validFrom: date,
                reason: decision,
              }
            : { ...existing, reason: decision },
        )
      }
    }
  }

  const openEnded: Segment[] = [...open.values()].map((segment) => ({ ...segment, validTo: null }))

  return [...finished, ...openEnded].toSorted(segmentOrder(categoryRanks(ctx)))
}

export const policySetByDate = (
  ctx: CompanyContext,
  tl: EmployeeTimeline,
  from: IsoDate,
  to: IsoDate,
): PolicySetsAtDate[] =>
  resolvedDates(ctx, tl, from, to).map(({ date, decisions }) => ({
    date,
    categories: ctx.categories.map((category) => ({
      categoryId: category.id,
      policyIds: distinctSorted(
        policiesIn(decisions, category.id).map((policy) => policy.policyId),
      ),
    })),
  }))

export type { Segment, PolicySetsAtDate } from './types.js'
