import { JobSchema, type Job } from '@foresight/contracts'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { plural } from './format'
import type { Lookups } from './lookups'
import { queryKeys } from './query-keys'

export const isJobActive = (job: Job | undefined) =>
  job?.status === 'queued' || job?.status === 'running'

/** Polls a recompute job every second until it is done, failed or merged. */
export const useJob = (jobId: string | null | undefined) =>
  useQuery({
    queryKey: queryKeys.jobs.detail(jobId ?? ''),
    queryFn: ({ signal }) => api.get(`/jobs/${jobId ?? ''}`, JobSchema, undefined, { signal }),
    enabled: Boolean(jobId),
    staleTime: 0,
    refetchInterval: (query) => (isJobActive(query.state.data) ? 1000 : false),
  })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

type EmployeesScope = { type: 'employees'; ids: unknown[] }
type RuleScope = { type: 'rule'; ruleId: string }
type CategoryScope = { type: 'cat'; categoryId: string }

const isEmployeesScope = (scope: unknown): scope is EmployeesScope =>
  isRecord(scope) && scope.type === 'employees' && Array.isArray(scope.ids)

const isRuleScope = (scope: unknown): scope is RuleScope =>
  isRecord(scope) && scope.type === 'rule' && typeof scope.ruleId === 'string'

const isCategoryScope = (scope: unknown): scope is CategoryScope =>
  isRecord(scope) && scope.type === 'cat' && typeof scope.categoryId === 'string'

/** What a job updates, in plain words: "12 people", "A rule change", "Company default for ...". */
export const describeJobScope = (job: Pick<Job, 'scope'>, lookups?: Lookups) => {
  const { scope } = job
  if (isEmployeesScope(scope)) return plural(scope.ids.length, 'person', 'people')
  if (isRuleScope(scope)) return 'A rule change'
  if (isCategoryScope(scope)) {
    const category = lookups?.categories.get(scope.categoryId)
    return category ? `Company default for ${category.name}` : 'A company default change'
  }
  return 'An update'
}
