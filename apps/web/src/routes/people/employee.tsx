import {
  AssignmentHistorySchema,
  EmployeeDetailSchema,
  EmployeeVersionListSchema,
  PoliciesOnDateSchema,
} from '@foresight/contracts'
import { useQuery } from '@tanstack/react-query'
import { CalendarXIcon } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Chip } from '@/components/chip'
import { DateField } from '@/components/date-field'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PageHeader } from '@/components/page-header'
import { api } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { useLookups } from '@/lib/lookups'
import { queryKeys } from '@/lib/query-keys'
import { useToday } from '@/lib/session'
import { computedLabel, valueLabel } from '@/lib/vocabulary'
import { EmployeeActions } from './actions'
import {
  DetailsList,
  PoliciesList,
  PolicyChangesList,
  RecordHistoryList,
  SectionCard,
} from './employee-cards'
import { headerLocationText, nearestVersion, notEmployedText } from './people-helpers'
import { WhyDrawer } from './why-drawer'

// U2, second half: one person's policies on any date, why each one, and their record history.
// `date` (the "as of" day) and `why` (the open drawer) live in the URL so a view can be shared.

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

const EmployeeView = ({ id, date, today }: { id: string; date: string; today: string }) => {
  const [params, setParams] = useSearchParams()
  const why = params.get('why')
  const { lookups } = useLookups()

  const detail = useQuery({
    queryKey: queryKeys.employees.detail(id, { asOf: date }),
    queryFn: ({ signal }) =>
      api.get(`/employees/${id}`, EmployeeDetailSchema, { asOf: date }, { signal }),
    // Moving the "as of" date keeps the page on screen while the new day loads.
    placeholderData: (previous) => previous,
  })
  const versions = useQuery({
    queryKey: queryKeys.employees.versions(id, {}),
    queryFn: ({ signal }) =>
      api.get(`/employees/${id}/versions`, EmployeeVersionListSchema, undefined, { signal }),
  })
  const policies = useQuery({
    queryKey: queryKeys.employees.policies(id, date),
    queryFn: ({ signal }) =>
      api.get(`/employees/${id}/policies`, PoliciesOnDateSchema, { date }, { signal }),
    placeholderData: (previous) => previous,
  })
  const history = useQuery({
    queryKey: queryKeys.employees.history(id, null),
    queryFn: ({ signal }) =>
      api.get(`/employees/${id}/assignment-history`, AssignmentHistorySchema, undefined, {
        signal,
      }),
  })

  const update = (changes: Record<string, string | null>) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key)
        else next.set(key, value)
      }
      return next
    })

  if (detail.error) {
    return <ErrorNote error={detail.error} onRetry={() => void detail.refetch()} />
  }
  if (detail.isPending) return <LoadingBlock rows={5} />

  const employee = detail.data
  const allVersions = versions.data?.items ?? []
  const shown = employee.version ?? nearestVersion(allVersions, date)
  const notEmployed = employee.status !== 'employed' || policies.data?.employed === false
  const statusText = notEmployedText(allVersions, date)
  const categoryName =
    policies.data?.categories.find((view) => view.categoryId === why)?.name ??
    (why ? lookups?.categories.get(why)?.name : undefined)

  const meta = (
    <>
      {shown ? (
        <>
          <Chip>{valueLabel('department_id', shown.departmentId, lookups)}</Chip>
          <Chip>{`Level ${shown.positionLevel}`}</Chip>
          <Chip>{valueLabel('pay_type', shown.payType)}</Chip>
          <Chip>{headerLocationText(shown, lookups)}</Chip>
          <Chip>{valueLabel('work_mode', shown.workMode)}</Chip>
        </>
      ) : null}
      {employee.status !== 'employed' && versions.data ? <Chip>{statusText}</Chip> : null}
      {date > today ? <Chip tone="neutral">{computedLabel('resolved')}</Chip> : null}
    </>
  )

  return (
    <>
      <PageHeader
        back={{ to: '/people', label: 'People' }}
        title={employee.fullName}
        meta={meta}
        actions={
          <>
            <div className="flex flex-col gap-1">
              <DateField
                label="As of"
                value={date}
                onChange={(value) => {
                  if (ISO_DAY.test(value)) update({ date: value === today ? null : value })
                }}
              />
              {date !== today ? (
                <Link
                  to={`/people/${id}`}
                  className="inline-flex h-9 items-center text-sm font-medium text-primary hover:underline"
                >
                  Back to today
                </Link>
              ) : null}
            </div>
            <EmployeeActions employee={employee} date={date} />
          </>
        }
      />

      <div className="flex flex-wrap gap-5">
        <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-5">
          {policies.error ? (
            <ErrorNote error={policies.error} onRetry={() => void policies.refetch()} />
          ) : policies.isPending ? (
            <LoadingBlock rows={5} />
          ) : notEmployed ? (
            <EmptyState
              icon={<CalendarXIcon />}
              title={`Not employed on ${formatDate(date)}`}
              description={statusText}
            />
          ) : (
            <SectionCard
              title="Policies"
              aside={<span className="text-[13px] text-muted-foreground">{formatDate(date)}</span>}
            >
              {policies.data.categories.length === 0 ? (
                <p className="text-sm text-muted-foreground">No policy categories yet.</p>
              ) : (
                <PoliciesList
                  policies={policies.data}
                  lookups={lookups}
                  onWhy={(categoryId) => update({ why: categoryId })}
                />
              )}
            </SectionCard>
          )}

          <SectionCard title="Policy changes">
            {history.error ? (
              <ErrorNote error={history.error} onRetry={() => void history.refetch()} />
            ) : history.isPending ? (
              <LoadingBlock rows={3} />
            ) : versions.isPending ? (
              <LoadingBlock rows={3} />
            ) : (
              <PolicyChangesList
                history={history.data}
                versions={versions.data?.items ?? []}
                lookups={lookups}
              />
            )}
          </SectionCard>
        </div>

        <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-5">
          <SectionCard title="Details">
            {shown ? (
              <DetailsList version={shown} date={date} lookups={lookups} />
            ) : versions.error ? (
              <ErrorNote error={versions.error} onRetry={() => void versions.refetch()} />
            ) : (
              <LoadingBlock rows={3} />
            )}
          </SectionCard>
          <SectionCard title="Record history">
            {versions.error ? (
              <ErrorNote error={versions.error} onRetry={() => void versions.refetch()} />
            ) : versions.isPending ? (
              <LoadingBlock rows={2} />
            ) : versions.data.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">No records yet.</p>
            ) : (
              <RecordHistoryList versions={versions.data.items} lookups={lookups} />
            )}
          </SectionCard>
        </div>
      </div>

      <WhyDrawer
        employeeId={id}
        employeeName={employee.fullName}
        categoryId={why}
        categoryName={categoryName}
        date={date}
        lookups={lookups}
        onClose={() => update({ why: null })}
      />
    </>
  )
}

export const EmployeePage = () => {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const { today, error, refetch } = useToday()
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />
  if (!today) return <LoadingBlock rows={5} />
  const asked = params.get('date')
  const date = asked && ISO_DAY.test(asked) ? asked : today
  return <EmployeeView id={id} date={date} today={today} />
}
