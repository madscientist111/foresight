import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { Person } from '@/lib/lookups'
import { edgeClass, solidBgClass, solidTextClass, type Tone } from '@/lib/tones'
import { cn } from '@/lib/utils'
import { AvatarStack } from './avatar-stack'

type CountTileProps = {
  label: string
  count: number
  tone: Tone
  total?: number
  people?: Person[]
  action?: { label: string; onClick?: () => void; to?: string }
  selected?: boolean
}

const tileClass = (tone: Tone, interactive: boolean, selected: boolean) =>
  cn(
    'flex h-full min-w-0 flex-col gap-3 rounded-xl border border-l-[5px] bg-card p-4 text-left md:p-5',
    edgeClass[tone],
    interactive &&
      'cursor-pointer transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
    selected && 'ring-2 ring-primary',
  )

/** A number first: the count in display type, its label, an optional bar, people and action. */
export const CountTile = ({
  label,
  count,
  tone,
  total,
  people,
  action,
  selected,
}: CountTileProps) => {
  const shownTone: Tone = count === 0 ? 'neutral' : tone
  const share = total && total > 0 ? Math.min(count / total, 1) : null
  const body: ReactNode = (
    <>
      <div className="flex items-end gap-2">
        <span
          className={cn(
            'text-[44px] leading-none font-bold tracking-tight tabular-nums',
            solidTextClass[shownTone],
          )}
        >
          {count}
        </span>
        {total !== undefined ? (
          <span className="pb-1 text-sm text-muted-foreground">{`of ${total}`}</span>
        ) : null}
      </div>
      <span className="text-sm font-medium text-foreground">{label}</span>
      {share !== null ? (
        <span className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <span
            className={cn('block h-full rounded-full', solidBgClass[shownTone])}
            style={{ width: `${share * 100}%` }}
          />
        </span>
      ) : null}
      {people && people.length > 0 ? <AvatarStack people={people} size="sm" total={count} /> : null}
      {action ? (
        <span className="mt-auto inline-flex h-9 w-fit items-center rounded-lg border border-input bg-background px-3 text-[13px] font-medium text-foreground">
          {action.label}
        </span>
      ) : null}
    </>
  )

  if (action?.to) {
    return (
      <Link
        to={action.to}
        className={tileClass(tone, true, Boolean(selected))}
        aria-current={selected ? 'true' : undefined}
      >
        {body}
      </Link>
    )
  }
  if (action?.onClick) {
    return (
      <button
        type="button"
        onClick={action.onClick}
        className={tileClass(tone, true, Boolean(selected))}
        aria-pressed={selected ?? false}
      >
        {body}
      </button>
    )
  }
  return <div className={tileClass(tone, false, Boolean(selected))}>{body}</div>
}
