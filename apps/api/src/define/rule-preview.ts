import { buildInput } from '../derive/build.js'
import { withDraftRule } from '../derive/draft.js'
import type { RuleEdit } from '../derive/draft.js'
import type { CompanyContext, EmployeeTimeline } from '../derive/types.js'
import { maxDate } from '../lib/dates.js'
import type { IsoDate } from '../lib/dates.js'
import { matchRule } from '../resolver/match.js'
import { compareCandidates, resolve } from '../resolver/resolve.js'
import type { Candidate, CategoryDecision, ResolveInput } from '../resolver/types.js'
import type { FingerprintRow } from './fingerprint.js'

// One input row a preview read: the fingerprint columns plus the owner an overlap needs to name the
// rule or employee the row belongs to.
export type ReadRow = FingerprintRow & { ruleId?: string; employeeId?: string }

// That employee's current employee_versions rows (table 'employee_versions'), loaded in one batch
// for all employees.
export type PreviewEmployee = { timeline: EmployeeTimeline; versionRows: FingerprintRow[] }

export type RulePreviewInput = {
  ctx: CompanyContext // as stored
  edit: RuleEdit
  employees: readonly PreviewEmployee[] // every employee of the company
  // every current rule_versions row of the company, table 'rule_versions'; id = ruleVersionId
  ruleVersionRows: readonly (FingerprintRow & { ruleId: string })[]
  today: IsoDate
}

export type RulePreviewChange = {
  employeeId: string
  categoryId: string
  fromPolicyIds: string[]
  toPolicyIds: string[]
}

export type RuleOverlap = {
  ruleId: string
  ruleName: string
  outcome: 'wins' | 'loses' | 'tie'
  count: number
}

export type RulePreviewResult = {
  evaluatedOn: IsoDate
  matchCount: number
  changes: RulePreviewChange[]
  overlaps: RuleOverlap[]
  warnings: string[]
  rowsRead: FingerprintRow[]
}

type Outcome = RuleOverlap['outcome']
type OverlapTally = { overlap: RuleOverlap; employees: Set<string> }
type Pair = { draft: Candidate; other: Candidate }

const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const distinctSorted = (values: readonly string[]): string[] =>
  [...new Set(values)].toSorted(compareStrings)

// A new version is judged on the day it starts (or today, when it already started); an end is
// judged on the day the rule stops, which is the first day its absence can be seen.
export const evaluatedOnOf = (edit: RuleEdit, today: IsoDate): IsoDate =>
  edit.kind === 'version' ? maxDate(today, edit.draft.validFrom) : maxDate(today, edit.validTo)

const matchedBy = (input: ResolveInput, ruleId: string): boolean => {
  const employee = input.employee
  if (employee === null) return false

  return input.rules.some(
    (rule) => rule.ruleId === ruleId && matchRule(rule, employee, input.derived).matched,
  )
}

const policyIdsIn = (decisions: readonly CategoryDecision[], categoryId: string): string[] => {
  const decision = decisions.find((entry) => entry.categoryId === categoryId)

  return decision === undefined
    ? []
    : distinctSorted(decision.policies.map((policy) => policy.policyId))
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index])

const changesFor = (
  employeeId: string,
  ctx: CompanyContext,
  oldDecisions: readonly CategoryDecision[],
  newDecisions: readonly CategoryDecision[],
): RulePreviewChange[] =>
  ctx.categories.flatMap((category) => {
    const fromPolicyIds = policyIdsIn(oldDecisions, category.id)
    const toPolicyIds = policyIdsIn(newDecisions, category.id)

    return sameIds(fromPolicyIds, toPolicyIds)
      ? []
      : [{ employeeId, categoryId: category.id, fromPolicyIds, toPolicyIds }]
  })

// Only a candidate with a different policy can be beaten: agreeing with the draft corroborates it.
const outcomeOf = (draft: Candidate, other: Candidate): Outcome => {
  const tied =
    draft.specificity === other.specificity &&
    draft.priority === other.priority &&
    draft.validFrom === other.validFrom &&
    draft.policyId !== other.policyId
  if (tied) return 'tie'

  return compareCandidates(draft, other) < 0 ? 'wins' : 'loses'
}

// Every (draft candidate, other rule's candidate) pair in a `one` category: the only place where
// two rules can fight over the same decision.
const pairsIn = (
  decisions: readonly CategoryDecision[],
  oneCategoryIds: ReadonlySet<string>,
  draftRuleId: string,
): Pair[] =>
  decisions
    .filter((decision) => oneCategoryIds.has(decision.categoryId))
    .flatMap((decision) =>
      decision.candidates
        .filter((candidate) => candidate.ruleId === draftRuleId)
        .flatMap((draft) =>
          decision.candidates
            .filter((candidate) => candidate.ruleId !== draftRuleId)
            .map((other) => ({ draft, other })),
        ),
    )

const rowKey = (row: FingerprintRow): string => `${row.table}\u0000${row.id}`

const addRow = (rows: Map<string, FingerprintRow>, row: FingerprintRow): void => {
  if (!rows.has(rowKey(row))) rows.set(rowKey(row), row)
}

const overlapKey = (ruleId: string, outcome: Outcome): string => `${ruleId}\u0000${outcome}`

const warningsOf = (
  edit: RuleEdit,
  today: IsoDate,
  date: IsoDate,
  matchCount: number,
  priorityMattered: boolean,
): string[] => {
  if (edit.kind === 'end') {
    if (edit.validTo < today) return [`Rewrites assignments from ${edit.validTo}.`]
    if (edit.validTo > today) return [`Applies from ${edit.validTo}; nothing changes today.`]

    return []
  }

  const { draft } = edit
  const start =
    draft.validFrom < today
      ? [`Rewrites assignments from ${draft.validFrom}.`]
      : draft.validFrom > today
        ? [`Applies from ${draft.validFrom}; nothing changes today.`]
        : []

  return [
    ...start,
    ...(matchCount === 0 ? [`Matches nobody on ${date}.`] : []),
    ...(draft.priority !== null && !priorityMattered
      ? [
          `Priority ${draft.priority} never decides anything: no other rule of equal specificity gives a policy in the same category.`,
        ]
      : []),
  ]
}

const compareOverlaps = (a: RuleOverlap, b: RuleOverlap): number =>
  compareStrings(a.ruleName, b.ruleName) ||
  compareStrings(a.ruleId, b.ruleId) ||
  compareStrings(a.outcome, b.outcome)

const compareChanges = (a: RulePreviewChange, b: RulePreviewChange): number =>
  compareStrings(a.employeeId, b.employeeId) || compareStrings(a.categoryId, b.categoryId)

/**
 * What the edit would do, resolved against the company as it is and as it would be: how many
 * employees the draft matches on the evaluated date, whose policies change, which rules it fights
 * with, and every row that was an input (the rows the preview's fingerprint signs).
 */
export const computeRulePreview = (input: RulePreviewInput): RulePreviewResult => {
  const { ctx, edit, today } = input
  const date = evaluatedOnOf(edit, today)
  const draftCtx = withDraftRule(ctx, edit)
  const oneCategoryIds = new Set(
    ctx.categories
      .filter((category) => category.cardinality === 'one')
      .map((category) => category.id),
  )
  const ruleRowsById = new Map(input.ruleVersionRows.map((row) => [row.id, row]))
  const rowsRead = new Map<string, FingerprintRow>()
  const tallies = new Map<string, OverlapTally>()
  const changes: RulePreviewChange[] = []
  let matchCount = 0
  let priorityMattered = false

  const visit = ({ timeline, versionRows }: PreviewEmployee): void => {
    const oldIn = buildInput(ctx, timeline, date)
    // Not employed on the evaluated date: the rule cannot reach this employee either way.
    if (oldIn.employee === null) return

    const newIn = buildInput(draftCtx, timeline, date)
    const oldMatch = matchedBy(oldIn, edit.ruleId)
    const newMatch = matchedBy(newIn, edit.ruleId)
    if (!oldMatch && !newMatch) return

    for (const row of versionRows) addRow(rowsRead, row)
    if (newMatch) matchCount += 1

    const employeeId = timeline.employeeId
    const oldDecisions = resolve(oldIn)
    const newDecisions = resolve(newIn)
    changes.push(...changesFor(employeeId, ctx, oldDecisions, newDecisions))
    if (!newMatch) return

    const seen = new Set<string>()
    for (const pair of pairsIn(newDecisions, oneCategoryIds, edit.ruleId)) {
      if (pair.draft.specificity === pair.other.specificity) priorityMattered = true

      const outcome = outcomeOf(pair.draft, pair.other)
      const key = overlapKey(pair.other.ruleId, outcome)
      // One employee counts once per (other rule, outcome), however many categories they meet in.
      if (seen.has(key)) continue
      seen.add(key)

      const tally = tallies.get(key) ?? {
        overlap: {
          ruleId: pair.other.ruleId,
          ruleName: pair.other.ruleName,
          outcome,
          count: 0,
        },
        employees: new Set<string>(),
      }
      if (!tally.employees.has(employeeId)) {
        tally.employees.add(employeeId)
        tally.overlap.count += 1
      }
      tallies.set(key, tally)

      const otherRow = ruleRowsById.get(pair.other.ruleVersionId)
      if (otherRow !== undefined) addRow(rowsRead, otherRow)
    }
  }

  input.employees.forEach(visit)

  // The edited rule's own rows decide how the edit splices, whoever it matches.
  for (const row of input.ruleVersionRows) {
    if (row.ruleId === edit.ruleId) addRow(rowsRead, row)
  }

  return {
    evaluatedOn: date,
    matchCount,
    changes: changes.toSorted(compareChanges),
    overlaps: [...tallies.values()].map((tally) => tally.overlap).toSorted(compareOverlaps),
    warnings: warningsOf(edit, today, date, matchCount, priorityMattered),
    rowsRead: [...rowsRead.values()],
  }
}

/** The overlap that needs a priority before the rule can be saved, if any. */
export const firstTie = (overlaps: readonly RuleOverlap[]): RuleOverlap | undefined =>
  overlaps.find((overlap) => overlap.outcome === 'tie')
