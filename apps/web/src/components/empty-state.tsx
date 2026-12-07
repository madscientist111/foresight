import type { ReactNode } from 'react'
import { InboxIcon } from 'lucide-react'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'

type EmptyStateProps = {
  title: string
  description?: string
  action?: ReactNode
  icon?: ReactNode
}

/** Nothing to show yet: a muted icon, a title, one sentence and an optional action. */
export const EmptyState = ({ title, description, action, icon }: EmptyStateProps) => (
  <div className="rounded-xl border bg-card">
    <Empty className="py-10">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="text-muted-foreground">
          {icon ?? <InboxIcon />}
        </EmptyMedia>
        <EmptyTitle className="text-base font-semibold">{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  </div>
)
