import { useState } from 'react'
import {
  EmployeeVersionListSchema,
  VersionPreviewResponseSchema,
  VersionWriteResponseSchema,
  WorkLocationPageSchema,
  type EmployeeDetail,
  type EmployeeVersion,
  type VersionPreviewBody,
  type WorkLocation,
} from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import { useQuery } from '@tanstack/react-query'
import { DateField } from '@/components/date-field'
import { ErrorNote } from '@/components/error-note'
import { JobProgress } from '@/components/job-progress'
import { LoadingBlock } from '@/components/loading-block'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { api } from '@/lib/api'
import { fieldErrorsFor } from '@/lib/error-copy'
import { formatDate } from '@/lib/format'
import { useLookups, type Lookups } from '@/lib/lookups'
import { queryKeys } from '@/lib/query-keys'
import { valueLabel } from '@/lib/vocabulary'
import { countryOptions, US_STATES } from '@/routes/new-hire/hire-values'
import { ManagerPicker } from '@/routes/new-hire/manager-picker'
import {
  attributeValuesOf,
  detailsValuesOf,
  previewBodyOf,
  US,
  versionOn,
  type DetailsValues,
} from './details-values'
import { ImpactList } from './impact-list'
import {
  ActionDialog,
  ChoiceCards,
  DialogButtons,
  FieldShell,
  SelectField,
  type Option,
} from './parts'
import { usePreviewedWrite } from './write-flow'

const NO_LOCATION = 'none'
const ALL_LOCATIONS = { includeArchived: 'true', limit: 500 } as const

const enumOptions = (field: string, values: string[]): Option[] =>
  values.map((value) => ({ value, label: valueLabel(field, value) }))

const EMPLOYMENT_TYPES = enumOptions('employment_type', [
  'full_time',
  'part_time',
  'contractor',
  'intern',
])
const PAY_TYPES = enumOptions('pay_type', ['salaried', 'hourly'])
const ROLE_TYPES = enumOptions('position_type', ['ic', 'manager'])
const WORK_MODES = enumOptions('work_mode', ['remote', 'office', 'hybrid'])

const MODES = [
  {
    value: 'change' as const,
    title: 'Something changed from a date',
    description: 'A move, a promotion, a new manager. The record before that date stays.',
  },
  {
    value: 'correction' as const,
    title: 'Fix a mistake in the record',
    description: 'The record was wrong for these dates. It is replaced, not added to.',
  },
]

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

const sortedOptions = (names: Map<string, string>): Option[] =>
  [...names.entries()]
    .map(([value, label]) => ({ value, label }))
    .toSorted((a, b) => a.label.localeCompare(b.label))

// Country first: picking a country clears the location and state that follow it.
const ATTRIBUTE_FIELDS = [
  'country',
  'departmentId',
  'workLocationId',
  'state',
  'employmentType',
  'payType',
  'positionType',
  'positionLevel',
  'workMode',
  'managerId',
] as const satisfies readonly (keyof DetailsValues)[]

type BodyProps = {
  employee: EmployeeDetail
  date: string
  versions: EmployeeVersion[]
  locations: WorkLocation[]
  lookups: Lookups
  onClose: () => void
}

const ChangeDetailsBody = ({
  employee,
  date,
  versions,
  locations,
  lookups,
  onClose,
}: BodyProps) => {
  const [baseId, setBaseId] = useState(() => versionOn(versions, date)?.id ?? null)
  const base = versions.find((version) => version.id === baseId) ?? null

  const flow = usePreviewedWrite<VersionPreviewBody>({
    preview: (body) =>
      api.post(`/employees/${employee.id}/versions/preview`, body, VersionPreviewResponseSchema),
    save: (body, fingerprint) =>
      api.post(
        `/employees/${employee.id}/versions`,
        { ...body, fingerprint },
        VersionWriteResponseSchema,
      ),
    onFinished: onClose,
  })

  const form = useForm({ defaultValues: detailsValuesOf(base, date) })
  const values = useStore(form.store, (state) => state.values)
  const body = previewBodyOf(values, base)
  const changesSomething = body !== null && Object.keys(body.attributes).length > 0

  // A new "From" inside another record starts the form again from that record.
  const rebase = (from: string) => {
    if (!ISO_DAY.test(from)) return
    const next = versionOn(versions, from)
    if (!next || next.id === baseId) return
    setBaseId(next.id)
    const attributes = attributeValuesOf(next)
    for (const field of ATTRIBUTE_FIELDS) form.setFieldValue(field, attributes[field])
  }

  const attributeErrors = fieldErrorsFor(flow.formError, 'body.attributes')
  const topErrors = fieldErrorsFor(flow.formError, 'body')

  const countries = countryOptions(locations)
  const locationOptions: Option[] = [
    { value: NO_LOCATION, label: 'No office / remote' },
    ...locations
      .filter(
        (location) =>
          location.country === values.country &&
          (location.archivedAt === null || location.id === values.workLocationId),
      )
      .map((location) => ({ value: location.id, label: location.name }))
      .toSorted((a, b) => a.label.localeCompare(b.label)),
  ]
  const managers = new Map([...lookups.employees].filter(([id]) => id !== employee.id))

  if (flow.step === 'job' && flow.jobId) {
    return <JobProgress jobId={flow.jobId} label="Updating their policies" onDone={flow.finish} />
  }

  if (flow.step === 'confirm' && flow.preview) {
    return (
      <>
        {flow.confirmErrors.map((error, index) => (
          <ErrorNote key={index} error={error} variant="inline" />
        ))}
        <ImpactList changes={flow.preview.changes} lookups={lookups} refreshing={flow.isChecking} />
        <DialogButtons>
          <Button type="button" variant="outline" className="h-10 md:h-9" onClick={flow.back}>
            Back
          </Button>
          <Button
            type="button"
            className="h-10 md:h-9"
            disabled={flow.isSaving || flow.isChecking}
            onClick={flow.confirm}
          >
            {flow.isSaving ? <Spinner /> : null}
            Save change
          </Button>
        </DialogButtons>
      </>
    )
  }

  const hint = () => {
    if (flow.isChecking) return null
    if (body === null) return 'Check the dates and the level.'
    if (!changesSomething) return 'Change at least one detail.'
    return null
  }

  return (
    <form
      noValidate
      aria-label="Change details"
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (body && changesSomething) flow.check(body)
      }}
    >
      <form.Field name="mode">
        {(field) => (
          <ChoiceCards
            id="change-mode"
            legend="What happened?"
            value={field.state.value}
            choices={MODES}
            onChange={field.handleChange}
          />
        )}
      </form.Field>

      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <form.Field name="validFrom" listeners={{ onChange: ({ value }) => rebase(value) }}>
          {(field) => (
            <DateField
              id="change-from"
              label="From"
              required
              value={field.state.value}
              onChange={field.handleChange}
              error={topErrors.validFrom}
            />
          )}
        </form.Field>
        {values.mode === 'correction' ? (
          <form.Field name="validTo">
            {(field) => (
              <DateField
                id="change-until"
                label="Until (optional)"
                value={field.state.value}
                onChange={field.handleChange}
                description="Leave empty when the fix runs to the end of the record."
                error={topErrors.validTo}
              />
            )}
          </form.Field>
        ) : null}
      </div>

      <p className="text-[13px] text-muted-foreground">
        {base
          ? `Filled in from the record that starts ${formatDate(base.validFrom)}. Only what you change is saved.`
          : 'Only what you change is saved.'}
      </p>

      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <form.Field name="departmentId">
          {(field) => (
            <SelectField
              id="change-department"
              label="Department"
              value={field.state.value}
              options={sortedOptions(lookups.departments)}
              onChange={field.handleChange}
              error={attributeErrors.departmentId}
            />
          )}
        </form.Field>
        <form.Field name="managerId">
          {(field) => (
            <FieldShell id="change-manager" label="Manager" error={attributeErrors.managerId}>
              <ManagerPicker
                id="change-manager"
                value={field.state.value}
                onChange={field.handleChange}
                employees={managers}
                invalid={Boolean(attributeErrors.managerId)}
              />
            </FieldShell>
          )}
        </form.Field>
        <form.Field
          name="country"
          listeners={{
            onChange: ({ value }) => {
              form.setFieldValue('workLocationId', '')
              if (value !== US) form.setFieldValue('state', '')
            },
          }}
        >
          {(field) => (
            <SelectField
              id="change-country"
              label="Country"
              value={field.state.value}
              options={countries}
              onChange={field.handleChange}
              error={attributeErrors.country}
            />
          )}
        </form.Field>
        {values.country === US ? (
          <form.Field name="state">
            {(field) => (
              <FieldShell
                id="change-state"
                label="State"
                description="Two letters, for example CA or TX."
                error={attributeErrors.state}
              >
                <Input
                  id="change-state"
                  list="change-state-options"
                  autoComplete="off"
                  maxLength={100}
                  className="h-10 md:h-9"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <datalist id="change-state-options">
                  {US_STATES.map((code) => (
                    <option key={code} value={code} />
                  ))}
                </datalist>
              </FieldShell>
            )}
          </form.Field>
        ) : null}
        <form.Field name="workLocationId">
          {(field) => (
            <SelectField
              id="change-location"
              label="Location"
              value={field.state.value === '' ? NO_LOCATION : field.state.value}
              options={locationOptions}
              onChange={(value) => field.handleChange(value === NO_LOCATION ? '' : value)}
              error={attributeErrors.workLocationId}
            />
          )}
        </form.Field>
        <form.Field name="employmentType">
          {(field) => (
            <SelectField
              id="change-employment-type"
              label="Employment type"
              value={field.state.value}
              options={EMPLOYMENT_TYPES}
              onChange={field.handleChange}
              error={attributeErrors.employmentType}
            />
          )}
        </form.Field>
        <form.Field name="payType">
          {(field) => (
            <SelectField
              id="change-pay-type"
              label="Pay type"
              value={field.state.value}
              options={PAY_TYPES}
              onChange={field.handleChange}
              error={attributeErrors.payType}
            />
          )}
        </form.Field>
        <form.Field name="positionType">
          {(field) => (
            <SelectField
              id="change-role-type"
              label="Role type"
              value={field.state.value}
              options={ROLE_TYPES}
              onChange={field.handleChange}
              error={attributeErrors.positionType}
            />
          )}
        </form.Field>
        <form.Field name="positionLevel">
          {(field) => (
            <FieldShell
              id="change-level"
              label="Level"
              description="A whole number from 0 to 1000."
              error={attributeErrors.positionLevel}
            >
              <Input
                id="change-level"
                type="number"
                inputMode="numeric"
                min={0}
                max={1000}
                step={1}
                className="h-10 md:h-9"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
              />
            </FieldShell>
          )}
        </form.Field>
        <form.Field name="workMode">
          {(field) => (
            <SelectField
              id="change-work-mode"
              label="Work mode"
              value={field.state.value}
              options={WORK_MODES}
              onChange={field.handleChange}
              error={attributeErrors.workMode}
            />
          )}
        </form.Field>
      </div>

      {flow.formError ? <ErrorNote error={flow.formError} variant="inline" /> : null}

      <DialogButtons>
        {hint() ? (
          <span className="mr-auto text-[13px] text-muted-foreground">{hint()}</span>
        ) : null}
        <Button type="button" variant="outline" className="h-10 md:h-9" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          className="h-10 md:h-9"
          disabled={!changesSomething || flow.isChecking}
        >
          {flow.isChecking ? <Spinner /> : null}
          Check the impact
        </Button>
      </DialogButtons>
    </form>
  )
}

type ChangeDetailsDialogProps = {
  employee: EmployeeDetail
  date: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** "Change details": a dated change or a correction, previewed before it is saved. */
export const ChangeDetailsDialog = ({
  employee,
  date,
  open,
  onOpenChange,
}: ChangeDetailsDialogProps) => {
  const { lookups, error: lookupsError } = useLookups()
  const versions = useQuery({
    queryKey: queryKeys.employees.versions(employee.id, {}),
    queryFn: ({ signal }) =>
      api.get(`/employees/${employee.id}/versions`, EmployeeVersionListSchema, undefined, {
        signal,
      }),
    enabled: open,
  })
  const locations = useQuery({
    queryKey: queryKeys.reference.workLocations({ includeArchived: true, limit: 500 }),
    queryFn: ({ signal }) =>
      api.get('/work-locations', WorkLocationPageSchema, ALL_LOCATIONS, { signal }),
    staleTime: 5 * 60_000,
    enabled: open,
  })

  const error = versions.error ?? locations.error ?? lookupsError
  const content = () => {
    if (error) {
      return (
        <ErrorNote
          error={error}
          variant="inline"
          onRetry={() => {
            void versions.refetch()
            void locations.refetch()
          }}
        />
      )
    }
    if (!versions.data || !locations.data || !lookups) return <LoadingBlock rows={3} />
    return (
      <ChangeDetailsBody
        employee={employee}
        date={date}
        versions={versions.data.items}
        locations={locations.data.items}
        lookups={lookups}
        onClose={() => onOpenChange(false)}
      />
    )
  }

  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Change details"
      description={`${employee.fullName}: what changed, and from when. You see the policy changes before anything is saved.`}
      wide
    >
      {content()}
    </ActionDialog>
  )
}
