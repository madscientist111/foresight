import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// Local layout pieces for the Today page: a section label over a card, and the card itself.

export const Section = ({
  label,
  children,
  className,
}: {
  label: string
  children: ReactNode
  className?: string
}) => (
  <section aria-label={label} className={cn('flex min-w-0 flex-col gap-3', className)}>
    <h2 className="text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
      {label}
    </h2>
    {children}
  </section>
)

export const Card = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div
    className={cn('flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5', className)}
  >
    {children}
  </div>
)

/** One list row inside a card: a top border between rows, 12px vertical padding. */
export const Row = ({ children }: { children: ReactNode }) => (
  <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
    {children}
  </li>
)
