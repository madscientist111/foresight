import {
  OffboardPreviewResponseSchema,
  OffboardResponseSchema,
  type EmployeeDetail,
  type OffboardPreviewBody,
} from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import { DateField } from '@/components/date-field'
import { ErrorNote } from '@/components/error-note'
import { JobProgress } from '@/components/job-progress'
import { LoadingBlock } from '@/components/loading-block'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { api } from '@/lib/api'
import { fieldErrorsFor } from '@/lib/error-copy'
import { formatDateLong } from '@/lib/format'
import { useLookups, type Lookups } from '@/lib/lookups'
import { useToday } from '@/lib/session'
import { ImpactList } from './impact-list'
import { ActionDialog, DialogButtons } from './parts'
import { usePreviewedWrite } from './write-flow'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

type BodyProps = {
  employee: EmployeeDetail
  today: string
  lookups: Lookups
  onClose: () => void
}

const OffboardBody = ({ employee, today, lookups, onClose }: BodyProps) => {
  const form = useForm({ defaultValues: { lastDay: today } })
  const lastDay = useStore(form.store, (state) => state.values.lastDay)
  const flow = usePreviewedWrite<OffboardPreviewBody>({
    preview: (body) =>
      api.post(`/employees/${employee.id}/offboard/preview`, body, OffboardPreviewResponseSchema),
    save: (body, fingerprint) =>
      api.post(
        `/employees/${employee.id}/offboard`,
        { ...body, fingerprint },
        OffboardResponseSchema,
      ),
    onFinished: onClose,
  })

  if (flow.step === 'job' && flow.jobId) {
    return <JobProgress jobId={flow.jobId} label="Ending their policies" onDone={flow.finish} />
  }

  if (flow.step === 'confirm' && flow.preview) {
    return (
      <>
        <p className="text-sm">{`Last day: ${formatDateLong(lastDay)}. From the day after, ${employee.fullName} has no policies.`}</p>
        {flow.confirmErrors.map((error, index) => (
          <ErrorNote key={index} error={error} variant="inline" />
        ))}
        <ImpactList
          changes={flow.preview.changes}
          lookups={lookups}
          refreshing={flow.isChecking}
          emptyLabel="Ends"
        />
        <DialogButtons>
          <Button type="button" variant="outline" className="h-10 md:h-9" onClick={flow.back}>
            Back
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="h-10 md:h-9"
            disabled={flow.isSaving || flow.isChecking}
            onClick={flow.confirm}
          >
            {flow.isSaving ? <Spinner /> : null}
            Offboard
          </Button>
        </DialogButtons>
      </>
    )
  }

  const valid = ISO_DAY.test(lastDay)
  const errors = fieldErrorsFor(flow.formError, 'body')

  return (
    <form
      noValidate
      aria-label="Offboard"
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (valid) flow.check({ lastDay })
      }}
    >
      <form.Field name="lastDay">
        {(field) => (
          <DateField
            id="offboard-last-day"
            label="Last day"
            required
            value={field.state.value}
            onChange={field.handleChange}
            error={errors.lastDay}
          />
        )}
      </form.Field>
      {flow.formError ? <ErrorNote error={flow.formError} variant="inline" /> : null}
      <DialogButtons>
        <Button type="button" variant="outline" className="h-10 md:h-9" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" className="h-10 md:h-9" disabled={!valid || flow.isChecking}>
          {flow.isChecking ? <Spinner /> : null}
          Check the impact
        </Button>
      </DialogButtons>
    </form>
  )
}

type OffboardDialogProps = {
  employee: EmployeeDetail
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** "Offboard": pick the last day, see which policies end, confirm. */
export const OffboardDialog = ({ employee, open, onOpenChange }: OffboardDialogProps) => {
  const { lookups, error: lookupsError } = useLookups()
  const today = useToday()
  const error = today.error ?? lookupsError

  const content = () => {
    if (error) {
      return <ErrorNote error={error} variant="inline" onRetry={() => void today.refetch()} />
    }
    if (!today.today || !lookups) return <LoadingBlock rows={2} />
    return (
      <OffboardBody
        employee={employee}
        today={today.today}
        lookups={lookups}
        onClose={() => onOpenChange(false)}
      />
    )
  }

  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Offboard ${employee.fullName}`}
      description="Their record ends after the last day, and every policy ends with it."
      wide
    >
      {content()}
    </ActionDialog>
  )
}
