import { useRef, useState, type ReactNode } from 'react'
import type { RulePreviewResponse } from '@foresight/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleCheckIcon } from 'lucide-react'
import { Link } from 'react-router'
import { CountBar } from '@/components/count-bar'
import { ErrorNote } from '@/components/error-note'
import { JobProgress } from '@/components/job-progress'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { isApiError } from '@/lib/api'
import { plural } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { invalidateAfterWrite } from '@/lib/query-client'
import { affectedCount, groupChanges, policyNames, type ChangeGroup } from './draft'
import { EveryoneList, Overlaps, Warnings, WhoChanges } from './impact'

// The confirm step (mock 2): "N people affected", one row per old -> new, everyone on demand,
// then Confirm sends the preview's fingerprint and the dialog follows the update to the end.

export type ImpactPreview = {
  data: RulePreviewResponse | undefined
  /** True when `data` is the answer for exactly what is on screen (not an older one). */
  isCurrent: boolean
  isFetching: boolean
  error: unknown
  refetch: () => void
}

type Saved = { jobId: string; count: number; firstPersonId: string | null }

type ImpactDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  chips: ReactNode
  /** Controls shown above the numbers (the end dialog's "Last day"). */
  before?: ReactNode
  preview: ImpactPreview
  save: (fingerprint: string) => Promise<{ jobId: string }>
  lookups: Lookups
  /** The server said the preview is out of date: fetch a fresh one. */
  onStale: () => void
  onVersionConflict?: { reload: () => void; keepChanges: () => void }
  onSetPriority?: () => void
  /** Called when the dialog closes after a save. */
  onFinished?: () => void
  /** Moves focus somewhere else when the dialog closes; returns true when it did. */
  focusOnClose?: () => boolean
}

const NumbersSkeleton = () => (
  <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-col gap-3">
    <Skeleton className="h-11 w-48" />
    <Skeleton className="h-3.5 w-full rounded-full" />
    <Skeleton className="h-6 w-2/3 rounded-full" />
  </div>
)

// Unique per group (a group is one category and one old -> new pair), so it keys the segment.
const groupLabel = (group: ChangeGroup, lookups: Lookups) => {
  const category = lookups.categories.get(group.categoryId)?.name ?? 'A category'
  const from = policyNames(group.fromPolicyIds, lookups).join(', ') || 'No policy'
  const to = policyNames(group.toPolicyIds, lookups).join(', ') || 'No policy'
  return `${category}: ${from} to ${to}`
}

const Numbers = ({ data, lookups }: { data: RulePreviewResponse; lookups: Lookups }) => {
  const [everyone, setEveryone] = useState(false)
  const count = affectedCount(data.changes)
  const groups = groupChanges(data.changes)
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="flex flex-wrap items-baseline gap-x-2" data-testid="affected-count">
        <span className="text-[44px] leading-none font-bold tracking-tight tabular-nums">
          {count}
        </span>{' '}
        <span className="text-base font-medium">{`${count === 1 ? 'person' : 'people'} affected`}</span>
      </p>
      {groups.length > 1 ? (
        <CountBar
          height={14}
          segments={groups.map((group) => ({
            value: group.employeeIds.length,
            tone: 'info',
            label: groupLabel(group, lookups),
          }))}
        />
      ) : null}
      <WhoChanges changes={data.changes} lookups={lookups} />
      {data.changes.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-10 w-fit md:h-9"
            aria-expanded={everyone}
            onClick={() => setEveryone((shown) => !shown)}
          >
            {everyone ? 'Hide the list' : 'Show everyone'}
          </Button>
          {everyone ? <EveryoneList changes={data.changes} lookups={lookups} /> : null}
        </div>
      ) : null}
      <Overlaps overlaps={data.overlaps} />
      <Warnings warnings={data.warnings} />
    </div>
  )
}

type BodyProps = Omit<
  ImpactDialogProps,
  'open' | 'onOpenChange' | 'onFinished' | 'focusOnClose'
> & {
  onClose: () => void
  onSaved: () => void
}

const ImpactBody = ({
  title,
  chips,
  before,
  preview,
  save,
  lookups,
  onStale,
  onVersionConflict,
  onSetPriority,
  onClose,
  onSaved,
}: BodyProps) => {
  const queryClient = useQueryClient()
  const [saved, setSaved] = useState<Saved | null>(null)
  const write = useMutation({
    mutationFn: (fingerprint: string) => save(fingerprint),
    onSuccess: (result) => {
      onSaved()
      const changes = preview.data?.changes ?? []
      setSaved({
        jobId: result.jobId,
        count: affectedCount(changes),
        firstPersonId: changes[0]?.employeeId ?? null,
      })
    },
    onError: (error) => {
      if (isApiError(error) && error.code === 'stale_preview') onStale()
    },
  })

  const code = isApiError(write.error) ? write.error.code : null
  const data = preview.data
  const canConfirm =
    data !== undefined && preview.isCurrent && !preview.isFetching && !write.isPending

  if (saved) {
    const firstName = saved.firstPersonId ? lookups.employees.get(saved.firstPersonId) : undefined
    return (
      <>
        <DialogHeader>
          <DialogTitle>Saved</DialogTitle>
          <DialogDescription>Policies are being updated now.</DialogDescription>
        </DialogHeader>
        <JobProgress
          jobId={saved.jobId}
          label={`Updating ${plural(saved.count, 'person', 'people')}`}
          onDone={() => void invalidateAfterWrite(queryClient)}
        />
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
          The rule is saved. Each person's page shows the new policies once the update is done.
        </p>
        <DialogFooter className="flex-wrap gap-2">
          {saved.firstPersonId && firstName ? (
            <Button asChild variant="outline" className="h-10 md:h-9">
              <Link to={`/people/${saved.firstPersonId}`}>{`Open ${firstName}`}</Link>
            </Button>
          ) : null}
          <Button asChild className="h-10 md:h-9">
            <Link to="/rules">Back to rules</Link>
          </Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="sr-only">
          Who this change affects. Nothing is saved until you confirm.
        </DialogDescription>
        <div className="flex min-w-0 flex-wrap items-center gap-2 pt-1">{chips}</div>
      </DialogHeader>
      {before}
      {preview.error && !data ? (
        <ErrorNote error={preview.error} onRetry={preview.refetch} variant="inline" />
      ) : data ? (
        <Numbers data={data} lookups={lookups} />
      ) : (
        <NumbersSkeleton />
      )}
      {write.error ? (
        <div className="flex min-w-0 flex-col gap-2">
          <ErrorNote error={write.error} variant="inline" />
          {code === 'version_conflict' && onVersionConflict ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                className="h-10 md:h-9"
                onClick={() => {
                  onVersionConflict.reload()
                  onClose()
                }}
              >
                Reload rule
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-10 md:h-9"
                onClick={() => {
                  onVersionConflict.keepChanges()
                  onClose()
                }}
              >
                Keep my changes
              </Button>
            </div>
          ) : null}
          {code === 'priority_required' && onSetPriority ? (
            <Button type="button" className="h-10 w-fit md:h-9" onClick={onSetPriority}>
              Set a priority
            </Button>
          ) : null}
        </div>
      ) : null}
      <DialogFooter className="flex-wrap gap-2">
        <Button type="button" variant="outline" className="h-10 md:h-9" onClick={onClose}>
          Back
        </Button>
        <Button
          type="button"
          className="h-10 md:h-9"
          disabled={!canConfirm}
          onClick={() => {
            if (data && canConfirm) write.mutate(data.fingerprint)
          }}
        >
          {write.isPending ? <Spinner /> : null}
          Confirm
        </Button>
      </DialogFooter>
    </>
  )
}

export const ImpactDialog = ({
  open,
  onOpenChange,
  onFinished,
  focusOnClose,
  ...props
}: ImpactDialogProps) => {
  // Set once a save went through: closing the dialog then leaves the editor.
  const finished = useRef(false)
  const change = (next: boolean) => {
    onOpenChange(next)
    if (!next && finished.current) onFinished?.()
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        className="max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] gap-5 overflow-y-auto p-4 sm:max-w-[880px] md:p-6"
        onCloseAutoFocus={(event) => {
          if (focusOnClose?.()) event.preventDefault()
        }}
      >
        <ImpactBody
          {...props}
          onClose={() => change(false)}
          onSaved={() => {
            finished.current = true
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
