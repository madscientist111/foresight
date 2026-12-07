import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { initials } from '@/lib/format'
import type { Person } from '@/lib/lookups'
import { avatarTone, softToneClass } from '@/lib/tones'
import { cn } from '@/lib/utils'

type AvatarStackProps = { people: Person[]; max?: number; size?: 'sm' | 'md'; total?: number }

const describe = (names: string[], more: number) => {
  const listed = names.join(', ')
  return more > 0 ? `${listed} and ${more} more` : listed
}

/** Overlapping initials, then "+N" (from `total` when the list is only a sample). */
export const AvatarStack = ({ people, max = 5, size = 'md', total }: AvatarStackProps) => {
  const shown = people.slice(0, max)
  const more = Math.max((total ?? people.length) - shown.length, 0)
  const box = size === 'sm' ? 'size-6 text-[10px]' : 'size-8 text-xs'
  return (
    <div
      role="group"
      aria-label={describe(
        shown.map((person) => person.name),
        more,
      )}
      className={cn('flex items-center', size === 'sm' ? '-space-x-1' : '-space-x-2')}
    >
      {shown.map((person) => (
        <Tooltip key={person.id}>
          <TooltipTrigger asChild>
            <span className="rounded-full ring-2 ring-card">
              <Avatar className={box}>
                <AvatarFallback
                  className={cn('border font-semibold', box, softToneClass[avatarTone(person.id)])}
                >
                  {initials(person.name)}
                </AvatarFallback>
              </Avatar>
            </span>
          </TooltipTrigger>
          <TooltipContent>{person.name}</TooltipContent>
        </Tooltip>
      ))}
      {more > 0 ? (
        <span
          className={cn(
            'flex shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-muted-foreground ring-2 ring-card',
            box,
          )}
        >
          {`+${more}`}
        </span>
      ) : null}
    </div>
  )
}
