import type { Segment } from '../derive/types.js'
import type { IsoDate } from '../lib/dates.js'
import type { CategoryDecision } from '../resolver/types.js'

export type StoredAssignment = {
  id: string
  categoryId: string
  policyId: string
  source: 'rule' | 'override' | 'default'
  validFrom: IsoDate
  validTo: IsoDate | null
  reason: unknown // jsonb as read back from the database
}

export type PlannedInsert = {
  categoryId: string
  policyId: string
  source: 'rule' | 'override' | 'default'
  validFrom: IsoDate
  validTo: IsoDate | null
  reason: CategoryDecision
}

// A key that is present means "set this column"; an absent key means "leave it alone".
export type PlannedUpdate = { id: string; validTo?: IsoDate | null; reason?: CategoryDecision }

export type PlannedChange = {
  categoryId: string
  effectiveDate: IsoDate
  before: string[]
  after: string[]
}

export type EmployeePlan = {
  inserts: PlannedInsert[]
  updates: PlannedUpdate[]
  deletes: string[]
  changes: PlannedChange[]
}

export type PlanInput = {
  stored: readonly StoredAssignment[] // rows with valid_to IS NULL OR valid_to >= from
  desired: readonly Segment[] // from derive `segments(ctx, tl, from, today)`
  from: IsoDate
  today: IsoDate
}

// A row that only needs its (category, policy, source) and range: targets and stored rows both
// answer "which policy ids cover this date".
type CoverageRow = {
  categoryId: string
  policyId: string
  validFrom: IsoDate
  validTo: IsoDate | null
}

// Code-unit order (never localeCompare) keeps every sort here reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const sortedDistinct = (values: Iterable<string>): string[] =>
  [...new Set(values)].toSorted(compareStrings)

const sameStrings = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index])

// Rows of one key are identified by (category, policy, source); the separator cannot appear in a uuid.
const keyOf = (row: Pick<CoverageRow, 'categoryId' | 'policyId'> & { source: string }): string =>
  `${row.categoryId}\u0000${row.policyId}\u0000${row.source}`

// jsonb returns object keys in its own order and drops undefined values, so equality is decided on
// a canonical form: sorted keys recursively, undefined-valued keys dropped, arrays in order.
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .toSorted(([left], [right]) => compareStrings(left, right))
    const body = entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
    return `{${body.join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

const sameReason = (left: unknown, right: unknown): boolean =>
  canonicalJson(left) === canonicalJson(right)

const assertPlanWindow = (from: IsoDate, today: IsoDate, desired: readonly Segment[]): void => {
  if (from > today) throw new RangeError(`Recompute cannot start after today: ${from} > ${today}`)
  const late = desired.find((segment) => segment.validFrom > today)
  if (late !== undefined) {
    throw new RangeError(`A row cannot start after today: ${late.validFrom} > ${today}`)
  }
}

// derive may start a segment before `from` (a rule applies unchanged since an earlier date); the
// recompute window begins at `from`, so the segment is re-based there instead of being rewritten.
const clampToWindow = (desired: readonly Segment[], from: IsoDate): Segment[] =>
  desired.flatMap((segment) => {
    if (segment.validFrom >= from) return [segment]
    if (segment.validTo !== null && segment.validTo <= from) return []
    return [{ ...segment, validFrom: from }]
  })

const groupByKey = (rows: readonly StoredAssignment[]): Map<string, StoredAssignment[]> => {
  const groups = new Map<string, StoredAssignment[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [row])
    else group.push(row)
  }
  return groups
}

// The row a segment starting at `from` continues: same key, began earlier, still covers `from`.
// Rows of one policy never overlap, so at most one can qualify.
const spanningRow = (
  rows: readonly StoredAssignment[] | undefined,
  from: IsoDate,
): StoredAssignment | undefined =>
  rows?.find((row) => row.validFrom < from && (row.validTo === null || row.validTo >= from))

const toInsert = (segment: Segment): PlannedInsert => ({
  categoryId: segment.categoryId,
  policyId: segment.policyId,
  source: segment.source,
  validFrom: segment.validFrom,
  validTo: segment.validTo,
  reason: segment.reason,
})

// Only the columns that actually move are sent, so a reason-only change never touches valid_to.
const diffRow = (row: StoredAssignment, target: Segment): PlannedUpdate | undefined => {
  const endChanged = row.validTo !== target.validTo
  const reasonChanged = !sameReason(row.reason, target.reason)
  if (!endChanged && !reasonChanged) return undefined
  if (endChanged && reasonChanged) {
    return { id: row.id, validTo: target.validTo, reason: target.reason }
  }
  if (endChanged) return { id: row.id, validTo: target.validTo }
  return { id: row.id, reason: target.reason }
}

const covers = (row: CoverageRow, date: IsoDate): boolean =>
  row.validFrom <= date && (row.validTo === null || date < row.validTo)

const policiesAt = (rows: readonly CoverageRow[], date: IsoDate): string[] =>
  sortedDistinct(rows.filter((row) => covers(row, date)).map((row) => row.policyId))

// Intervals are elementary between every boundary inside the window; each one is judged by its
// first day, and only boundaries up to `today` exist, so no change row can fall after today.
const splitPoints = (rows: readonly CoverageRow[], from: IsoDate, today: IsoDate): IsoDate[] => {
  const points = new Set<IsoDate>([from])
  for (const row of rows) {
    for (const date of [row.validFrom, row.validTo]) {
      if (date !== null && date > from && date <= today) points.add(date)
    }
  }
  return [...points].toSorted(compareStrings)
}

const categoryChanges = (
  categoryId: string,
  beforeRows: readonly CoverageRow[],
  afterRows: readonly CoverageRow[],
  splits: readonly IsoDate[],
): PlannedChange[] => {
  const changes: PlannedChange[] = []
  let previous: { before: string[]; after: string[] } | null = null

  for (const effectiveDate of splits) {
    const before = policiesAt(beforeRows, effectiveDate)
    const after = policiesAt(afterRows, effectiveDate)
    const differs = !sameStrings(before, after)
    const previousDiffered = previous !== null && !sameStrings(previous.before, previous.after)
    const pairMoved =
      previous !== null &&
      (!sameStrings(previous.before, before) || !sameStrings(previous.after, after))

    // A run of intervals holding the same differing pair is one change; regaining agreement ends it,
    // so a difference that appears, moves and ends produces one row per distinct pair.
    if (differs && (!previousDiffered || pairMoved)) {
      changes.push({ categoryId, effectiveDate, before, after })
    }
    previous = { before, after }
  }

  return changes
}

const changeRows = (
  stored: readonly CoverageRow[],
  targets: readonly CoverageRow[],
  from: IsoDate,
  today: IsoDate,
): PlannedChange[] => {
  const splits = splitPoints([...stored, ...targets], from, today)
  const categories = sortedDistinct([
    ...stored.map((row) => row.categoryId),
    ...targets.map((row) => row.categoryId),
  ])

  return categories.flatMap((categoryId) =>
    categoryChanges(
      categoryId,
      stored.filter((row) => row.categoryId === categoryId),
      targets.filter((row) => row.categoryId === categoryId),
      splits,
    ),
  )
}

export const planEmployeeWrites = (input: PlanInput): EmployeePlan => {
  const { stored, from, today } = input
  assertPlanWindow(from, today, input.desired)

  const desired = clampToWindow(input.desired, from)
  const rowsByKey = groupByKey(stored)

  // Segments starting at `from` continue the row that already spans `from` under the same key: the
  // row keeps its id and start date, so a rerun moves its end and reason instead of cutting it.
  const continued = new Map<string, Segment>()
  const open: Segment[] = []
  for (const segment of desired) {
    const row =
      segment.validFrom === from ? spanningRow(rowsByKey.get(keyOf(segment)), from) : undefined
    if (row === undefined) open.push(segment)
    else continued.set(row.id, { ...segment, validFrom: row.validFrom })
  }

  // Rows that start inside the window belong to this result or disappear; rows that began before it
  // are cut at `from` instead.
  const replaced = new Map<string, Segment>()
  const matched = new Set<Segment>()
  const deletes: string[] = []
  for (const row of stored) {
    if (row.validFrom < from || continued.has(row.id)) continue
    const target = open.find(
      (segment) =>
        !matched.has(segment) &&
        segment.validFrom === row.validFrom &&
        keyOf(segment) === keyOf(row),
    )
    if (target === undefined) {
      deletes.push(row.id)
      continue
    }
    matched.add(target)
    replaced.set(row.id, target)
  }

  const updates: PlannedUpdate[] = []
  for (const row of stored) {
    const target = continued.get(row.id) ?? replaced.get(row.id)
    if (target !== undefined) {
      const update = diffRow(row, target)
      if (update !== undefined) updates.push(update)
    } else if (row.validFrom < from && (row.validTo === null || row.validTo > from)) {
      updates.push({ id: row.id, validTo: from })
    }
  }

  return {
    inserts: open.filter((segment) => !matched.has(segment)).map(toInsert),
    updates,
    deletes,
    changes: changeRows(stored, [...continued.values(), ...open], from, today),
  }
}

export const isEmptyPlan = (plan: EmployeePlan): boolean =>
  plan.inserts.length === 0 &&
  plan.updates.length === 0 &&
  plan.deletes.length === 0 &&
  plan.changes.length === 0

// derive stamps an open segment with the decision of its latest resolved date, which can be well
// before today; an open row has to explain today, so it takes today's decision when it still holds
// the same policy from the same source.
export const refreshOpenReasons = (
  desired: readonly Segment[],
  today: readonly CategoryDecision[],
): Segment[] => {
  const byCategory = new Map(today.map((decision) => [decision.categoryId, decision]))

  return desired.map((segment) => {
    if (segment.validTo !== null) return segment
    const decision = byCategory.get(segment.categoryId)
    const holds = decision?.policies.some(
      (policy) => policy.policyId === segment.policyId && policy.source === segment.source,
    )
    return decision === undefined || holds !== true ? segment : { ...segment, reason: decision }
  })
}
