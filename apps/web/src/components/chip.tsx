import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { softToneClass, type Tone } from '@/lib/tones'

export type { Tone } from '@/lib/tones'

type ChipProps = {
  tone?: Tone
  shape?: 'pill' | 'square'
  size?: 'sm' | 'md'
  icon?: ReactNode
  children: ReactNode
  title?: string
}

const LONG = 28

/** The base pill: soft fill, tone text, 1px border; long text truncates and keeps a title. */
export const Chip = ({
  tone = 'neutral',
  shape = 'pill',
  size = 'md',
  icon,
  children,
  title,
}: ChipProps) => (
  <span
    title={title ?? (typeof children === 'string' && children.length > LONG ? children : undefined)}
    className={cn(
      'inline-flex max-w-full min-w-0 shrink-0 items-center gap-1 border font-medium whitespace-nowrap',
      shape === 'pill' ? 'rounded-full' : 'rounded-md',
      size === 'sm' ? 'h-6 px-2 text-xs' : 'h-7 px-2.5 text-[13px]',
      softToneClass[tone],
    )}
  >
    {icon ? (
      <span aria-hidden="true" className="flex shrink-0 [&_svg]:size-3.5">
        {icon}
      </span>
    ) : null}
    <span className="max-w-[28ch] truncate">{children}</span>
  </span>
)
