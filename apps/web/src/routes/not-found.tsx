import { Link } from 'react-router'
import { EmptyState } from '@/components/empty-state'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'

export const NotFoundPage = () => (
  <>
    <PageHeader title="Page not found" />
    <EmptyState
      title="There is nothing at this address"
      description="The link may be old or mistyped."
      action={
        <Button asChild className="h-10 md:h-9">
          <Link to="/">Go to the start page</Link>
        </Button>
      }
    />
  </>
)
