import { matchRule } from './match.js'
import type {
  Candidate,
  CategoryDecision,
  Override,
  ResolveInput,
  RuleVersion,
  Step,
} from './types.js'

type Category = ResolveInput['categories'][number]

// Code-unit order (never localeCompare) so the same input gives the same picking on every machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const compareNumbers = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1)

// A missing priority ranks after every explicit number; two missing priorities tie.
const comparePriority = (a: number | null, b: number | null): number => {
  if (a === null) return b === null ? 0 : 1
  if (b === null) return -1
  return compareNumbers(a, b)
}

// The ranking of the design note. policyId and ruleVersionId only separate candidates that the
// business steps leave tied (malformed input), so the output never depends on the input array order.
export const compareCandidates = (a: Candidate, b: Candidate): number =>
  compareNumbers(b.specificity, a.specificity) ||
  comparePriority(a.priority, b.priority) ||
  compareStrings(a.validFrom, b.validFrom) ||
  compareStrings(a.ruleId, b.ruleId) ||
  compareStrings(a.policyId, b.policyId) ||
  compareStrings(a.ruleVersionId, b.ruleVersionId)

const distinct = <T>(values: readonly T[]): T[] => [...new Set(values)]

const candidateOf = (
  rule: RuleVersion,
  policyId: string,
  specificity: number,
  checks: Candidate['checks'],
): Candidate => ({
  ruleId: rule.ruleId,
  ruleName: rule.ruleName,
  ruleVersionId: rule.ruleVersionId,
  policyId,
  specificity,
  priority: rule.priority,
  validFrom: rule.validFrom,
  checks,
})

// One candidate per (matching rule, policy), grouped by category and each group in rank order.
const candidatesFor = (input: ResolveInput): Map<string, Candidate[]> => {
  const { employee, derived } = input
  if (employee === null) return new Map()

  const byCategory = new Map<string, Candidate[]>()

  for (const rule of input.rules) {
    const { matched, specificity, checks } = matchRule(rule, employee, derived)
    if (!matched) continue

    for (const { policyId, categoryId } of rule.policies) {
      const candidates = byCategory.get(categoryId) ?? []
      candidates.push(candidateOf(rule, policyId, specificity, checks))
      byCategory.set(categoryId, candidates)
    }
  }

  return new Map(
    [...byCategory].map(([categoryId, candidates]) => [
      categoryId,
      candidates.toSorted(compareCandidates),
    ]),
  )
}

const overridesByCategory = (overrides: readonly Override[]): Map<string, Override[]> => {
  const byCategory = new Map<string, Override[]>()

  for (const override of overrides) {
    const group = byCategory.get(override.categoryId) ?? []
    group.push(override)
    byCategory.set(override.categoryId, group)
  }

  return byCategory
}

// The first ranking step on which the loser falls behind the winner; tying on all of them is a
// rule-id tie (the loser only reaches this point from a lower rank).
const lostStep = (loser: Candidate, winner: Candidate): Step => {
  if (loser.specificity !== winner.specificity) return 'specificity'
  if (loser.priority !== winner.priority) return 'priority'
  if (loser.validFrom !== winner.validFrom) return 'effective_date'
  return 'rule_id'
}

const ruleVersionIdsFor = (candidates: readonly Candidate[], policyId: string): string[] =>
  distinct(
    candidates
      .filter((candidate) => candidate.policyId === policyId)
      .map((candidate) => candidate.ruleVersionId),
  )

const overridePolicies = (overrides: readonly Override[], kind: Override['kind']): string[] =>
  distinct(
    overrides.filter((override) => override.kind === kind).map((override) => override.policyId),
  )

const comparePins = (a: Override, b: Override): number =>
  compareStrings(a.overrideId, b.overrideId) || compareStrings(a.policyId, b.policyId)

// Several pins in one category should be impossible; the smallest override id keeps it deterministic.
const smallestPin = (overrides: readonly Override[]): Override | undefined => {
  const [pin] = overrides.filter((override) => override.kind === 'pin').toSorted(comparePins)
  return pin
}

const pinnedDecision = (
  categoryId: string,
  ranked: readonly Candidate[],
  pin: Override,
): CategoryDecision => ({
  categoryId,
  outcome: 'pinned',
  policies: [
    {
      policyId: pin.policyId,
      source: 'override',
      ruleVersionIds: ruleVersionIdsFor(ranked, pin.policyId),
    },
  ],
  winnerIsArbitrary: false,
  candidates: ranked.map((candidate) => ({ ...candidate, lostAt: 'pin' })),
  blocked: [],
})

const pickedDecision = (
  categoryId: string,
  winner: Candidate,
  others: readonly Candidate[],
): CategoryDecision => {
  const ranked = [winner, ...others]
  const givesWinner = (candidate: Candidate): boolean => candidate.policyId === winner.policyId
  // Only a candidate with a DIFFERENT policy lost; one that agrees with the winner is corroboration.
  const withLostAt = (candidate: Candidate): Candidate =>
    givesWinner(candidate)
      ? { ...candidate }
      : { ...candidate, lostAt: lostStep(candidate, winner) }
  const decidedBy = others.find((candidate) => !givesWinner(candidate))
  const decidedAt = decidedBy === undefined ? undefined : lostStep(decidedBy, winner)

  const decision: CategoryDecision = {
    categoryId,
    outcome: 'picked',
    policies: [
      {
        policyId: winner.policyId,
        source: 'rule',
        ruleVersionIds: ruleVersionIdsFor(ranked, winner.policyId),
      },
    ],
    winnerIsArbitrary: decidedAt === 'rule_id',
    candidates: ranked.map(withLostAt),
    blocked: [],
  }

  return decidedAt === undefined ? decision : { ...decision, decidedAt }
}

const gapDecision = (categoryId: string): CategoryDecision => ({
  categoryId,
  outcome: 'gap',
  policies: [],
  winnerIsArbitrary: false,
  candidates: [],
  blocked: [],
})

const defaultDecision = (categoryId: string, policyId: string): CategoryDecision => ({
  categoryId,
  outcome: 'default',
  policies: [{ policyId, source: 'default', ruleVersionIds: [] }],
  winnerIsArbitrary: false,
  candidates: [],
  blocked: [],
})

const fallbackDecision = (category: Category): CategoryDecision =>
  category.defaultPolicyId === null
    ? gapDecision(category.id)
    : defaultDecision(category.id, category.defaultPolicyId)

// Cardinality `one`: a pin, else the best-ranked candidate, else the category default, else a gap.
const decideOne = (
  category: Category,
  ranked: readonly Candidate[],
  overrides: readonly Override[],
): CategoryDecision => {
  const pin = smallestPin(overrides)
  if (pin !== undefined) return pinnedDecision(category.id, ranked, pin)

  const [winner, ...others] = ranked
  if (winner === undefined) return fallbackDecision(category)

  return pickedDecision(category.id, winner, others)
}

// Cardinality `many`: every given policy except the blocked ones, plus the pinned ones, which win
// over a block and always read as an override even when a rule gives the same policy.
const decideMany = (
  category: Category,
  ranked: readonly Candidate[],
  overrides: readonly Override[],
): CategoryDecision => {
  const pinnedPolicies = new Set(overridePolicies(overrides, 'pin'))
  const blocked = overridePolicies(overrides, 'block').toSorted(compareStrings)
  const blockedPolicies = new Set(blocked)

  const policies: CategoryDecision['policies'] = distinct([
    ...ranked.map((candidate) => candidate.policyId),
    ...pinnedPolicies,
  ])
    .filter((policyId) => pinnedPolicies.has(policyId) || !blockedPolicies.has(policyId))
    .toSorted(compareStrings)
    .map((policyId) => ({
      policyId,
      source: pinnedPolicies.has(policyId) ? 'override' : 'rule',
      ruleVersionIds: ruleVersionIdsFor(ranked, policyId),
    }))

  return {
    categoryId: category.id,
    outcome: policies.length > 0 ? 'all_matches' : 'none',
    policies,
    winnerIsArbitrary: false,
    candidates: ranked.map((candidate) => ({ ...candidate })),
    blocked,
  }
}

export const resolve = (input: ResolveInput): CategoryDecision[] => {
  if (input.employee === null) return []

  const candidates = candidatesFor(input)
  const overrides = overridesByCategory(input.overrides)

  return input.categories.map((category) => {
    const ranked = candidates.get(category.id) ?? []
    const inCategory = overrides.get(category.id) ?? []

    return category.cardinality === 'one'
      ? decideOne(category, ranked, inCategory)
      : decideMany(category, ranked, inCategory)
  })
}
