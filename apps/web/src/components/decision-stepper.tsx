import type { ReactNode } from 'react'
import type { Candidate, Cardinality, CategoryDecision, Step } from '@foresight/contracts'
import { BanIcon, PinIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { passedIncludeChecks, policyName, winningCandidates } from '@/lib/decision'
import { formatDate, plural } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { cn } from '@/lib/utils'
import { conditionText, stepLabel } from '@/lib/vocabulary'
import { Chip } from './chip'
import { PolicyChip } from './policy-chip'

type DecisionStepperProps = {
  decision: CategoryDecision
  cardinality: Cardinality
  policyNames: Record<string, string>
  lookups?: Lookups
}

// design.md section 6: the resolution order as numbered steps. The stepper only reads the
// decision the Resolver returned; it never re-decides.

type StepKey = 'pinned' | 'blocked' | 'matching' | Step | 'default' | 'gap'

const NUMBER: Record<StepKey, string> = {
  pinned: '1',
  blocked: '2',
  matching: '3',
  specificity: '4',
  priority: '5',
  effective_date: '6',
  rule_id: '7',
  default: '8',
  gap: '',
}

const TITLE: Record<StepKey, string> = {
  pinned: 'Set by HR',
  blocked: 'Removed by HR',
  matching: 'Matching rules',
  specificity: stepLabel('specificity'),
  priority: stepLabel('priority'),
  effective_date: stepLabel('effective_date'),
  rule_id: stepLabel('rule_id'),
  default: 'Company default',
  gap: 'No policy',
}

const TIE_BREAKS: Step[] = ['specificity', 'priority', 'effective_date', 'rule_id']

const decidingStep = (decision: CategoryDecision): StepKey => {
  switch (decision.outcome) {
    case 'pinned':
      return 'pinned'
    case 'all_matches':
      return 'matching'
    case 'picked':
      return decision.decidedAt ?? 'matching'
    case 'default':
      return 'default'
    case 'gap':
    case 'none':
      return 'gap'
  }
}

const ladderFor = (decision: CategoryDecision, cardinality: Cardinality): StepKey[] => {
  const blocked: StepKey[] = decision.blocked.length > 0 ? ['blocked'] : []
  const noPolicy: StepKey[] =
    decision.outcome === 'gap' || decision.outcome === 'none' ? ['gap'] : []
  if (cardinality === 'many') return [...blocked, 'matching', ...noPolicy]
  return ['pinned', ...blocked, 'matching', ...TIE_BREAKS, 'default', ...noPolicy]
}

const stepMeta = (step: Step, candidate: Candidate) => {
  switch (step) {
    case 'specificity':
      return plural(candidate.specificity, 'condition', 'conditions')
    case 'priority':
      return candidate.priority === null ? 'No priority' : `Priority ${candidate.priority}`
    case 'effective_date':
      return `since ${formatDate(candidate.validFrom)}`
    case 'rule_id':
      return null
  }
}

type CandidateCardProps = {
  candidate: Candidate
  winner: boolean
  meta?: string | null
  policyNames: Record<string, string>
  lookups?: Lookups
}

const CandidateCard = ({ candidate, winner, meta, policyNames, lookups }: CandidateCardProps) => (
  <div
    className={cn(
      'flex min-w-0 flex-col gap-2 rounded-lg bg-card p-3',
      winner ? 'border-2 border-success bg-success-soft' : 'border',
    )}
  >
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 font-medium break-words">{candidate.ruleName}</span>
      <PolicyChip name={policyName(candidate.policyId, policyNames, lookups)} size="sm" />
      {meta ? <span className="text-[13px] text-muted-foreground">{meta}</span> : null}
      {winner ? (
        <Chip tone="success" size="sm">
          Wins
        </Chip>
      ) : null}
    </div>
    {passedIncludeChecks(candidate).length > 0 ? (
      <div className="flex flex-wrap gap-1.5">
        {passedIncludeChecks(candidate).map((check) => (
          <Chip
            key={`${check.groupIndex}-${check.field}-${check.operator}`}
            tone="neutral"
            shape="square"
            size="sm"
          >
            {conditionText(check, lookups)}
          </Chip>
        ))}
      </div>
    ) : null}
  </div>
)

type StepState = 'before' | 'deciding' | 'after' | 'aside'

const StatusChip = ({
  state,
  arbitrary,
  step,
  matchCount,
}: {
  state: StepState
  arbitrary: boolean
  step: StepKey
  matchCount: number
}) => {
  if (state === 'deciding') {
    if (step === 'gap') return <Chip tone="danger">No policy</Chip>
    return arbitrary ? (
      <Chip tone="warning" icon={<TriangleAlertIcon />}>
        Needs a priority
      </Chip>
    ) : (
      <Chip tone="success">Decided here</Chip>
    )
  }
  if (state === 'after') return <Chip tone="neutral">Not needed</Chip>
  if (state === 'aside') return null
  if (step === 'matching' && matchCount > 1) {
    return <Chip tone="neutral">{`${matchCount} rules match`}</Chip>
  }
  return <Chip tone="neutral">No</Chip>
}

/** The "Why?" ladder for one category on one date. */
export const DecisionStepper = ({
  decision,
  cardinality,
  policyNames,
  lookups,
}: DecisionStepperProps) => {
  const ladder = ladderFor(decision, cardinality)
  const deciding = decidingStep(decision)
  const decidingIndex = ladder.indexOf(deciding)
  const winners = winningCandidates(decision)
  const matchCount = decision.candidates.filter((candidate) => candidate.lostAt !== 'pin').length
  const isWinner = (candidate: Candidate) => winners.includes(candidate)
  const card = (candidate: Candidate, meta?: string | null) => (
    <CandidateCard
      key={`${candidate.ruleVersionId}-${candidate.policyId}`}
      candidate={candidate}
      winner={isWinner(candidate)}
      meta={meta}
      policyNames={policyNames}
      lookups={lookups}
    />
  )

  const bodyFor = (step: StepKey): ReactNode => {
    switch (step) {
      case 'pinned': {
        const pinned = decision.policies.filter((policy) => policy.source === 'override')
        const overruled = decision.candidates.filter((candidate) => candidate.lostAt === 'pin')
        if (pinned.length === 0 && overruled.length === 0) return null
        return (
          <>
            {pinned.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {pinned.map((policy) => (
                  <PolicyChip
                    key={policy.policyId}
                    name={policyName(policy.policyId, policyNames, lookups)}
                    source="override"
                  />
                ))}
              </div>
            ) : null}
            {overruled.length > 0 ? (
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                  {stepLabel('pin')}
                </span>
                {overruled.map((candidate) => card(candidate))}
              </div>
            ) : null}
          </>
        )
      }
      case 'blocked':
        return (
          <div className="flex flex-wrap gap-2">
            {decision.blocked.map((policyId) => (
              <Chip key={policyId} tone="pin" icon={<BanIcon />}>
                {`Removed: ${policyName(policyId, policyNames, lookups)}`}
              </Chip>
            ))}
          </div>
        )
      case 'matching': {
        const matching = decision.candidates.filter((candidate) => candidate.lostAt !== 'pin')
        if (matching.length === 0) {
          return <p className="text-sm text-muted-foreground">No rule matches this person.</p>
        }
        if (deciding !== 'matching') {
          // A tie-break below decides; here the rules are only named, their cards come there.
          return (
            <div className="flex flex-wrap gap-2">
              {matching.map((candidate) => (
                <Chip key={`${candidate.ruleVersionId}-${candidate.policyId}`} tone="neutral">
                  {candidate.ruleName}
                </Chip>
              ))}
            </div>
          )
        }
        return (
          <div className="flex flex-col gap-2">{matching.map((candidate) => card(candidate))}</div>
        )
      }
      case 'specificity':
      case 'priority':
      case 'effective_date':
      case 'rule_id': {
        const losers = decision.candidates.filter((candidate) => candidate.lostAt === step)
        if (losers.length === 0 && step !== deciding) return null
        const shownWinners = step === deciding ? winners : []
        return (
          <div className="flex flex-col gap-2">
            {shownWinners.map((candidate) => card(candidate, stepMeta(step, candidate)))}
            {losers.map((candidate) => card(candidate, stepMeta(step, candidate)))}
            {step === 'rule_id' && decision.winnerIsArbitrary ? (
              <p className="flex gap-2 rounded-lg border border-warning-border bg-warning-soft p-3 text-sm text-warning-foreground">
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                Needs a priority: these rules tie and the older one wins by default
              </p>
            ) : null}
          </div>
        )
      }
      case 'default': {
        const fallback = decision.policies.filter((policy) => policy.source === 'default')
        if (fallback.length === 0) return null
        return (
          <div className="flex flex-wrap gap-2">
            {fallback.map((policy) => (
              <PolicyChip
                key={policy.policyId}
                name={policyName(policy.policyId, policyNames, lookups)}
                source="default"
              />
            ))}
          </div>
        )
      }
      case 'gap':
        return (
          <p className="text-sm text-muted-foreground">
            {cardinality === 'many'
              ? 'No rule matches, so this person has no policy in this category.'
              : 'No rule matches and the category has no company default'}
          </p>
        )
    }
  }

  return (
    <ol className="flex flex-col" aria-label="How this was decided">
      {ladder.map((step, index) => {
        const state: StepState =
          step === 'blocked'
            ? 'aside'
            : index < decidingIndex
              ? 'before'
              : index === decidingIndex
                ? 'deciding'
                : 'after'
        const body = state === 'after' ? null : bodyFor(step)
        const last = index === ladder.length - 1
        return (
          <li
            key={step}
            className={cn('relative flex gap-3 pb-5 last:pb-0', state === 'after' && 'opacity-55')}
          >
            {last ? null : (
              <span
                aria-hidden="true"
                className="absolute top-8 bottom-0 left-[13px] w-px bg-border"
              />
            )}
            <span
              aria-hidden="true"
              className={cn(
                'z-[1] flex size-7 shrink-0 items-center justify-center rounded-full border text-[13px] font-semibold',
                state === 'deciding' && step === 'gap' && 'border-danger bg-danger text-white',
                state === 'deciding' &&
                  step !== 'gap' &&
                  (decision.winnerIsArbitrary
                    ? 'border-warning bg-warning text-white'
                    : 'border-success bg-success text-white'),
                step === 'blocked' && 'border-pin-border bg-pin-soft text-pin-foreground',
                state !== 'deciding' && step !== 'blocked' && 'bg-card text-muted-foreground',
              )}
            >
              {step === 'gap' ? (
                <XIcon className="size-3.5" />
              ) : step === 'blocked' ? (
                <PinIcon className="size-3.5" />
              ) : (
                NUMBER[step]
              )}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{TITLE[step]}</span>
                {step === 'blocked' ? (
                  <Chip tone="pin">{plural(decision.blocked.length, 'policy', 'policies')}</Chip>
                ) : (
                  <StatusChip
                    state={state}
                    arbitrary={decision.winnerIsArbitrary}
                    step={step}
                    matchCount={matchCount}
                  />
                )}
              </div>
              {body}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
