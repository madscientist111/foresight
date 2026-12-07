import { Spinner } from '@/components/ui/spinner'

/** The whole page waits (the session check before anything else renders). */
export const FullPageSpinner = () => (
  <div className="flex min-h-dvh items-center justify-center bg-background">
    <Spinner className="size-6 text-muted-foreground" />
  </div>
)
