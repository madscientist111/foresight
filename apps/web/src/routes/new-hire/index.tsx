import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  CreateEmployeeResponseSchema,
  EmployeePreviewResponseSchema,
  WorkLocationPageSchema,
  type CreateEmployeeBody,
  type CreateEmployeeResponse,
  type EmployeePreviewBody,
  type WorkLocation,
} from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { CircleCheckIcon } from 'lucide-react'
import { Link } from 'react-router'
import { DateField } from '@/components/date-field'
import { ErrorNote } from '@/components/error-note'
import { JobProgress } from '@/components/job-progress'
import { LoadingBlock } from '@/components/loading-block'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { api, isApiError } from '@/lib/api'
import { errorCopy, fieldErrorsFor } from '@/lib/error-copy'
import { useLookups, type Lookups } from '@/lib/lookups'
import { invalidateAfterWrite } from '@/lib/query-client'
import { queryKeys } from '@/lib/query-keys'
import { useToday } from '@/lib/session'
import { valueLabel } from '@/lib/vocabulary'
import { ManagerPicker } from './manager-picker'
import { PreviewPanel } from './preview-panel'
import {
  countryOptions,
  createBodyOf,
  emailError,
  emptyHire,
  nameError,
  previewBodyOf,
  US,
  US_STATES,
} from './hire-values'

const DEBOUNCE_MS = 400
const NO_LOCATION = 'none'
const ALL_LOCATIONS = { includeArchived: 'true', limit: 500 } as const

type Option = { value: string; label: string }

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

const RequiredMark = () => (
  <span aria-hidden="true" className="text-danger">
    *
  </span>
)

type FieldShellProps = {
  id: string
  label: string
  required?: boolean
  error?: string
  description?: ReactNode
  children: ReactNode
}

const FieldShell = ({ id, label, required, error, description, children }: FieldShellProps) => (
  <Field data-invalid={error ? true : undefined} className="min-w-0">
    <FieldLabel htmlFor={id}>
      {label}
      {required ? <RequiredMark /> : null}
    </FieldLabel>
    {children}
    {description ? <FieldDescription>{description}</FieldDescription> : null}
    {error ? <FieldError>{error}</FieldError> : null}
  </Field>
)

type SelectFieldProps = {
  id: string
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
  placeholder?: string
  required?: boolean
  error?: string
  description?: ReactNode
}

const SelectField = ({
  id,
  label,
  value,
  options,
  onChange,
  placeholder = 'Pick one',
  required,
  error,
  description,
}: SelectFieldProps) => (
  <FieldShell id={id} label={label} required={required} error={error} description={description}>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        id={id}
        aria-invalid={error ? true : undefined}
        aria-required={required ? true : undefined}
        className="h-10 w-full md:h-9"
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </FieldShell>
)

const FormSection = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex min-w-0 flex-col gap-3.5 border-t pt-4 first:border-t-0 first:pt-0">
    <h2 className="text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
      {title}
    </h2>
    <div className="grid min-w-0 gap-4 md:grid-cols-2">{children}</div>
  </section>
)

const sortedOptions = (names: Map<string, string>): Option[] =>
  [...names.entries()]
    .map(([value, label]) => ({ value, label }))
    .toSorted((a, b) => a.label.localeCompare(b.label))

/** Waits until the value has not changed for `ms`, then returns it. */
const useDebounced = <T,>(value: T, ms: number) => {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return debounced
}

/** A touched field's own message, unless the server named this field. */
const fieldError = (meta: { errors: unknown[]; isTouched: boolean }, server?: string) => {
  if (server) return server
  const first = meta.isTouched ? meta.errors.find((item) => typeof item === 'string') : undefined
  return typeof first === 'string' ? first : undefined
}

type SuccessCardProps = {
  created: CreateEmployeeResponse
  queryClient: QueryClient
  onAddAnother: () => void
}

const SuccessCard = ({ created, queryClient, onAddAnother }: SuccessCardProps) => (
  <section
    aria-labelledby="hire-done-title"
    className="flex min-w-0 flex-col gap-3.5 rounded-xl border border-success-border bg-card p-4 md:p-5"
  >
    <div className="flex items-start gap-3">
      <CircleCheckIcon className="mt-0.5 size-6 shrink-0 text-success" aria-hidden="true" />
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id="hire-done-title" className="text-base font-semibold break-words">
          {`${created.employee.fullName} is added`}
        </h2>
        <p className="text-sm text-muted-foreground">
          Their policies are being set up now. Their profile shows them once this is done.
        </p>
      </div>
    </div>
    <JobProgress
      jobId={created.jobId}
      label="Setting up their policies"
      onDone={() => void invalidateAfterWrite(queryClient)}
    />
    <div className="flex flex-wrap gap-2">
      <Button asChild className="h-10 md:h-9">
        <Link to={`/people/${created.employee.id}`}>Open profile</Link>
      </Button>
      <Button type="button" variant="outline" className="h-10 md:h-9" onClick={onAddAnother}>
        Add another
      </Button>
    </div>
  </section>
)

type HireScreenProps = { today: string; lookups: Lookups; locations: WorkLocation[] }

const HireScreen = ({ today, lookups, locations }: HireScreenProps) => {
  const queryClient = useQueryClient()

  const create = useMutation({
    mutationFn: (body: CreateEmployeeBody) =>
      api.post('/employees', body, CreateEmployeeResponseSchema),
    onSuccess: () => void invalidateAfterWrite(queryClient),
    onError: (error) => {
      // Something changed on the server since the preview: fetch a fresh one to confirm against.
      if (isApiError(error) && error.code === 'stale_preview') {
        void queryClient.invalidateQueries({ queryKey: [...queryKeys.employees.all, 'preview'] })
      }
    },
  })

  const form = useForm({ defaultValues: emptyHire(today) })
  const values = useStore(form.store, (state) => state.values)
  const previewBody = useMemo(() => previewBodyOf(values), [values])
  const debouncedBody = useDebounced<EmployeePreviewBody | null>(previewBody, DEBOUNCE_MS)

  const preview = useQuery({
    queryKey: queryKeys.employees.preview(debouncedBody ?? {}),
    queryFn: ({ signal }) =>
      api.post('/employees/preview', debouncedBody, EmployeePreviewResponseSchema, { signal }),
    enabled: debouncedBody !== null,
    placeholderData: keepPreviousData,
    staleTime: 0,
  })

  // "Add person" needs a preview of exactly the values on screen, not one still on its way.
  const previewIsCurrent =
    previewBody !== null &&
    debouncedBody === previewBody &&
    preview.isSuccess &&
    !preview.isPlaceholderData &&
    !preview.isFetching
  const createBody =
    previewIsCurrent && previewBody
      ? createBodyOf(values, previewBody, preview.data.fingerprint)
      : null

  const submit = () => {
    if (createBody && !create.isPending) create.mutate(createBody)
  }

  const error = create.error
  const errorCode = isApiError(error) ? error.code : null
  const attributeErrors = fieldErrorsFor(error, 'body.attributes')
  const topErrors = fieldErrorsFor(error, 'body')
  const duplicateEmail =
    errorCode === 'duplicate' && create.variables?.email === values.email.trim()
      ? errorCopy('duplicate').message
      : undefined
  const showErrorNote = error !== null && errorCode !== 'duplicate'

  const countries = countryOptions(locations)
  const locationOptions: Option[] = [
    { value: NO_LOCATION, label: 'No office / remote' },
    ...locations
      .filter((location) => location.archivedAt === null && location.country === values.country)
      .map((location) => ({ value: location.id, label: location.name }))
      .toSorted((a, b) => a.label.localeCompare(b.label)),
  ]
  const departments = sortedOptions(lookups.departments)

  const addAnother = () => {
    form.reset()
    create.reset()
  }

  const hint = () => {
    if (createBody !== null || create.isPending) return null
    if (previewBody === null) return 'Fill in every required field first.'
    if (!previewIsCurrent) return 'Checking their policies...'
    return 'Check the full name and work email.'
  }

  return (
    <div className="flex flex-wrap items-start gap-5">
      <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-5">
        {create.data ? (
          <SuccessCard created={create.data} queryClient={queryClient} onAddAnother={addAnother} />
        ) : (
          <form
            noValidate
            aria-label="New hire"
            className="flex min-w-0 flex-col gap-5 rounded-xl border bg-card p-4 md:p-5"
            onSubmit={(event) => {
              event.preventDefault()
              submit()
            }}
          >
            <p className="text-[13px] text-muted-foreground">
              Fields marked <RequiredMark /> are required.
            </p>
            <FormSection title="Who">
              <form.Field name="fullName" validators={{ onBlur: ({ value }) => nameError(value) }}>
                {(field) => (
                  <FieldShell
                    id="hire-full-name"
                    label="Full name"
                    required
                    error={fieldError(field.state.meta, topErrors.fullName)}
                  >
                    <Input
                      id="hire-full-name"
                      autoComplete="off"
                      className="h-10 md:h-9"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      aria-invalid={field.state.meta.errors.length > 0 ? true : undefined}
                      required
                    />
                  </FieldShell>
                )}
              </form.Field>
              <form.Field name="email" validators={{ onBlur: ({ value }) => emailError(value) }}>
                {(field) => (
                  <FieldShell
                    id="hire-email"
                    label="Work email"
                    required
                    error={duplicateEmail ?? fieldError(field.state.meta, topErrors.email)}
                  >
                    <Input
                      id="hire-email"
                      type="email"
                      autoComplete="off"
                      className="h-10 md:h-9"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      aria-invalid={
                        duplicateEmail || field.state.meta.errors.length > 0 ? true : undefined
                      }
                      required
                    />
                  </FieldShell>
                )}
              </form.Field>
              <form.Field name="validFrom">
                {(field) => (
                  <DateField
                    id="hire-start-date"
                    label="Start date"
                    required
                    value={field.state.value}
                    onChange={field.handleChange}
                    error={topErrors.validFrom}
                  />
                )}
              </form.Field>
            </FormSection>

            <FormSection title="Job">
              <form.Field name="employmentType">
                {(field) => (
                  <SelectField
                    id="hire-employment-type"
                    label="Employment type"
                    required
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
                    id="hire-pay-type"
                    label="Pay type"
                    required
                    value={field.state.value}
                    options={PAY_TYPES}
                    onChange={field.handleChange}
                    error={attributeErrors.payType}
                  />
                )}
              </form.Field>
              <form.Field name="departmentId">
                {(field) => (
                  <SelectField
                    id="hire-department"
                    label="Department"
                    required
                    value={field.state.value}
                    options={departments}
                    onChange={field.handleChange}
                    error={attributeErrors.departmentId}
                  />
                )}
              </form.Field>
              <form.Field name="positionType">
                {(field) => (
                  <SelectField
                    id="hire-role-type"
                    label="Role type"
                    required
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
                    id="hire-level"
                    label="Level"
                    required
                    description="A whole number from 0 to 1000."
                    error={attributeErrors.positionLevel}
                  >
                    <Input
                      id="hire-level"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={1000}
                      step={1}
                      className="h-10 md:h-9"
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      required
                    />
                  </FieldShell>
                )}
              </form.Field>
              <form.Field name="workMode">
                {(field) => (
                  <SelectField
                    id="hire-work-mode"
                    label="Work mode"
                    required
                    value={field.state.value}
                    options={WORK_MODES}
                    onChange={field.handleChange}
                    error={attributeErrors.workMode}
                  />
                )}
              </form.Field>
              <form.Field name="managerId">
                {(field) => (
                  <FieldShell id="hire-manager" label="Manager" error={attributeErrors.managerId}>
                    <ManagerPicker
                      id="hire-manager"
                      value={field.state.value}
                      onChange={field.handleChange}
                      employees={lookups.employees}
                      invalid={Boolean(attributeErrors.managerId)}
                    />
                  </FieldShell>
                )}
              </form.Field>
            </FormSection>

            <FormSection title="Where">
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
                    id="hire-country"
                    label="Country"
                    required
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
                      id="hire-state"
                      label="State"
                      description="Two letters, for example CA or TX."
                      error={attributeErrors.state}
                    >
                      <Input
                        id="hire-state"
                        list="hire-state-options"
                        autoComplete="off"
                        maxLength={100}
                        className="h-10 md:h-9"
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                      <datalist id="hire-state-options">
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
                    id="hire-location"
                    label="Location"
                    value={field.state.value === '' ? NO_LOCATION : field.state.value}
                    options={locationOptions}
                    onChange={(value) => field.handleChange(value === NO_LOCATION ? '' : value)}
                    error={attributeErrors.workLocationId}
                    description={values.country ? undefined : 'Pick a country to see its offices.'}
                  />
                )}
              </form.Field>
            </FormSection>

            {showErrorNote ? <ErrorNote error={error} variant="inline" /> : null}

            <div className="flex flex-wrap items-center gap-3 border-t pt-4">
              <Button
                type="submit"
                className="h-10 md:h-9"
                disabled={createBody === null || create.isPending}
              >
                {create.isPending ? <Spinner /> : null}
                Add person
              </Button>
              {hint() ? <span className="text-[13px] text-muted-foreground">{hint()}</span> : null}
            </div>
          </form>
        )}
      </div>
      <aside className="flex min-w-0 flex-[1_1_340px] flex-col md:sticky md:top-4">
        <PreviewPanel
          validFrom={previewBody?.validFrom ?? null}
          data={preview.data}
          isLoading={preview.data === undefined}
          isFetching={preview.isFetching}
          error={preview.error}
          onRetry={() => void preview.refetch()}
          lookups={lookups}
        />
      </aside>
    </div>
  )
}

export const NewHirePage = () => {
  const today = useToday()
  const { lookups, error: lookupsError } = useLookups()
  const locations = useQuery({
    queryKey: queryKeys.reference.workLocations({ includeArchived: true, limit: 500 }),
    queryFn: ({ signal }) =>
      api.get('/work-locations', WorkLocationPageSchema, ALL_LOCATIONS, { signal }),
    staleTime: 5 * 60_000,
  })

  const error = today.error ?? lookupsError ?? locations.error
  const content = () => {
    if (error) {
      return (
        <ErrorNote
          error={error}
          onRetry={() => {
            void today.refetch()
            void locations.refetch()
          }}
        />
      )
    }
    if (!today.today || !lookups || !locations.data) return <LoadingBlock rows={5} />
    return <HireScreen today={today.today} lookups={lookups} locations={locations.data.items} />
  }

  return (
    <>
      <PageHeader title="New hire" back={{ to: '/people', label: 'People' }} />
      {content()}
    </>
  )
}
