/**
 * Pure view building for the Step 7 read API: no database, no Hono, no `new Date()`. The service
 * hands in everything it loaded, so the same arguments always answer the same body, whether the
 * call reads stored rows or resolves a future date.
 */
import { CategoryDecisionSchema } from '@foresight/contracts'
import type {
  CategoryDecision as CategoryDecisionView,
  CategoryView,
  PoliciesOnDate,
} from '@foresight/contracts'
import type { PolicyAssignment } from '../db/schema/index.js'
import { buildInput } from '../derive/build.js'
import type { CompanyContext, EmployeeTimeline } from '../derive/types.js'
import type { IsoDate } from '../lib/dates.js'
import { resolve } from '../resolver/resolve.js'
import type { CategoryDecision as ResolverCategoryDecision } from '../resolver/types.js'

export type CatalogueCategory = {
  id: string
  key: string
  name: string
  cardinality: 'one' | 'many'
}

/** Everything the company calls its categories and policies, loaded once per read. */
export type Catalogue = {
  categories: readonly CatalogueCategory[]
  policyNames: ReadonlyMap<string, string>
}

/** The stored assignment columns a view needs; the rest of the row is Recompute's business. */
export type StoredAssignment = Pick<
  PolicyAssignment,
  'id' | 'employeeId' | 'categoryId' | 'policyId' | 'source' | 'validFrom' | 'validTo' | 'reason'
>

/** A pin whose policy a rule hands out anyway: the pin no longer changes anything. */
export type StalePinRef = { overrideId: string; categoryId: string; policyId: string }

// Code-unit order (never localeCompare) keeps every sort here reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const nameOf = (policyNames: ReadonlyMap<string, string>, policyId: string): string =>
  policyNames.get(policyId) ?? policyId

/**
 * The stored `reason` jsonb is a decision the Resolver wrote. A row that no longer parses means
 * corrupt data, so the read fails loudly instead of rendering a half-understood explanation.
 */
export const parseReason = (value: unknown): CategoryDecisionView =>
  CategoryDecisionSchema.parse(value)

const emptyReason = (
  categoryId: string,
  outcome: 'gap' | 'none',
  candidates: CategoryDecisionView['candidates'],
  blocked: readonly string[],
): CategoryDecisionView => ({
  categoryId,
  outcome,
  policies: [],
  winnerIsArbitrary: false,
  candidates: [...candidates],
  blocked: [...blocked],
})

// A category with no decision at all is a gap when it must hold exactly one policy, and no match
// when it holds many: nothing was picked, and nothing was blocked.
const missingOutcome = (category: CatalogueCategory): 'gap' | 'none' =>
  category.cardinality === 'one' ? 'gap' : 'none'

const headerOf = (category: CatalogueCategory, outcome: CategoryView['outcome']) => ({
  categoryId: category.id,
  key: category.key,
  name: category.name,
  cardinality: category.cardinality,
  outcome,
})

/** A resolved (future-date) view: the Resolver's decision as it stands, with policy names. */
export const viewFromDecision = (
  category: CatalogueCategory,
  decision: ResolverCategoryDecision | undefined,
  policyNames: ReadonlyMap<string, string>,
): CategoryView => {
  if (decision === undefined) {
    const outcome = missingOutcome(category)

    return {
      ...headerOf(category, outcome),
      policies: [],
      reason: emptyReason(category.id, outcome, [], []),
    }
  }

  return {
    ...headerOf(category, decision.outcome),
    policies: decision.policies.map((policy) => ({
      policyId: policy.policyId,
      name: nameOf(policyNames, policy.policyId),
      source: policy.source,
    })),
    reason: decision,
  }
}

const policyIdSet = (policyIds: readonly string[]): string =>
  [...new Set(policyIds)].toSorted(compareStrings).join('\u0000')

const byLatestRow = (
  a: { row: StoredAssignment; reason: CategoryDecisionView },
  b: { row: StoredAssignment; reason: CategoryDecisionView },
): number => compareStrings(b.row.validFrom, a.row.validFrom) || compareStrings(b.row.id, a.row.id)

const byPolicyId = (a: StoredAssignment, b: StoredAssignment): number =>
  compareStrings(a.policyId, b.policyId) || compareStrings(a.id, b.id)

/**
 * The reason of one stored row explains the whole category. Over a `many` category each row carries
 * the same set, so the row whose reason names exactly the policies now held is the freshest
 * explanation; falling back to the latest row keeps a half-written set readable.
 */
const reasonOf = (
  rows: readonly StoredAssignment[],
): { row: StoredAssignment; reason: CategoryDecisionView } => {
  const reasoned = rows.map((row) => ({ row, reason: parseReason(row.reason) }))
  const held = policyIdSet(rows.map((row) => row.policyId))
  const matching = reasoned.filter(
    (entry) => policyIdSet(entry.reason.policies.map((policy) => policy.policyId)) === held,
  )
  const [chosen] = (matching.length > 0 ? matching : reasoned).toSorted(byLatestRow)

  if (chosen === undefined) throw new Error('a stored category always has a reason to show')

  return chosen
}

/**
 * A stored (past or today) view: the rows are what the person holds; the reason is the one Recompute
 * wrote with them. A category without rows is a gap or a no-match, explained by the live decision's
 * candidates and blocks so HR still sees why nothing was stored.
 */
export const viewFromStored = (
  category: CatalogueCategory,
  rows: readonly StoredAssignment[],
  live: ResolverCategoryDecision | undefined,
  policyNames: ReadonlyMap<string, string>,
): CategoryView => {
  if (rows.length === 0) {
    const outcome = missingOutcome(category)

    return {
      ...headerOf(category, outcome),
      policies: [],
      reason: emptyReason(category.id, outcome, live?.candidates ?? [], live?.blocked ?? []),
    }
  }

  const { reason } = reasonOf(rows)

  return {
    ...headerOf(category, reason.outcome),
    policies: rows.toSorted(byPolicyId).map((row) => ({
      policyId: row.policyId,
      name: nameOf(policyNames, row.policyId),
      source: row.source,
      validFrom: row.validFrom,
      validTo: row.validTo,
    })),
    reason,
  }
}

const selectedCategories = (
  catalogue: Catalogue,
  categoryIds: ReadonlySet<string> | undefined,
): CatalogueCategory[] =>
  catalogue.categories
    .filter((category) => categoryIds === undefined || categoryIds.has(category.id))
    .map((category) => ({ ...category }))

const decisionsByCategory = (
  input: ReturnType<typeof buildInput>,
): Map<string, ResolverCategoryDecision> =>
  new Map(resolve(input).map((decision) => [decision.categoryId, decision]))

const rowsByCategory = (stored: readonly StoredAssignment[]): Map<string, StoredAssignment[]> => {
  const grouped = new Map<string, StoredAssignment[]>()

  for (const row of stored) {
    const group = grouped.get(row.categoryId)
    if (group === undefined) grouped.set(row.categoryId, [row])
    else group.push(row)
  }

  return grouped
}

const resolvedViews = (
  categories: readonly CatalogueCategory[],
  input: ReturnType<typeof buildInput>,
  policyNames: ReadonlyMap<string, string>,
): CategoryView[] => {
  const decisions = decisionsByCategory(input)

  return categories.map((category) =>
    viewFromDecision(category, decisions.get(category.id), policyNames),
  )
}

// The live decisions are only needed when some category stored no row: one resolve per employee,
// never one per category.
const storedViews = (
  categories: readonly CatalogueCategory[],
  stored: readonly StoredAssignment[],
  input: ReturnType<typeof buildInput>,
  policyNames: ReadonlyMap<string, string>,
): CategoryView[] => {
  const rows = rowsByCategory(stored)
  const needsLive = categories.some((category) => (rows.get(category.id) ?? []).length === 0)
  const live = needsLive ? decisionsByCategory(input) : new Map<string, ResolverCategoryDecision>()

  return categories.map((category) =>
    viewFromStored(category, rows.get(category.id) ?? [], live.get(category.id), policyNames),
  )
}

/**
 * The name of every policy id a set of views mentions — held, picked, candidates and blocks — so a
 * reader who cannot list policies (an employee) can still print "Removed by HR: Figma". Keys are in
 * code-unit order so the same views always serialise to the same body.
 */
export const policyNamesIn = (
  views: readonly CategoryView[],
  policyNames: ReadonlyMap<string, string>,
): Record<string, string> => {
  const ids = views.flatMap((view) => [
    ...view.policies.map((policy) => policy.policyId),
    ...view.reason.policies.map((policy) => policy.policyId),
    ...view.reason.candidates.map((candidate) => candidate.policyId),
    ...view.reason.blocked,
  ])

  return Object.fromEntries(
    [...new Set(ids)].toSorted(compareStrings).map((id) => [id, nameOf(policyNames, id)]),
  )
}

/**
 * One employee's policies on one date. Up to today the stored rows are the answer Recompute wrote;
 * after today nothing is stored yet, so the pure Resolver answers instead.
 */
export const buildPoliciesOnDate = (args: {
  date: IsoDate
  today: IsoDate
  employeeId: string
  catalogue: Catalogue
  ctx: CompanyContext
  timeline: EmployeeTimeline
  stored: readonly StoredAssignment[]
  categoryIds?: ReadonlySet<string>
}): PoliciesOnDate => {
  const { date, today, employeeId, catalogue, ctx, timeline, stored, categoryIds } = args
  const computed = date <= today ? 'stored' : 'resolved'
  const input = buildInput(ctx, timeline, date)

  if (input.employee === null) {
    return { date, employeeId, employed: false, computed, categories: [], policyNames: {} }
  }

  const categories = selectedCategories(catalogue, categoryIds)
  const views =
    computed === 'resolved'
      ? resolvedViews(categories, input, catalogue.policyNames)
      : storedViews(categories, stored, input, catalogue.policyNames)

  return {
    date,
    employeeId,
    employed: true,
    computed,
    categories: views,
    policyNames: policyNamesIn(views, catalogue.policyNames),
  }
}

const categoryRanks = (ctx: CompanyContext): Map<string, number> =>
  new Map(ctx.categories.map((category, index) => [category.id, index]))

const rankOf = (ranks: Map<string, number>, categoryId: string): number =>
  ranks.get(categoryId) ?? Number.MAX_SAFE_INTEGER

/**
 * Pins that no longer decide anything: with every pin removed the Resolver would hand the same
 * policy out as a rule, so the pin is dead weight HR should retire. A block is never listed.
 */
export const stalePins = (
  ctx: CompanyContext,
  timeline: EmployeeTimeline,
  date: IsoDate,
): StalePinRef[] => {
  const input = buildInput(ctx, timeline, date)
  if (input.employee === null) return []

  const pins = input.overrides.filter((override) => override.kind === 'pin')
  if (pins.length === 0) return []

  const unpinned = {
    ...input,
    overrides: input.overrides.filter((override) => override.kind === 'block'),
  }
  const decisions = resolve(unpinned)
  const ranks = categoryRanks(ctx)

  return pins
    .flatMap((pin): StalePinRef[] => {
      const decision = decisions.find((entry) => entry.categoryId === pin.categoryId)
      const given = decision?.policies.some(
        (policy) => policy.policyId === pin.policyId && policy.source === 'rule',
      )

      return given === true
        ? [{ overrideId: pin.overrideId, categoryId: pin.categoryId, policyId: pin.policyId }]
        : []
    })
    .toSorted(
      (a, b) =>
        rankOf(ranks, a.categoryId) - rankOf(ranks, b.categoryId) ||
        compareStrings(a.policyId, b.policyId) ||
        compareStrings(a.overrideId, b.overrideId),
    )
}
