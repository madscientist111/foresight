import type { ReactNode } from 'react'
import type { CategoryDecision, CategoryView } from '@foresight/contracts'
import { Chip } from '@/components/chip'
import { PolicyChip } from '@/components/policy-chip'
import { ReasonChips } from '@/components/reason-chips'
import { NOTHING_APPLIES, categoryReason, policyReason } from './reasons'

type ViewPolicy = CategoryView['policies'][number]

const Sentence = ({ text }: { text: string }) => (
  <p className="text-sm text-muted-foreground">{text}</p>
)

// For "any number" categories each policy gets its own reason: the decision narrowed to that one
// policy, with the HR removals shown once for the whole category instead.
const decisionFor = (view: CategoryView, policy: ViewPolicy): CategoryDecision => ({
  ...view.reason,
  outcome: 'all_matches',
  policies: view.reason.policies.filter((item) => item.policyId === policy.policyId),
  winnerIsArbitrary: false,
  blocked: [],
})

const removalsOnly = (view: CategoryView): CategoryDecision => ({
  ...view.reason,
  outcome: 'all_matches',
  policies: [],
  winnerIsArbitrary: false,
})

const policyNames = (view: CategoryView) =>
  Object.fromEntries(view.policies.map((policy) => [policy.policyId, policy.name]))

// The mock's row: what applies on the left, why on the right (stacked on a phone).
const Row = ({
  value,
  reason,
  sentence,
}: {
  value?: ReactNode
  reason?: ReactNode
  sentence: string
}) => (
  <div className="grid gap-2 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:gap-6">
    {value ? (
      <div className="flex min-w-0 flex-wrap items-start gap-2">{value}</div>
    ) : (
      <div aria-hidden="true" className="hidden md:block" />
    )}
    <div className="flex min-w-0 flex-col gap-2">
      {reason ? <div className="flex flex-wrap items-center gap-2">{reason}</div> : null}
      <Sentence text={sentence} />
    </div>
  </div>
)

const OneBody = ({ view }: { view: CategoryView }) => {
  const [policy] = view.policies
  return policy ? (
    <Row
      value={<PolicyChip name={policy.name} source={policy.source} />}
      reason={<ReasonChips view={view} />}
      sentence={categoryReason(view)}
    />
  ) : (
    <Row value={<Chip tone="danger">No policy</Chip>} sentence={categoryReason(view)} />
  )
}

const ManyBody = ({ view, allNames }: { view: CategoryView; allNames: Record<string, string> }) => {
  // The answer's own name map also covers policies HR removed, which are not in `view.policies`.
  const names = { ...allNames, ...policyNames(view) }
  return (
    <ul className="flex flex-col">
      {view.policies.length === 0 ? (
        <li className="border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
          <Row value={<Chip tone="neutral">None</Chip>} sentence={NOTHING_APPLIES} />
        </li>
      ) : null}
      {view.policies.map((policy) => (
        <li key={policy.policyId} className="border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
          <Row
            value={<PolicyChip name={policy.name} source={policy.source} />}
            reason={<ReasonChips decision={decisionFor(view, policy)} policyNames={names} />}
            sentence={policyReason(view, policy)}
          />
        </li>
      ))}
      {view.reason.blocked.length > 0 ? (
        <li className="border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
          <Row
            reason={<ReasonChips decision={removalsOnly(view)} policyNames={names} />}
            sentence={
              view.reason.blocked.length === 1
                ? 'HR removed this one for you.'
                : 'HR removed these for you.'
            }
          />
        </li>
      ) : null}
    </ul>
  )
}

/** One category in the mock's row style: its name on the left, what applies and why on the right. */
export const CategoryCard = ({
  view,
  policyNames: allNames,
}: {
  view: CategoryView
  policyNames: Record<string, string>
}) => (
  <section
    aria-label={view.name}
    className="flex flex-col gap-3.5 rounded-xl border bg-card p-4 md:flex-row md:gap-6 md:p-5"
  >
    <h2 className="text-base font-semibold md:w-56 md:shrink-0">{view.name}</h2>
    <div className="min-w-0 flex-1">
      {view.cardinality === 'many' ? (
        <ManyBody view={view} allNames={allNames} />
      ) : (
        <OneBody view={view} />
      )}
    </div>
  </section>
)
