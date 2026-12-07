import { ArrowRightIcon } from 'lucide-react'
import { Chip } from './chip'

type ChangeChipProps = { from: string[]; to: string[]; emptyLabel?: string }

const Side = ({
  names,
  tone,
  emptyLabel,
}: {
  names: string[]
  tone: 'neutral' | 'info'
  emptyLabel: string
}) =>
  names.length === 0 ? (
    <Chip tone="danger">{emptyLabel}</Chip>
  ) : (
    <>
      {names.map((name) => (
        <Chip key={name} tone={tone}>
          {name}
        </Chip>
      ))}
    </>
  )

/** Old -> new: what it was (grey), an arrow, what it becomes (blue). */
export const ChangeChip = ({ from, to, emptyLabel = 'No policy' }: ChangeChipProps) => (
  <span className="inline-flex max-w-full flex-wrap items-center gap-2">
    <Side names={from} tone="neutral" emptyLabel={emptyLabel} />
    <ArrowRightIcon
      role="img"
      aria-label="changes to"
      className="size-4 shrink-0 text-muted-foreground"
    />
    <Side names={to} tone="info" emptyLabel={emptyLabel} />
  </span>
)
