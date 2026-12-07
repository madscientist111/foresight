import type { RulePreviewResponse } from '@foresight/contracts'
import { CountBar } from '@/components/count-bar'
import { CountTile } from '@/components/count-tile'
import { ErrorNote } from '@/components/error-note'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { formatDate } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { affectedCount } from './draft'
import { Overlaps, Warnings, WhoChanges } from './impact'

type PreviewPanelProps = {
  /** Why there is no preview yet; null when the draft is complete. */
  missing: string | null
  data: RulePreviewResponse | undefined
  isFetching: boolean
  error: unknown
  onRetry: () => void
  lookups: Lookups
}

const PreviewSkeleton = () => (
  <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-col gap-3">
    <Skeleton className="h-24 w-full rounded-xl" />
    <Skeleton className="h-3 w-full rounded-full" />
    <Skeleton className="h-4 w-2/3" />
    <Skeleton className="h-6 w-3/4 rounded-full" />
  </div>
)

/** The numbers a preview leads with: how many match on the day, and how many of them change. */
export const MatchSummary = ({
  data,
  lookups,
}: {
  data: RulePreviewResponse
  lookups: Lookups
}) => {
  const changed = affectedCount(data.changes)
  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <CountTile
        label={`Match on ${formatDate(data.evaluatedOn)}`}
        count={data.matchCount}
        tone="info"
        people={undefined}
      />
      <CountBar
        segments={[
          { value: changed, tone: 'info', label: 'Policies change' },
          { value: Math.max(data.matchCount - changed, 0), tone: 'neutral', label: 'No change' },
        ]}
      />
      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
          Who changes
        </h3>
        <WhoChanges changes={data.changes} lookups={lookups} max={5} />
      </div>
    </div>
  )
}

/** "What this rule would do": the live preview of the draft on screen. */
export const PreviewPanel = ({
  missing,
  data,
  isFetching,
  error,
  onRetry,
  lookups,
}: PreviewPanelProps) => {
  const body = () => {
    if (missing !== null) {
      return <p className="text-sm text-muted-foreground">{missing}</p>
    }
    if (error) return <ErrorNote error={error} onRetry={onRetry} variant="inline" />
    if (!data) return <PreviewSkeleton />
    return (
      <>
        <MatchSummary data={data} lookups={lookups} />
        <Overlaps overlaps={data.overlaps} />
        <Warnings warnings={data.warnings} />
      </>
    )
  }

  return (
    <section
      aria-labelledby="rule-preview-title"
      data-testid="rule-preview"
      className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="rule-preview-title" className="text-base font-semibold">
          What this rule would do
        </h2>
        {isFetching && data && missing === null ? (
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
