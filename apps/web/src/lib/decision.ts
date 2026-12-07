import type { Candidate, CategoryDecision } from '@foresight/contracts'
import type { Lookups } from './lookups'

// Pure helpers that read a CategoryDecision for the "Why?" views. They never re-decide anything;
// they only find, in what the Resolver returned, the pieces a chip or a step shows.

export const policyName = (
  policyId: string,
  policyNames: Record<string, string>,
  lookups?: Lookups,
) => policyNames[policyId] ?? lookups?.policies.get(policyId)?.name ?? 'A policy'

/** The candidates that won: no `lostAt` and their policy is among the decision's policies. */
export const winningCandidates = (decision: CategoryDecision): Candidate[] => {
  const won = new Set(
    decision.policies.filter((policy) => policy.source === 'rule').map((policy) => policy.policyId),
  )
  return decision.candidates.filter(
    (candidate) => candidate.lostAt === undefined && won.has(candidate.policyId),
  )
}

/** The include conditions a candidate passed: the reason it matched. */
export const passedIncludeChecks = (candidate: Candidate) =>
  candidate.checks.filter((check) => check.groupKind === 'include' && check.passed)
