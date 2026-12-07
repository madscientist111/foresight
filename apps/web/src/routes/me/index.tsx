import { PoliciesOnDateSchema } from '@foresight/contracts'
import { useQuery } from '@tanstack/react-query'
import { CalendarClockIcon, CalendarX2Icon, UserRoundXIcon } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { Chip } from '@/components/chip'
import { DateField } from '@/components/date-field'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { api, isApiError } from '@/lib/api'
import { errorCopy } from '@/lib/error-copy'
import { formatDate } from '@/lib/format'
import { queryKeys } from '@/lib/query-keys'
import { useMe, useToday } from '@/lib/session'
import { computedLabel } from '@/lib/vocabulary'
import { CategoryCard } from './category-card'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

const useMyPolicies = (date: string | undefined) =>
  useQuery({
    queryKey: queryKeys.mePolicies(date),
    queryFn: ({ signal }) => api.get('/me/policies', PoliciesOnDateSchema, { date }, { signal }),
    enabled: date !== undefined,
    // A 4xx answer will not change on a retry; network and server failures may.
    retry: (count, error) =>
      count < 2 && (!isApiError(error) || error.status === 0 || error.status >= 500),
  })

const MyPolicies = ({ date }: { date: string }) => {
  const policies = useMyPolicies(date)

  if (policies.isPending) return <LoadingBlock rows={4} />
  if (policies.isError) {
    if (isApiError(policies.error) && policies.error.code === 'no_employee_record') {
      return (
        <EmptyState
          icon={<UserRoundXIcon />}
          title={errorCopy('no_employee_record').message}
          description="My policies shows the policies of your own employee record. Ask an HR admin to link your login to one."
        />
      )
    }
    return <ErrorNote error={policies.error} onRetry={() => void policies.refetch()} />
  }

  const { data } = policies
  if (!data.employed) {
    return (
      <EmptyState
        icon={<CalendarX2Icon />}
        title={`You are not employed on ${formatDate(data.date)}`}
        description="Pick another date to see the policies you had or will have then."
      />
    )
  }
  if (data.categories.length === 0) {
    return (
      <EmptyState
        title="No policy categories yet"
        description="Your company has not set up any policies."
      />
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {data.categories.map((view) => (
        <CategoryCard key={view.categoryId} view={view} policyNames={data.policyNames} />
      ))}
    </div>
  )
}

/** An employee's own policies on any date, one card per category, each with its reason. */
export const MyPoliciesPage = () => {
  const me = useMe()
  const { today, error: todayError, refetch: refetchToday } = useToday()
  const [params, setParams] = useSearchParams()
  const asked = params.get('date')
  const date = asked && ISO_DAY.test(asked) ? asked : today

  const setDate = (next: string) => {
    setParams(
      (current) => {
        const updated = new URLSearchParams(current)
        if (next && next !== today) updated.set('date', next)
        else updated.delete('date')
        return updated
      },
      { replace: true },
    )
  }

  const meta = me.data ? (
    <span className="text-sm text-muted-foreground">
      {me.data.user.name} · {me.data.company.name}
    </span>
  ) : null

  // A login without an employee record has nothing to look up on any date: no date picker.
  const policies = useMyPolicies(date)
  const noRecord = isApiError(policies.error) && policies.error.code === 'no_employee_record'

  const isForecast = date !== undefined && today !== undefined && date > today

  return (
    <>
      <PageHeader
        title="My policies"
        meta={
          <>
            {meta}
            {isForecast ? (
              <Chip tone="info" icon={<CalendarClockIcon />}>
                {computedLabel('resolved') ?? 'Forecast'}
              </Chip>
            ) : null}
          </>
        }
        actions={
          noRecord ? null : (
            <div className="flex flex-wrap items-start gap-2">
              <div className="w-60 max-w-full">
                <DateField label="As of" value={date ?? ''} onChange={setDate} />
              </div>
              {date !== undefined && today !== undefined && date !== today ? (
                <Button
                  variant="outline"
                  className="h-10 sm:mt-[26px] md:h-9"
                  onClick={() => setDate(today)}
                >
                  Back to today
                </Button>
              ) : null}
            </div>
          )
        }
      />
      {date !== undefined ? (
        <MyPolicies date={date} />
      ) : todayError ? (
        <ErrorNote error={todayError} onRetry={() => void refetchToday()} />
      ) : (
        <LoadingBlock rows={4} />
      )}
    </>
  )
}
