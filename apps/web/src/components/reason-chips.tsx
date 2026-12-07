import type { CategoryDecision, CategoryView } from '@foresight/contracts'
import { BanIcon, PinIcon, TriangleAlertIcon } from 'lucide-react'
import { passedIncludeChecks, policyName, winningCandidates } from '@/lib/decision'
import type { Lookups } from '@/lib/lookups'
import { conditionText } from '@/lib/vocabulary'
import { Chip } from './chip'

type ReasonChipsProps =
  | { view: CategoryView; lookups?: Lookups; max?: number }
  | {
      decision: CategoryDecision
      policyNames: Record<string, string>
      lookups?: Lookups
      max?: number
    }

const fromProps = (props: ReasonChipsProps) =>
  'view' in props
    ? {
        decision: props.view.reason,
        policyNames: Object.fromEntries(
          props.view.policies.map((policy) => [policy.policyId, policy.name]),
        ),
      }
    : { decision: props.decision, policyNames: props.policyNames }

/** Why a category has its value, in words, as a wrapping row of chips. */
export const ReasonChips = (props: ReasonChipsProps) => {
  const { decision, policyNames } = fromProps(props)
  const { lookups } = props
  const max = props.max ?? 2
  const winners = winningCandidates(decision)

  const chips = decision.policies.flatMap((policy) => {
    if (policy.source === 'override') {
      return [
        <Chip key={`pin-${policy.policyId}`} tone="pin" icon={<PinIcon />}>
          Set by HR
        </Chip>,
      ]
    }
    if (policy.source === 'default') {
      return [
        <Chip key={`default-${policy.policyId}`} tone="neutral">
          Company default
        </Chip>,
      ]
    }
    const candidate = winners.find((item) => item.policyId === policy.policyId)
    if (!candidate) return []
    const conditions = passedIncludeChecks(candidate).map((check) => conditionText(check, lookups))
    const shown = conditions.slice(0, max)
    const hidden = conditions.length - shown.length
    return [
      <Chip key={`rule-${candidate.ruleId}`} tone="info">
        {candidate.ruleName}
      </Chip>,
      ...shown.map((text) => (
        <Chip key={`cond-${candidate.ruleId}-${text}`} tone="neutral" size="sm">
          {text}
        </Chip>
      )),
      ...(hidden > 0
        ? [
            <Chip key={`more-${candidate.ruleId}`} tone="neutral" size="sm">
              {`+${hidden}`}
            </Chip>,
          ]
        : []),
    ]
  })

  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-2">
      {decision.outcome === 'gap' || decision.outcome === 'none' ? (
        <Chip tone="danger">No policy</Chip>
      ) : null}
      {chips}
      {decision.winnerIsArbitrary ? (
        <Chip tone="warning" icon={<TriangleAlertIcon />}>
          Needs a priority
        </Chip>
      ) : null}
      {decision.blocked.map((policyId) => (
        <Chip key={`blocked-${policyId}`} tone="pin" icon={<BanIcon />}>
          {`Removed by HR: ${policyName(policyId, policyNames, lookups)}`}
        </Chip>
      ))}
    </span>
  )
}
