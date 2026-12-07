import { useEffect, useRef } from 'react'
import type { Job } from '@foresight/contracts'
import { CircleCheckIcon, CircleXIcon, LoaderCircleIcon } from 'lucide-react'
import { isJobActive, useJob } from '@/lib/jobs'
import type { Tone } from '@/lib/tones'
import { cn } from '@/lib/utils'
import { jobStatusLabel } from '@/lib/vocabulary'
import { Chip } from './chip'
import { ErrorNote } from './error-note'

type JobProgressProps = { jobId: string; label?: string; onDone?: (job: Job) => void }

const STATUS_TONE: Record<Job['status'], Tone> = {
  queued: 'neutral',
  running: 'info',
  done: 'success',
  failed: 'danger',
  merged: 'neutral',
}

const statusIcon = (status: Job['status']) => {
  if (status === 'done') return <CircleCheckIcon />
  if (status === 'failed') return <CircleXIcon />
  if (status === 'running' || status === 'queued')
    return <LoaderCircleIcon className="animate-spin" />
  return null
}

const progressOf = (job: Job) => {
  const { queued, running, done, failed } = job.batches
  const total = queued + running + done + failed
  if (job.status === 'done') return 1
  return total > 0 ? done / total : null
}

/** What a job looks like; JobProgress feeds it the polled job. Exported for the gallery. */
export const JobProgressView = ({ job, label }: { job: Job; label?: string }) => {
  const share = progressOf(job)
  const tone = STATUS_TONE[job.status]
  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{label ?? 'Updating policies'}</span>
        <Chip tone={tone} icon={statusIcon(job.status)}>
          {jobStatusLabel(job.status)}
        </Chip>
      </div>
      <div
        role="progressbar"
        aria-label={label ?? 'Updating policies'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share === null ? undefined : Math.round(share * 100)}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        {share === null ? (
          <span
            className={cn(
              'block h-full w-full rounded-full',
              isJobActive(job) ? 'animate-pulse bg-info/60' : 'bg-neutral',
            )}
          />
        ) : (
          <span
            className={cn(
              'block h-full rounded-full transition-[width]',
              job.status === 'failed'
                ? 'bg-danger'
                : job.status === 'done'
                  ? 'bg-success'
                  : 'bg-info',
            )}
            style={{ width: `${share * 100}%` }}
          />
        )}
      </div>
      {job.status === 'failed' ? (
        <div className="flex flex-col gap-1 text-[13px] text-danger-foreground">
          <p>
            The update stopped after several tries. Policies may be out of date until it runs again.
          </p>
          <p className="font-mono text-[11px] break-all opacity-80">{`Reference: ${job.id}`}</p>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Polls `GET /api/jobs/{id}` every second while the job is waiting or running. `onDone` is called
 * once, when the job stops (done, failed, or combined with another update); it gets the job so
 * the caller can tell which.
 */
export const JobProgress = ({ jobId, label, onDone }: JobProgressProps) => {
  const query = useJob(jobId)
  const reported = useRef<string | null>(null)
  const job = query.data

  useEffect(() => {
    if (!job || isJobActive(job) || reported.current === job.id) return
    reported.current = job.id
    onDone?.(job)
  }, [job, onDone])

  if (query.error)
    return <ErrorNote error={query.error} onRetry={() => void query.refetch()} variant="inline" />
  if (!job) {
    return (
      <JobProgressView
        label={label}
        job={{
          id: jobId,
          status: 'queued',
          scope: {},
          attempts: 0,
          error: null,
          createdAt: '',
          finishedAt: null,
          batches: { queued: 0, running: 0, done: 0, failed: 0 },
        }}
      />
    )
  }
  return <JobProgressView job={job} label={label} />
}
