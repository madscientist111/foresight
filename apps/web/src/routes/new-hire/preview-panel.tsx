import type { CategoryDecision, EmployeePreviewResponse } from '@foresight/contracts'
import { ErrorNote } from '@/components/error-note'
import { PolicyChip } from '@/components/policy-chip'
import { ReasonChips } from '@/components/reason-chips'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { formatDateLong } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { cn } from '@/lib/utils'

type PreviewPanelProps = {
  /** The start date of the values being previewed; null while the attributes are incomplete. */
  validFrom: string | null
  data: EmployeePreviewResponse | undefined
  isLoading: boolean
  isFetching: boolean
  error: unknown
  onRetry: () => void
  lookups: Lookups
}

const policyNamesOf = (lookups: Lookups) =>
  Object.fromEntries([...lookups.policies.values()].map((policy) => [policy.id, policy.name]))

const categoryName = (decision: CategoryDecision, lookups: Lookups) =>
  lookups.categories.get(decision.categoryId)?.name ?? 'A category'

const byCategoryName = (lookups: Lookups) => (a: CategoryDecision, b: CategoryDecision) =>
  categoryName(a, lookups).localeCompare(categoryName(b, lookups))

const SkeletonRows = () => (
  <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-col">
    {[0, 1, 2, 3].map((row) => (
      <div key={row} className="flex flex-col gap-2 border-t py-3">
        <Skeleton className="h-3.5 w-1/3" />
        <Skeleton className="h-6 w-2/3 rounded-full" />
      </div>
    ))}
  </div>
)

const DecisionRow = ({
  decision,
  lookups,
  policyNames,
}: {
  decision: CategoryDecision
  lookups: Lookups
  policyNames: Record<string, string>
}) => (
  <li className="flex min-w-0 flex-col gap-2 border-t py-3" data-testid="hire-preview-row">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="mr-1 text-sm font-medium">{categoryName(decision, lookups)}</span>
      {decision.policies.map((policy) => (
        <PolicyChip
          key={policy.policyId}
          name={policyNames[policy.policyId] ?? 'A policy'}
          source={policy.source}
        />
      ))}
    </div>
    <div className="flex min-w-0 items-start gap-2">
      <span className="mt-1 shrink-0 text-xs font-medium text-muted-foreground">Why</span>
      <ReasonChips decision={decision} policyNames={policyNames} lookups={lookups} />
    </div>
  </li>
)

/** "This person will get": the live answer for the attributes typed so far. */
export const PreviewPanel = ({
  validFrom,
  data,
  isLoading,
  isFetching,
  error,
  onRetry,
  lookups,
}: PreviewPanelProps) => {
  const policyNames = policyNamesOf(lookups)
  const decisions = data ? data.categories.toSorted(byCategoryName(lookups)) : []
  const policyCount = decisions.reduce((total, decision) => total + decision.policies.length, 0)
  const gaps = decisions.filter((decision) => decision.outcome === 'gap').length

  const body = () => {
    if (validFrom === null) {
      return (
        <p className="border-t pt-3 text-sm text-muted-foreground">
          Fill in the details to see their policies.
        </p>
      )
    }
    if (error && !data) return <ErrorNote error={error} onRetry={onRetry} variant="inline" />
    if (isLoading || !data) return <SkeletonRows />
    return (
      <>
        <p
          className={cn(
            'flex flex-wrap items-baseline gap-x-1.5 text-sm font-medium',
            gaps > 0 ? 'text-danger-foreground' : 'text-muted-foreground',
          )}
          data-testid="hire-preview-count"
        >
          <span className="text-[28px] leading-none font-bold text-foreground">{policyCount}</span>
          <span>{`${policyCount === 1 ? 'policy' : 'policies'} · ${gaps} with no policy`}</span>
        </p>
        {error ? <ErrorNote error={error} onRetry={onRetry} variant="inline" /> : null}
        <ul className="flex flex-col" aria-label="Policies this person will get">
          {decisions.map((decision) => (
            <DecisionRow
              key={decision.categoryId}
              decision={decision}
              lookups={lookups}
              policyNames={policyNames}
            />
          ))}
        </ul>
      </>
    )
  }

  return (
    <section
      aria-labelledby="hire-preview-title"
      className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="hire-preview-title" className="text-base font-semibold">
            This person will get
          </h2>
          {validFrom ? (
            <span className="text-[13px] text-muted-foreground">{`From ${formatDateLong(validFrom)}`}</span>
          ) : null}
        </div>
        {isFetching && data && validFrom ? (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <Spinner className="size-3.5" />
            Updating
          </span>
        ) : null}
      </div>
      {body()}
    </section>
  )
}
