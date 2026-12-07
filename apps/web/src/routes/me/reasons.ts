import type { CategoryView } from '@foresight/contracts'
import { winningCandidates } from '@/lib/decision'

// The one plain sentence under a category or a policy: why the employee has it, in words.

type ViewPolicy = CategoryView['policies'][number]

export const NOTHING_APPLIES = 'Nothing applies to you on this date.'

/** "From the Sales tools rule." / "Set for you by HR." / "The company default." */
export const policyReason = (view: CategoryView, policy: ViewPolicy) => {
  if (policy.source === 'override') return 'Set for you by HR.'
  if (policy.source === 'default') return 'The company default.'
  const rules = winningCandidates(view.reason)
    .filter((candidate) => candidate.policyId === policy.policyId)
    .map((candidate) => candidate.ruleName)
  const names = [...new Set(rules)]
  if (names.length === 0) return 'From a company rule.'
  return names.length === 1
    ? `From the ${names[0]} rule.`
    : `From the ${names.slice(0, -1).join(', ')} and ${names.at(-1)} rules.`
}

/** The sentence for a one-per-person category: its single policy's reason, or nothing applies. */
export const categoryReason = (view: CategoryView) => {
  const [first] = view.policies
  return first ? policyReason(view, first) : NOTHING_APPLIES
}
