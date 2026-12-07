import { useEffect, useRef } from 'react'
import { JobPageSchema, type Job, type JobStatus } from '@foresight/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ErrorNote } from '@/components/error-note'
import { JobProgress } from '@/components/job-progress'
import { LoadingBlock } from '@/components/loading-block'
import { api } from '@/lib/api'
import { describeJobScope } from '@/lib/jobs'
import { useLookups } from '@/lib/lookups'
import { invalidateAfterWrite } from '@/lib/query-client'
import { queryKeys } from '@/lib/query-keys'
import { Card, Section } from './parts'

const LIMIT = 20
const POLL_MS = 2000

const useJobList = (status: JobStatus) =>
  useQuery({
    queryKey: queryKeys.jobs.list({ status, limit: LIMIT }),
    queryFn: ({ signal }) => api.get('/jobs', JobPageSchema, { status, limit: LIMIT }, { signal }),
    staleTime: 0,
    // Poll while this list has jobs in it; an empty list stops until something refetches it.
    refetchInterval: (query) => ((query.state.data?.items.length ?? 0) > 0 ? POLL_MS : false),
  })

/** "Updating": every running or waiting job, with its progress. */
export const Updating = () => {
  const queryClient = useQueryClient()
  const { lookups } = useLookups()
  const running = useJobList('running')
  const queued = useJobList('queued')

  const jobs: Job[] = [...(running.data?.items ?? []), ...(queued.data?.items ?? [])]
  const activeIds = jobs.map((job) => job.id).join(',')
  const loaded = Boolean(running.data && queued.data)

  // A job that was active and is no longer in either list has finished: refresh what it changed.
  const previous = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!loaded) return
    const current = new Set(activeIds ? activeIds.split(',') : [])
    const finished = [...previous.current].some((id) => !current.has(id))
    previous.current = current
    if (finished) void invalidateAfterWrite(queryClient)
  }, [activeIds, loaded, queryClient])

  const error = running.error ?? queued.error

  return (
    <Section label="Updating">
      {running.isPending || queued.isPending ? <LoadingBlock rows={1} /> : null}
      {error ? (
        <ErrorNote
          error={error}
          onRetry={() => {
            void running.refetch()
            void queued.refetch()
          }}
        />
      ) : null}
      {loaded && !error ? (
        jobs.length === 0 ? (
          <Card>
            <p className="text-sm text-muted-foreground">Nothing is updating right now.</p>
          </Card>
        ) : (
          <ul className="flex flex-col gap-3">
            {jobs.map((job) => (
              <li key={job.id}>
                <JobProgress jobId={job.id} label={describeJobScope(job, lookups)} />
              </li>
            ))}
          </ul>
        )
      ) : null}
    </Section>
  )
}
