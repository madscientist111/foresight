import { CircleAlertIcon, RotateCwIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isApiError } from '@/lib/api'
import { errorCopyFor } from '@/lib/error-copy'
import { cn } from '@/lib/utils'
import { fieldLabel } from '@/lib/vocabulary'

type ErrorNoteProps = { error: unknown; onRetry?: () => void; variant?: 'inline' | 'block' }

// `body.attributes.country` -> "Country"; `body.conditions.0.values` -> "Values".
const pathLabel = (path: string) => {
  const last = path
    .split('.')
    .filter((part) => !/^\d+$/.test(part))
    .at(-1)
  return last ? fieldLabel(last) : 'Field'
}

/** What went wrong in plain words, field errors, "Try again", and the reference in fine print. */
export const ErrorNote = ({ error, onRetry, variant = 'block' }: ErrorNoteProps) => {
  const copy = errorCopyFor(error)
  const apiError = isApiError(error) ? error : null
  const detail = copy.showDetail ? apiError?.detail : null
  const fieldErrors = apiError?.errors ?? []
  return (
    <div
      role="alert"
      className={cn(
        'flex min-w-0 gap-3 rounded-xl border border-danger-border bg-danger-soft text-danger-foreground',
        variant === 'block' ? 'p-4 md:p-5' : 'rounded-lg px-3 py-2.5',
      )}
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">
        <p className="font-medium">{copy.message}</p>
        {detail ? <p className="break-words">{detail}</p> : null}
        {fieldErrors.length > 0 ? (
          <ul className="list-disc pl-5">
            {fieldErrors.map((item) => (
              <li key={`${item.path}-${item.message}`} className="break-words">
                {`${pathLabel(item.path)}: ${item.message}`}
              </li>
            ))}
          </ul>
        ) : null}
        {onRetry ? (
          <Button
            type="button"
            variant="outline"
            onClick={onRetry}
            className="mt-1 h-10 w-fit bg-card md:h-9"
          >
            <RotateCwIcon aria-hidden="true" />
            Try again
          </Button>
        ) : null}
        {apiError?.requestId ? (
          <p className="font-mono text-[11px] break-all opacity-80">{`Reference: ${apiError.requestId}`}</p>
        ) : null}
      </div>
    </div>
  )
}
