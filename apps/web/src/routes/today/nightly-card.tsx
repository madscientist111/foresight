import {
  NightlyRunResultSchema,
  type NightlyRunResult,
  type RunNightly,
} from '@foresight/contracts'
import { useForm } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleCheckIcon } from 'lucide-react'
import { DateField } from '@/components/date-field'
import { ErrorNote } from '@/components/error-note'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { api } from '@/lib/api'
import { addDays, formatDateLong, plural } from '@/lib/format'
import { Card, Section } from './parts'

const resultText = (result: NightlyRunResult) =>
  result.runDates.length === 0
    ? `Already up to date for ${formatDateLong(result.today)}.`
    : `Caught up to ${formatDateLong(result.today)} · ${plural(result.jobIds.length, 'update', 'updates')} queued`

const NightlyForm = ({
  today,
  pending,
  onRun,
}: {
  today: string
  pending: boolean
  onRun: (body: RunNightly) => void
}) => {
  const form = useForm({
    defaultValues: { date: addDays(today, 1) },
    onSubmit: ({ value }) => onRun({ date: value.date }),
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-3.5"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.Field
        name="date"
        validators={{ onSubmit: ({ value }) => (value ? undefined : 'Pick a date.') }}
      >
        {(field) => (
          <DateField
            label="Run up to"
            value={field.state.value}
            onChange={field.handleChange}
            error={
              field.state.meta.errors.length > 0 ? field.state.meta.errors.join(' ') : undefined
            }
          />
        )}
      </form.Field>
      <Button type="submit" className="h-10 w-full sm:w-fit md:h-9" disabled={pending}>
        {pending ? <Spinner /> : null}
        Run nightly update
      </Button>
    </form>
  )
}

/**
 * Demo control: runs the nightly catch-up up to a date, which moves the server's "today".
 * Every query is refreshed afterwards because the clock moved.
 */
export const NightlyCard = ({ today }: { today: string }) => {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: (body: RunNightly) => api.post('/admin/nightly', body, NightlyRunResultSchema),
    onSuccess: () => queryClient.invalidateQueries(),
  })

  return (
    <Section label="Demo">
      <Card>
        <h3 className="text-base font-semibold">Run the nightly update</h3>
        <p className="text-sm text-muted-foreground">
          Moves the demo clock forward and applies every change due up to that date.
        </p>
        {/* A new "today" starts the form again from the next day. */}
        <NightlyForm
          key={today}
          today={today}
          pending={mutation.isPending}
          onRun={(body) => mutation.mutate(body)}
        />
        {mutation.data ? (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg border border-success-border bg-success-soft px-3 py-2.5 text-sm font-medium text-success-foreground"
          >
            <CircleCheckIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {resultText(mutation.data)}
          </p>
        ) : null}
        {mutation.error ? <ErrorNote error={mutation.error} variant="inline" /> : null}
      </Card>
    </Section>
  )
}
