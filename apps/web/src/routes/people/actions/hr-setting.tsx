import { useState } from 'react'
import {
  CreateOverrideBodySchema,
  CreateOverrideResponseSchema,
  OverrideListSchema,
  PatchOverrideResponseSchema,
  type CategoryView,
  type CreateOverrideBody,
  type OverrideKind,
  type OverrideView,
} from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { DateField } from '@/components/date-field'
import { ErrorNote } from '@/components/error-note'
import { JobProgress } from '@/components/job-progress'
import { LoadingBlock } from '@/components/loading-block'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import { fieldErrorsFor } from '@/lib/error-copy'
import { formatRange } from '@/lib/format'
import { useLookups, type Lookups } from '@/lib/lookups'
import { invalidateAfterWrite } from '@/lib/query-client'
import { queryKeys } from '@/lib/query-keys'
import { useToday } from '@/lib/session'
import { firstStopDay, settingLabel, settingsOn } from './details-values'
import { ActionDialog, ChoiceCards, DialogButtons, FieldShell, SelectField } from './parts'
import { useFinishJob } from './write-flow'

// "Set by HR" (give or remove one policy for this person, with a reason) and "End HR setting"
// (from a day on, the rules decide again). HR words only: never the engine's names for these.

const KINDS = [
  {
    value: 'pin' as const,
    title: 'Give this policy',
    description: 'They have it whatever the rules say.',
  },
  {
    value: 'block' as const,
    title: 'Remove this policy',
    description: 'They never get it, even when a rule gives it.',
  },
]

type SetValues = {
  policyId: string
  kind: OverrideKind
  validFrom: string
  validTo: string
  reason: string
}

const createBodyOf = (employeeId: string, values: SetValues): CreateOverrideBody | null => {
  const parsed = CreateOverrideBodySchema.safeParse({
    employeeId,
    policyId: values.policyId,
    kind: values.kind,
    validFrom: values.validFrom,
    validTo: values.validTo === '' ? null : values.validTo,
    reason: values.reason,
  })
  return parsed.success ? parsed.data : null
}

type SetBodyProps = {
  employeeId: string
  view: CategoryView
  date: string
  lookups: Lookups
  onClose: () => void
}

const SetByHrBody = ({ employeeId, view, date, lookups, onClose }: SetBodyProps) => {
  const finish = useFinishJob(onClose)
  const create = useMutation({
    mutationFn: (body: CreateOverrideBody) =>
      api.post('/overrides', body, CreateOverrideResponseSchema),
  })
  const defaultValues: SetValues = {
    policyId: '',
    kind: 'pin',
    validFrom: date,
    validTo: '',
    reason: '',
  }
  const form = useForm({ defaultValues })
  const values = useStore(form.store, (state) => state.values)
  const body = createBodyOf(employeeId, values)

  if (create.data) {
    return <JobProgress jobId={create.data.jobId} label="Updating their policies" onDone={finish} />
  }

  const policies = [...lookups.policies.values()]
    .filter((policy) => policy.categoryId === view.categoryId && policy.archivedAt === null)
    .map((policy) => ({ value: policy.id, label: policy.name }))
    .toSorted((a, b) => a.label.localeCompare(b.label))
  const errors = fieldErrorsFor(create.error, 'body')

  const hint = () => {
    if (body !== null || create.isPending) return null
    if (values.policyId === '') return 'Pick a policy.'
    if (values.reason.trim() === '') return 'Say why, so others can see it later.'
    return 'Check the dates.'
  }

  return (
    <form
      noValidate
      aria-label="Set by HR"
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (body && !create.isPending) create.mutate(body)
      }}
    >
      {view.cardinality === 'many' ? (
        <form.Field name="kind">
          {(field) => (
            <ChoiceCards
              id="hr-kind"
              legend="What should change?"
              value={field.state.value}
              choices={KINDS}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
      ) : null}
      <form.Field name="policyId">
        {(field) => (
          <SelectField
            id="hr-policy"
            label="Policy"
            value={field.state.value}
            options={policies}
            onChange={field.handleChange}
            error={errors.policyId ?? errors.kind}
          />
        )}
      </form.Field>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <form.Field name="validFrom">
          {(field) => (
            <DateField
              id="hr-from"
              label="From"
              required
              value={field.state.value}
              onChange={field.handleChange}
              error={errors.validFrom}
            />
          )}
        </form.Field>
        <form.Field name="validTo">
          {(field) => (
            <DateField
              id="hr-until"
              label="Until (optional)"
              value={field.state.value}
              onChange={field.handleChange}
              description="Leave empty to keep it until someone ends it."
              error={errors.validTo}
            />
          )}
        </form.Field>
      </div>
      <form.Field name="reason">
        {(field) => (
          <FieldShell id="hr-reason" label="Reason" error={errors.reason}>
            <Textarea
              id="hr-reason"
              placeholder="For example: Contract says monthly"
              maxLength={1000}
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
              aria-required
            />
          </FieldShell>
        )}
      </form.Field>
      {create.error ? <ErrorNote error={create.error} variant="inline" /> : null}
      <DialogButtons>
        {hint() ? (
          <span className="mr-auto text-[13px] text-muted-foreground">{hint()}</span>
        ) : null}
        <Button type="button" variant="outline" className="h-10 md:h-9" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" className="h-10 md:h-9" disabled={!body || create.isPending}>
          {create.isPending ? <Spinner /> : null}
          Save
        </Button>
      </DialogButtons>
    </form>
  )
}

type DialogProps = {
  employeeId: string
  view: CategoryView
  date: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

export const SetByHrDialog = ({ employeeId, view, date, open, onOpenChange }: DialogProps) => {
  const { lookups, error } = useLookups()
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Set by HR: ${view.name}`}
      description="Decide this person's policy yourself. The rules stop deciding it for these dates."
    >
      {error ? (
        <ErrorNote error={error} variant="inline" />
      ) : lookups ? (
        <SetByHrBody
          employeeId={employeeId}
          view={view}
          date={date}
          lookups={lookups}
          onClose={() => onOpenChange(false)}
        />
      ) : (
        <LoadingBlock rows={2} />
      )}
    </ActionDialog>
  )
}

type EndBodyProps = {
  settings: OverrideView[]
  today: string
  lookups: Lookups
  onClose: () => void
}

const latest = (a: string, b: string) => (a > b ? a : b)

const EndHrSettingBody = ({ settings, today, lookups, onClose }: EndBodyProps) => {
  const queryClient = useQueryClient()
  const finish = useFinishJob(onClose)
  const [settingId, setSettingId] = useState(settings[0]?.id ?? '')
  const setting = settings.find((item) => item.id === settingId)
  const [stopOn, setStopOn] = useState(() =>
    settings[0] ? latest(today, firstStopDay(settings[0])) : today,
  )
  const end = useMutation({
    mutationFn: (input: { id: string; validTo: string }) =>
      api.patch(`/overrides/${input.id}`, { validTo: input.validTo }, PatchOverrideResponseSchema),
    onSuccess: (data) => {
      // The end was already that day: nothing to update.
      if (data.jobId !== null) return
      void invalidateAfterWrite(queryClient)
      toast.success('Nothing to change: it already stops on that day.')
      onClose()
    },
  })

  if (end.data?.jobId) {
    return <JobProgress jobId={end.data.jobId} label="Updating their policies" onDone={finish} />
  }
  if (!setting) {
    return <p className="text-sm text-muted-foreground">No HR setting on this date.</p>
  }

  const min = firstStopDay(setting)
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(stopOn) && stopOn >= min
  const errors = fieldErrorsFor(end.error, 'body')

  return (
    <form
      noValidate
      aria-label="End HR setting"
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (valid && !end.isPending) end.mutate({ id: setting.id, validTo: stopOn })
      }}
    >
      {settings.length > 1 ? (
        <SelectField
          id="hr-end-which"
          label="Which setting"
          value={settingId}
          options={settings.map((item) => ({ value: item.id, label: settingLabel(item, lookups) }))}
          onChange={(id) => {
            setSettingId(id)
            const picked = settings.find((item) => item.id === id)
            if (picked) setStopOn(latest(today, firstStopDay(picked)))
          }}
        />
      ) : null}
      <div className="flex min-w-0 flex-col gap-1 rounded-lg border bg-muted/40 p-3 text-sm">
        <span className="font-medium">{settingLabel(setting, lookups)}</span>
        <span className="text-[13px] text-muted-foreground">
          {formatRange(setting.validFrom, setting.validTo)}
        </span>
        <span className="text-[13px] break-words text-muted-foreground">{`Reason: ${setting.reason}`}</span>
      </div>
      <DateField
        id="hr-stop-on"
        label="Stop on"
        required
        min={min}
        value={stopOn}
        onChange={setStopOn}
        error={
          errors.validTo ??
          (/^\d{4}-\d{2}-\d{2}$/.test(stopOn) && stopOn < min
            ? 'It can stop on the day after it starts at the earliest.'
            : undefined)
        }
      />
      <p className="text-[13px] text-muted-foreground">From this day the rules decide again.</p>
      {end.error ? <ErrorNote error={end.error} variant="inline" /> : null}
      <DialogButtons>
        <Button type="button" variant="outline" className="h-10 md:h-9" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" className="h-10 md:h-9" disabled={!valid || end.isPending}>
          {end.isPending ? <Spinner /> : null}
          End HR setting
        </Button>
      </DialogButtons>
    </form>
  )
}

export const EndHrSettingDialog = ({ employeeId, view, date, open, onOpenChange }: DialogProps) => {
  const { lookups, error: lookupsError } = useLookups()
  const today = useToday()
  const overrides = useQuery({
    queryKey: queryKeys.employees.overrides(employeeId, { includeEnded: true }),
    queryFn: ({ signal }) =>
      api.get(
        `/employees/${employeeId}/overrides`,
        OverrideListSchema,
        { includeEnded: 'true' },
        { signal },
      ),
    enabled: open,
    staleTime: 0,
  })

  const error = overrides.error ?? today.error ?? lookupsError
  const content = () => {
    if (error) {
      return <ErrorNote error={error} variant="inline" onRetry={() => void overrides.refetch()} />
    }
    if (!overrides.data || !today.today || !lookups) return <LoadingBlock rows={2} />
    return (
      <EndHrSettingBody
        settings={settingsOn(overrides.data.items, view.categoryId, date)}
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
      title={`End HR setting: ${view.name}`}
      description="Choose the day the rules take over again."
    >
      {content()}
    </ActionDialog>
  )
}
