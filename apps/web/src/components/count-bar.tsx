import type { Tone } from '@/lib/tones'
import { solidBgClass } from '@/lib/tones'
import { cn } from '@/lib/utils'

type Segment = { value: number; tone: Tone; label: string }
type CountBarProps = { segments: Segment[]; height?: 8 | 14 | 18 }

const HEIGHT = { 8: 'h-2', 14: 'h-3.5', 18: 'h-[18px]' } as const

/** The stacked bar with its key underneath (label + value per segment). */
export const CountBar = ({ segments, height = 8 }: CountBarProps) => {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0)
  const summary = segments.map((segment) => `${segment.label}: ${segment.value}`).join(', ')
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div
        role="img"
        aria-label={summary}
        className={cn('flex w-full gap-0.5 overflow-hidden rounded-full bg-muted', HEIGHT[height])}
      >
        {total > 0
          ? segments
              .filter((segment) => segment.value > 0)
              .map((segment) => (
                <span
                  key={segment.label}
                  className={cn(
                    'h-full first:rounded-l-full last:rounded-r-full',
                    solidBgClass[segment.tone],
                  )}
                  style={{ width: `${(segment.value / total) * 100}%` }}
                />
              ))
          : null}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
        {segments.map((segment) => (
          <li key={segment.label} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn('size-2.5 shrink-0 rounded-full', solidBgClass[segment.tone])}
            />
            <span className="text-muted-foreground">{segment.label}</span>
            <span className="font-semibold tabular-nums">{segment.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
