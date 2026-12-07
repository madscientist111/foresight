import type { TimelineChange } from '@foresight/contracts'
import { ChangeChip } from '@/components/change-chip'
import { Spinner } from '@/components/ui/spinner'
import { formatDate } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { namedChanges } from './details-values'

type ImpactListProps = {
  changes: TimelineChange[]
  lookups: Lookups
  refreshing?: boolean
  /** What an empty "after" side reads; "No policy" unless the person is leaving. */
  emptyLabel?: string
}

/** "N policy changes" in display type, then one row per change: date, category, old -> new. */
export const ImpactList = ({ changes, lookups, refreshing, emptyLabel }: ImpactListProps) => {
  const rows = namedChanges(changes, lookups)
  return (
    <section aria-label="Policy changes" className="flex min-w-0 flex-col gap-3.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1" data-testid="impact-count">
        <span className="text-[44px] leading-none font-bold tracking-tight">{rows.length}</span>
        <span className="text-sm font-medium text-muted-foreground">
          {rows.length === 1 ? 'policy change' : 'policy changes'}
        </span>
        {refreshing ? (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <Spinner className="size-3.5" />
            Updating
          </span>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="border-t pt-3 text-sm text-muted-foreground">No policy changes.</p>
      ) : (
        <ul className="flex min-w-0 flex-col">
          {rows.map((row) => (
            <li
              key={row.key}
              data-testid="impact-row"
              className="flex min-w-0 flex-col gap-2 border-t py-3 md:grid md:grid-cols-[110px_150px_minmax(0,1fr)] md:items-center md:gap-4"
            >
              <span className="text-[13px] text-muted-foreground">{formatDate(row.date)}</span>
              <span className="text-sm font-medium">{row.categoryName}</span>
              <ChangeChip from={row.from} to={row.to} emptyLabel={emptyLabel} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
