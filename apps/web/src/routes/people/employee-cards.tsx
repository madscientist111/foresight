import { useState, type ReactNode } from 'react'
import type {
  AssignmentHistory,
  CategoryView,
  EmployeeVersion,
  PoliciesOnDate,
} from '@foresight/contracts'
import { HelpCircleIcon } from 'lucide-react'
import { ChangeChip } from '@/components/change-chip'
import { Chip } from '@/components/chip'
import { PersonLink } from '@/components/person-link'
import { PolicyChip } from '@/components/policy-chip'
import { ReasonChips } from '@/components/reason-chips'
import { Button } from '@/components/ui/button'
import { formatDate, formatRange } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { cardinalityLabel, valueLabel } from '@/lib/vocabulary'
import { PinAction } from './actions'
import { employmentEnd, headerLocationText, policyTimeline, recordHistory } from './people-helpers'

// The cards of the employee page. Each takes loaded data; the page owns loading and errors.

export const SectionCard = ({
  title,
  aside,
  children,
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}) => (
  <section className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">{title}</h2>
      {aside}
    </div>
    {children}
  </section>
)

const isEmpty = (view: CategoryView) => view.outcome === 'gap' || view.outcome === 'none'

const PolicyRow = ({
  employeeId,
  view,
  date,
  lookups,
  onWhy,
}: {
  employeeId: string
  view: CategoryView
  date: string
  lookups?: Lookups
  onWhy: (categoryId: string) => void
}) => (
  <li
    aria-label={view.name}
    data-testid="category-row"
    className="flex flex-col gap-2.5 border-t py-3 first:border-t-0 first:pt-0 last:pb-0 md:grid md:grid-cols-[170px_minmax(0,1fr)_auto] md:items-start md:gap-4"
  >
    <div className="flex min-w-0 flex-col gap-0.5 md:pt-1">
      <span className="font-medium">{view.name}</span>
      <span className="text-[13px] text-muted-foreground">
        {cardinalityLabel(view.cardinality)}
      </span>
    </div>
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {view.outcome === 'gap' ? <Chip tone="danger">No policy</Chip> : null}
        {view.outcome === 'none' ? (
          <span className="text-sm text-muted-foreground">None</span>
        ) : null}
        {view.policies.map((policy) => (
          <PolicyChip key={policy.policyId} name={policy.name} source={policy.source} />
        ))}
      </div>
      {/* The "No policy" chip above already says why an empty category is empty. */}
      {isEmpty(view) && view.reason.blocked.length === 0 ? null : (
        <ReasonChips view={view} lookups={lookups} />
      )}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        className="h-10 rounded-lg md:h-9"
        aria-label={`Why? ${view.name}`}
        onClick={() => onWhy(view.categoryId)}
      >
        <HelpCircleIcon aria-hidden="true" />
        Why?
      </Button>
      <PinAction employeeId={employeeId} view={view} date={date} />
    </div>
  </li>
)

export const PoliciesList = ({
  policies,
  lookups,
  onWhy,
}: {
  policies: PoliciesOnDate
  lookups?: Lookups
  onWhy: (categoryId: string) => void
}) => (
  <ul className="flex flex-col">
    {policies.categories.map((view) => (
      <PolicyRow
        key={view.categoryId}
        employeeId={policies.employeeId}
        view={view}
        date={policies.date}
        lookups={lookups}
        onWhy={onWhy}
      />
    ))}
  </ul>
)

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-w-0 items-baseline justify-between gap-3 border-t py-2.5 first:border-t-0 first:pt-0">
    <dt className="shrink-0 text-[13px] text-muted-foreground">{label}</dt>
    <dd className="min-w-0 text-right text-sm font-medium break-words">{children}</dd>
  </div>
)

export const DetailsList = ({
  version,
  date,
  lookups,
}: {
  version: EmployeeVersion
  date: string
  lookups?: Lookups
}) => {
  const manager = version.managerId ? lookups?.employees.get(version.managerId) : null
  return (
    <dl className="flex flex-col">
      <Fact label="Manager">
        {version.managerId && manager ? (
          <PersonLink id={version.managerId} name={manager} date={date} />
        ) : (
          'None'
        )}
      </Fact>
      <Fact label="Hire date">{formatDate(version.hireDate)}</Fact>
      <Fact label="Department">{valueLabel('department_id', version.departmentId, lookups)}</Fact>
      <Fact label="Location">{headerLocationText(version, lookups)}</Fact>
      <Fact label="Work mode">{valueLabel('work_mode', version.workMode)}</Fact>
      <Fact label="Employment type">{valueLabel('employment_type', version.employmentType)}</Fact>
      <Fact label="Pay type">{valueLabel('pay_type', version.payType)}</Fact>
      <Fact label="Role type">{valueLabel('position_type', version.positionType)}</Fact>
      <Fact label="Level">{String(version.positionLevel)}</Fact>
    </dl>
  )
}

export const RecordHistoryList = ({
  versions,
  lookups,
}: {
  versions: EmployeeVersion[]
  lookups?: Lookups
}) => (
  <ol className="flex flex-col" aria-label="Record history">
    {recordHistory(versions, lookups).map(({ version, changes }) => (
      <li
        key={version.id}
        className="flex flex-col gap-2 border-t py-3 first:border-t-0 first:pt-0 last:pb-0"
      >
        <span className="text-[13px] font-medium">
          {formatRange(version.validFrom, version.validTo)}
        </span>
        {changes === null ? (
          <span className="text-sm text-muted-foreground">Joined the company</span>
        ) : changes.length === 0 ? (
          <span className="text-sm text-muted-foreground">Record corrected</span>
        ) : (
          <ul className="flex flex-col gap-2">
            {changes.map((change) => (
              <li key={change.field} className="flex flex-col gap-1">
                <span className="text-[13px] text-muted-foreground">{change.label}</span>
                <ChangeChip from={[change.from]} to={[change.to]} />
              </li>
            ))}
          </ul>
        )}
      </li>
    ))}
  </ol>
)

const SHOWN_CHANGES = 10

export const PolicyChangesList = ({
  history,
  versions,
  lookups,
}: {
  history: AssignmentHistory
  versions: EmployeeVersion[]
  lookups?: Lookups
}) => {
  const [showAll, setShowAll] = useState(false)
  const timeline = policyTimeline(history.assignments, employmentEnd(versions))
  const entries = showAll ? timeline : timeline.slice(0, SHOWN_CHANGES)
  if (timeline.length === 0) {
    return <p className="text-sm text-muted-foreground">No policy changes yet.</p>
  }
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col" aria-label="Policy changes">
        {entries.map((entry) => (
          <li
            key={entry.key}
            className="flex flex-col gap-2 border-t py-3 first:border-t-0 first:pt-0 last:pb-0 md:grid md:grid-cols-[280px_minmax(0,1fr)] md:items-center md:gap-4"
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 md:grid md:grid-cols-[110px_170px]">
              <span className="text-[13px] font-medium">{formatDate(entry.date)}</span>
              <span className="text-sm">
                {lookups?.categories.get(entry.categoryId)?.name ?? 'A category'}
              </span>
            </div>
            {entry.kind === 'start' ? (
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">Started with</span>
                {entry.to.map((name) => (
                  <Chip key={name} tone="info">
                    {name}
                  </Chip>
                ))}
              </span>
            ) : (
              <ChangeChip from={entry.from} to={entry.to} />
            )}
          </li>
        ))}
      </ol>
      {timeline.length > SHOWN_CHANGES ? (
        <Button
          variant="outline"
          className="h-10 w-fit md:h-9"
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Show fewer' : `Show all ${timeline.length}`}
        </Button>
      ) : null}
    </div>
  )
}
