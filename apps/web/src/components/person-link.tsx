import { Link } from 'react-router'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { initials } from '@/lib/format'
import { avatarTone, softToneClass } from '@/lib/tones'
import { cn } from '@/lib/utils'

type PersonLinkProps = { id: string; name: string; date?: string }

/** A person's avatar and name, linking to their page (on the date being looked at). */
export const PersonLink = ({ id, name, date }: PersonLinkProps) => (
  <Link
    to={date ? `/people/${id}?date=${date}` : `/people/${id}`}
    className="inline-flex max-w-full min-w-0 items-center gap-2 rounded-md font-medium text-foreground hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
  >
    <Avatar className="size-6">
      <AvatarFallback
        className={cn('size-6 text-[10px] font-semibold border', softToneClass[avatarTone(id)])}
      >
        {initials(name)}
      </AvatarFallback>
    </Avatar>
    <span className="truncate">{name}</span>
  </Link>
)
