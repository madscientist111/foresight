import { Skeleton } from '@/components/ui/skeleton'

type LoadingBlockProps = { rows?: number }

/** Skeleton rows in a card, for every first load. */
export const LoadingBlock = ({ rows = 3 }: LoadingBlockProps) => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading"
    className="flex flex-col gap-3 rounded-xl border bg-card p-4 md:p-5"
  >
    <Skeleton className="h-5 w-1/3" />
    {Array.from({ length: rows }, (_, index) => (
      <div key={index} className="flex items-center gap-3 border-t pt-3">
        <Skeleton className="size-8 shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
      </div>
    ))}
  </div>
)
