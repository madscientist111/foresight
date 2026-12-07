import type { RuleOverlap, RulePreviewChange } from '@foresight/contracts'
import { TriangleAlertIcon } from 'lucide-react'
import { AvatarStack } from '@/components/avatar-stack'
import { ChangeChip } from '@/components/change-chip'
import { Chip, type Tone } from '@/components/chip'
import { PersonLink } from '@/components/person-link'
import { plural } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { softToneClass } from '@/lib/tones'
import { cn } from '@/lib/utils'
import { overlapOutcomeLabel } from '@/lib/vocabulary'
import { groupChanges, policyNames, type ChangeGroup } from './draft'

// The parts of a rule's impact, shared by the live preview beside the editor and the confirm
// dialog: who changes (old -> new per category), the rules it overlaps with, and warnings.

const categoryName = (id: string, lookups: Lookups) =>
  lookups.categories.get(id)?.name ?? 'A category'

const peopleOf = (ids: string[], lookups: Lookups) =>
  ids.map((id) => ({ id, name: lookups.employees.get(id) ?? 'Someone' }))

const ChangeGroupRow = ({ group, lookups }: { group: ChangeGroup; lookups: Lookups }) => (
  <li
    data-testid="change-group"
    className="flex min-w-0 flex-col gap-2 border-t py-3 first:border-t-0 first:pt-0 last:pb-0"
  >
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <AvatarStack people={peopleOf(group.employeeIds, lookups)} size="sm" max={4} />
      <span className="text-sm font-medium">{`${group.employeeIds.length} move`}</span>
      <span className="text-[13px] text-muted-foreground">
        {categoryName(group.categoryId, lookups)}
      </span>
    </div>
    <ChangeChip
      from={policyNames(group.fromPolicyIds, lookups)}
      to={policyNames(group.toPolicyIds, lookups)}
    />
  </li>
)

type WhoChangesProps = { changes: RulePreviewChange[]; lookups: Lookups; max?: number }

/** One row per (category, old -> new), biggest first, then "+N more". */
export const WhoChanges = ({ changes, lookups, max }: WhoChangesProps) => {
  const groups = groupChanges(changes)
  if (groups.length === 0) {
    return <p className="text-sm text-muted-foreground">Nobody's policies change.</p>
  }
  const shown = max === undefined ? groups : groups.slice(0, max)
  const more = groups.length - shown.length
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ul className="flex min-w-0 flex-col" aria-label="Who changes">
        {shown.map((group) => (
          <ChangeGroupRow key={group.key} group={group} lookups={lookups} />
        ))}
      </ul>
      {more > 0 ? (
        <span className="text-[13px] text-muted-foreground">{`+${more} more`}</span>
      ) : null}
    </div>
  )
}

const OUTCOME_TONE: Record<RuleOverlap['outcome'], Tone> = {
  wins: 'success',
  loses: 'neutral',
  tie: 'warning',
}

/** Other rules that match the same people in a one-per-person category. */
export const Overlaps = ({ overlaps }: { overlaps: RuleOverlap[] }) => {
  if (overlaps.length === 0) return null
  const tie = overlaps.some((overlap) => overlap.outcome === 'tie')
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
        Overlaps with
      </h3>
      <ul className="flex min-w-0 flex-col gap-2" aria-label="Overlaps with other rules">
        {overlaps.map((overlap) => (
          <li
            key={overlap.ruleId}
            data-testid="overlap"
            className="flex min-w-0 flex-wrap items-center gap-2"
          >
            <span className="min-w-0 text-sm font-medium break-words">{overlap.ruleName}</span>
            <Chip tone={OUTCOME_TONE[overlap.outcome]} size="sm">
              {overlapOutcomeLabel(overlap.outcome)}
            </Chip>
            <Chip size="sm">{`${plural(overlap.count, 'person', 'people')} in both`}</Chip>
          </li>
        ))}
      </ul>
      {tie ? (
        <p className="text-[13px] text-warning-foreground">
          Give this rule a priority (below) to decide who wins.
        </p>
      ) : null}
    </div>
  )
}

export const Warnings = ({ warnings }: { warnings: string[] }) =>
  warnings.length === 0 ? null : (
    <ul className="flex min-w-0 flex-col gap-2" aria-label="Warnings">
      {warnings.map((warning) => (
        <li
          key={warning}
          role="note"
          className={cn(
            'flex min-w-0 items-start gap-2 rounded-lg border px-3 py-2.5 text-sm',
            softToneClass.warning,
          )}
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{warning}</span>
        </li>
      ))}
    </ul>
  )

/** Every person and their change, for "Show everyone". */
export const EveryoneList = ({
  changes,
  lookups,
}: {
  changes: RulePreviewChange[]
  lookups: Lookups
}) => (
  <ul className="flex min-w-0 flex-col" aria-label="Everyone affected">
    {changes
      .map((change) => ({ change, name: lookups.employees.get(change.employeeId) ?? 'Someone' }))
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map(({ change, name }) => (
        <li
          key={`${change.employeeId}-${change.categoryId}`}
          className="flex min-w-0 flex-col gap-2 border-t py-2.5 first:border-t-0 md:flex-row md:items-center md:justify-between"
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <PersonLink id={change.employeeId} name={name} />
            <span className="pl-8 text-[13px] text-muted-foreground">
              {categoryName(change.categoryId, lookups)}
            </span>
          </div>
          <ChangeChip
            from={policyNames(change.fromPolicyIds, lookups)}
            to={policyNames(change.toPolicyIds, lookups)}
          />
        </li>
      ))}
  </ul>
)
