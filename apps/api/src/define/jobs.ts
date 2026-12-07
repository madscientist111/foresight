import type { JobScope } from '../db/queries/recompute_jobs.queries.js'
import { minDate, type IsoDate } from '../lib/dates.js'

/** One recompute the write wants, before the jobs are merged per scope key. */
export type JobRequest =
  | { kind: 'emp'; employeeId: string; from: IsoDate }
  | { kind: 'rule'; ruleId: string; from: IsoDate }
  | { kind: 'cat'; categoryId: string; from: IsoDate }

export type JobScopeTarget = { scope: JobScope; scopeKey: string }

export const empJob = (employeeId: string, from: IsoDate): JobRequest => ({
  kind: 'emp',
  employeeId,
  from,
})

export const ruleJob = (ruleId: string, from: IsoDate): JobRequest => ({
  kind: 'rule',
  ruleId,
  from,
})

export const catJob = (categoryId: string, from: IsoDate): JobRequest => ({
  kind: 'cat',
  categoryId,
  from,
})

/** The stored scope and the unique key it merges on: one queued job per kind and target. */
export const scopeOf = (job: JobRequest): JobScopeTarget => {
  switch (job.kind) {
    case 'emp':
      return {
        scope: { type: 'employees', ids: [job.employeeId], from: job.from },
        scopeKey: `emp:${job.employeeId}`,
      }
    case 'rule':
      return {
        scope: { type: 'rule', ruleId: job.ruleId, from: job.from },
        scopeKey: `rule:${job.ruleId}`,
      }
    case 'cat':
      return {
        scope: { type: 'cat', categoryId: job.categoryId, from: job.from },
        scopeKey: `cat:${job.categoryId}`,
      }
  }
}

/** One request per scope key, keeping the earliest `from`, in first-seen order. */
export const mergeJobs = (jobs: readonly JobRequest[]): JobRequest[] => {
  const byKey = new Map<string, JobRequest>()

  for (const job of jobs) {
    const { scopeKey } = scopeOf(job)
    const existing = byKey.get(scopeKey)
    byKey.set(scopeKey, {
      ...job,
      from: existing === undefined ? job.from : minDate(existing.from, job.from),
    })
  }

  return [...byKey.values()]
}
