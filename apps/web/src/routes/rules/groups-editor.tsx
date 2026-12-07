import { Fragment, type ReactNode } from 'react'
import type { RuleField } from '@foresight/contracts'
import { PlusIcon, Trash2Icon } from 'lucide-react'
import { Chip } from '@/components/chip'
import { Button } from '@/components/ui/button'
import type { Lookups } from '@/lib/lookups'
import { cn } from '@/lib/utils'
import { conditionGroupLabel } from '@/lib/vocabulary'
import { ConditionRow } from './condition-row'
import { emptyCondition, emptyGroup, type ConditionValues, type GroupValues } from './draft'

// "To people who match" (include groups joined by "or", conditions in a group joined by "and")
// and "Except" (exclude groups, which beat every include group).

type GroupsEditorProps = {
  groups: GroupValues[]
  onChange: (groups: GroupValues[]) => void
  fields: RuleField[]
  lookups: Lookups
  countries: string[]
}

const OrPill = () => (
  <div className="flex items-center gap-3" aria-hidden="true">
    <span className="h-px flex-1 bg-border" />
    <span className="rounded-full border bg-muted px-3 py-0.5 text-xs font-semibold text-muted-foreground uppercase">
      or
    </span>
    <span className="h-px flex-1 bg-border" />
  </div>
)

type GroupCardProps = {
  title: string
  group: GroupValues
  tone: 'plain' | 'danger'
  fields: RuleField[]
  lookups: Lookups
  countries: string[]
  onChange: (group: GroupValues) => void
  onRemove?: () => void
  emptyText?: string
}

const GroupCard = ({
  title,
  group,
  tone,
  fields,
  lookups,
  countries,
  onChange,
  onRemove,
  emptyText,
}: GroupCardProps) => {
  const setCondition = (index: number, condition: ConditionValues) =>
    onChange({
      ...group,
      conditions: group.conditions.map((item, at) => (at === index ? condition : item)),
    })
  const removeCondition = (index: number) =>
    onChange({ ...group, conditions: group.conditions.filter((_, at) => at !== index) })

  return (
    <section
      aria-label={title}
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-lg border p-3 md:p-4',
        tone === 'danger' ? 'border-danger-border bg-card' : 'bg-background',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 text-muted-foreground md:h-8"
            aria-label={`Remove ${title.toLowerCase()}`}
            onClick={onRemove}
          >
            <Trash2Icon aria-hidden="true" />
            Remove
          </Button>
        ) : null}
      </div>
      {group.conditions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-3">
          {group.conditions.map((condition, index) => (
            <ConditionRow
              key={condition.key}
              index={index}
              condition={condition}
              fields={fields}
              lookups={lookups}
              countries={countries}
              onChange={(next) => setCondition(index, next)}
              onRemove={() => removeCondition(index)}
            />
          ))}
        </ul>
      )}
      {group.conditions.length > 1 ? (
        <p className="text-[13px] text-muted-foreground">A person must match every condition.</p>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        className="h-10 w-fit md:h-9"
        onClick={() => onChange({ ...group, conditions: [...group.conditions, emptyCondition()] })}
      >
        <PlusIcon aria-hidden="true" />
        Condition
      </Button>
    </section>
  )
}

const Card = ({
  title,
  aside,
  children,
  className,
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
  className?: string
}) => (
  <section
    aria-label={title}
    className={cn('flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5', className)}
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">{title}</h2>
      {aside}
    </div>
    {children}
  </section>
)

export const GroupsEditor = ({
  groups,
  onChange,
  fields,
  lookups,
  countries,
}: GroupsEditorProps) => {
  const includes = groups.filter((group) => group.kind === 'include')
  const excludes = groups.filter((group) => group.kind === 'exclude')

  const replace = (key: string, next: GroupValues) => {
    // An exception with no condition left would leave nobody out: drop it with its last row.
    if (next.kind === 'exclude' && next.conditions.length === 0) {
      onChange(groups.filter((group) => group.key !== key))
      return
    }
    onChange(groups.map((group) => (group.key === key ? next : group)))
  }
  const remove = (key: string) => onChange(groups.filter((group) => group.key !== key))

  return (
    <>
      <Card title="To people who match">
        <div className="flex min-w-0 flex-col gap-3">
          {includes.map((group, index) => (
            <Fragment key={group.key}>
              {index > 0 ? <OrPill /> : null}
              <GroupCard
                title={`Group ${index + 1}`}
                group={group}
                tone="plain"
                fields={fields}
                lookups={lookups}
                countries={countries}
                onChange={(next) => replace(group.key, next)}
                onRemove={includes.length > 1 ? () => remove(group.key) : undefined}
                emptyText="No conditions: everyone matches this group."
              />
            </Fragment>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-10 w-fit md:h-9"
          onClick={() => onChange([...groups, emptyGroup('include')])}
        >
          <PlusIcon aria-hidden="true" />
          Or group
        </Button>
      </Card>

      <Card
        title={conditionGroupLabel('exclude')}
        className="border-danger-border bg-danger-soft/40"
        aside={
          <Chip tone="danger" size="sm">
            beats every group
          </Chip>
        }
      >
        {excludes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nobody is left out. Add an exception to leave some people out even when they match.
          </p>
        ) : (
          <div className="flex min-w-0 flex-col gap-3">
            {excludes.map((group, index) => (
              <Fragment key={group.key}>
                {index > 0 ? <OrPill /> : null}
                <GroupCard
                  title={`Exception ${index + 1}`}
                  group={group}
                  tone="danger"
                  fields={fields}
                  lookups={lookups}
                  countries={countries}
                  onChange={(next) => replace(group.key, next)}
                  onRemove={() => remove(group.key)}
                />
              </Fragment>
            ))}
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          className="h-10 w-fit bg-card md:h-9"
          onClick={() => onChange([...groups, emptyGroup('exclude')])}
        >
          <PlusIcon aria-hidden="true" />
          Exception
        </Button>
      </Card>
    </>
  )
}
