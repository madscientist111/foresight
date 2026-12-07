import type { ReactNode } from 'react'
import { useState } from 'react'
import { PlusIcon, SearchIcon } from 'lucide-react'
import { AvatarStack } from '@/components/avatar-stack'
import { ChangeChip } from '@/components/change-chip'
import { Chip } from '@/components/chip'
import { ConditionChips } from '@/components/condition-chips'
import { CountBar } from '@/components/count-bar'
import { CountTile } from '@/components/count-tile'
import { DateField } from '@/components/date-field'
import { DecisionStepper } from '@/components/decision-stepper'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { JobProgressView } from '@/components/job-progress'
import { LoadingBlock } from '@/components/loading-block'
import { PageHeader } from '@/components/page-header'
import { PersonLink } from '@/components/person-link'
import { PolicyChip } from '@/components/policy-chip'
import { ReasonChips } from '@/components/reason-chips'
import { Button } from '@/components/ui/button'
import type { Tone } from '@/lib/tones'
import { describeJobScope } from '@/lib/jobs'
import {
  defaultDecision,
  gapDecision,
  ids,
  jobs,
  lookups,
  manyDecision,
  networkError,
  people,
  pinnedDecision,
  policyNames,
  priorityDecision,
  priorityRequiredError,
  prioritySpecificity,
  priyaView,
  stalePreviewError,
  tieDecision,
  validationError,
} from './samples'

const TONES: Tone[] = ['neutral', 'info', 'success', 'warning', 'danger', 'pin']

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h2 className="text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
      {title}
    </h2>
    {children}
  </section>
)

const Card = ({ title, children }: { title?: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5">
    {title ? <h3 className="text-base font-semibold">{title}</h3> : null}
    {children}
  </div>
)

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-col gap-2 border-t pt-3 first:border-t-0 first:pt-0">
    <span className="text-[13px] text-muted-foreground">{label}</span>
    <div className="flex flex-wrap items-center gap-2">{children}</div>
  </div>
)

const STEPPERS = [
  { title: 'Priya Sharma · Pay schedule', decision: prioritySpecificity, cardinality: 'one' },
  { title: 'Grace Chen · Vacation', decision: priorityDecision, cardinality: 'one' },
  { title: 'Omar Haddad · Pay schedule', decision: pinnedDecision, cardinality: 'one' },
  { title: 'Tie · Pay schedule', decision: tieDecision, cardinality: 'one' },
  { title: 'Maya Patel · Pay schedule', decision: defaultDecision, cardinality: 'one' },
  { title: 'Lukas Weber · Holiday calendar', decision: gapDecision, cardinality: 'one' },
  { title: 'Sam Lee · App access', decision: manyDecision, cardinality: 'many' },
] as const

/** HR-only design-system page: every shared component with realistic sample data. */
export const GalleryPage = () => {
  const [date, setDate] = useState('2026-12-06')
  const [selectedTile, setSelectedTile] = useState('gaps')

  return (
    <>
      <PageHeader
        title="Design system"
        back={{ to: '/today', label: 'Today' }}
        meta={
          <>
            <Chip tone="info">Shared components</Chip>
            <Chip tone="neutral">Sample data</Chip>
          </>
        }
        actions={
          <>
            <Button variant="outline" className="h-10 md:h-9">
              <SearchIcon aria-hidden="true" />
              Secondary
            </Button>
            <Button className="h-10 md:h-9">
              <PlusIcon aria-hidden="true" />
              Primary action
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-8">
        <Section title="Count tiles">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
            <CountTile
              label="People with no policy"
              count={3}
              tone="danger"
              people={people.slice(3, 6)}
              action={{ label: 'Show them', onClick: () => setSelectedTile('gaps') }}
              selected={selectedTile === 'gaps'}
            />
            <CountTile
              label="Need a priority"
              count={2}
              tone="warning"
              total={24}
              action={{ label: 'Show them', onClick: () => setSelectedTile('ties') }}
              selected={selectedTile === 'ties'}
            />
            <CountTile label="Set by HR" count={7} tone="pin" people={people} total={24} />
            <CountTile label="On company default" count={4} tone="neutral" total={24} />
            <CountTile label="Changes today" count={12} tone="info" people={people} />
            <CountTile label="Updates done" count={5} tone="success" />
            <CountTile label="Updates that failed" count={0} tone="danger" />
          </div>
        </Section>

        <Section title="Count bar">
          <Card title="Matches today">
            <CountBar
              height={14}
              segments={[
                { value: 14, tone: 'success', label: 'Get this rule' },
                { value: 3, tone: 'warning', label: 'Tie: needs a priority' },
                { value: 2, tone: 'pin', label: 'Set by HR' },
                { value: 5, tone: 'neutral', label: 'Unchanged' },
              ]}
            />
            <CountBar
              segments={[
                { value: 0, tone: 'success', label: 'Moving' },
                { value: 0, tone: 'danger', label: 'Losing a policy' },
              ]}
            />
          </Card>
        </Section>

        <Section title="Chips">
          <Card>
            <Row label="Tones">
              {TONES.map((tone) => (
                <Chip key={tone} tone={tone}>
                  {tone}
                </Chip>
              ))}
              <Chip tone="info" size="sm">
                Small
              </Chip>
              <Chip tone="neutral" shape="square">
                Square
              </Chip>
              <Chip tone="info">A policy name that is far too long to fit in one chip</Chip>
            </Row>
            <Row label="Policy chips">
              <PolicyChip name="Semi-monthly" source="rule" />
              <PolicyChip name="Monthly" source="override" />
              <PolicyChip name="Monthly" source="default" />
              <PolicyChip name="Slack" size="sm" />
            </Row>
            <Row label="Change chips">
              <ChangeChip from={['Bi-weekly']} to={['Semi-monthly']} />
              <ChangeChip from={[]} to={['US holidays']} />
              <ChangeChip from={['Slack', 'Figma']} to={['Slack']} />
              <ChangeChip from={['Monthly']} to={[]} />
            </Row>
            <Row label="Conditions">
              <ConditionChips field="state" operator="is" values={['CA']} lookups={lookups} />
              <ConditionChips
                field="department_id"
                operator="any_of"
                values={[ids.engineering, ids.sales]}
                lookups={lookups}
              />
              <ConditionChips
                field="tenure_months"
                operator="gte"
                values={[24]}
                lookups={lookups}
              />
              <ConditionChips field="employmentType" operator="is_not" values={['contractor']} />
              <ConditionChips field="department_id" operator="is" values={[ids.engineering]} />
            </Row>
            <Row label="Reasons (HR, with names)">
              <ReasonChips view={priyaView} lookups={lookups} />
            </Row>
            <Row label="Reasons (employee view, no lookups)">
              <ReasonChips decision={tieDecision} policyNames={policyNames} />
            </Row>
            <Row label="Reasons: pinned, gap, default, any number with a removal">
              <ReasonChips decision={pinnedDecision} policyNames={policyNames} />
              <ReasonChips decision={gapDecision} policyNames={policyNames} />
              <ReasonChips decision={defaultDecision} policyNames={policyNames} />
              <ReasonChips decision={manyDecision} policyNames={policyNames} lookups={lookups} />
            </Row>
          </Card>
        </Section>

        <Section title="People">
          <Card>
            <Row label="Avatar stack">
              <AvatarStack people={people} />
              <AvatarStack people={people.slice(0, 3)} size="sm" total={42} />
            </Row>
            <Row label="Person links">
              <PersonLink id={ids.priya} name="Priya Sharma" />
              <PersonLink id={ids.sam} name="Sam Lee" date="2026-12-07" />
            </Row>
          </Card>
        </Section>

        <Section title="Why? stepper">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {STEPPERS.map((sample) => (
              <Card key={sample.title} title={sample.title}>
                <DecisionStepper
                  decision={sample.decision}
                  cardinality={sample.cardinality}
                  policyNames={policyNames}
                  lookups={lookups}
                />
              </Card>
            ))}
          </div>
        </Section>

        <Section title="Updates (job progress)">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
            {jobs.map((sample) => (
              <JobProgressView
                key={sample.label}
                job={sample.job}
                label={`${sample.label}: ${describeJobScope(sample.job, lookups)}`}
              />
            ))}
          </div>
        </Section>

        <Section title="Errors">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ErrorNote error={stalePreviewError} onRetry={() => undefined} />
            <ErrorNote error={priorityRequiredError} />
            <ErrorNote error={validationError} />
            <ErrorNote error={networkError} onRetry={() => undefined} variant="inline" />
            <ErrorNote error={new Error('boom')} variant="inline" />
          </div>
        </Section>

        <Section title="Forms">
          <Card>
            <DateField
              label="Effective from"
              value={date}
              onChange={setDate}
              min="2026-01-01"
              required
            />
            <DateField
              label="Last day"
              value=""
              onChange={() => undefined}
              description="The last day this person works."
              error="Pick a date on or after today."
            />
          </Card>
        </Section>

        <Section title="Empty and loading">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <EmptyState
              title="No changes on this date"
              description="Nobody's policies change on 6 Dec 2026."
              action={
                <Button variant="outline" className="h-10 md:h-9">
                  Pick another date
                </Button>
              }
            />
            <LoadingBlock rows={3} />
          </div>
        </Section>
      </div>
    </>
  )
}
