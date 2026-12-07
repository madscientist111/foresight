import { useState } from 'react'
import {
  CategoryDefaultListSchema,
  CategoryPageSchema,
  CreateCategoryDefaultResponseSchema,
  PolicyPageSchema,
  type Category,
  type CategoryDefaultView,
  type CreateCategoryDefaultBody,
  type Policy,
} from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LayersIcon } from 'lucide-react'
import { Chip } from '@/components/chip'
import { DateField } from '@/components/date-field'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { JobProgress } from '@/components/job-progress'
import { LoadingBlock } from '@/components/loading-block'
import { PolicyChip } from '@/components/policy-chip'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { api } from '@/lib/api'
import { fieldErrorsFor } from '@/lib/error-copy'
import { formatRange } from '@/lib/format'
import { invalidateAfterWrite } from '@/lib/query-client'
import { queryKeys } from '@/lib/query-keys'
import { ALL_ROWS } from './list-state'

// Company defaults: the policy a "One per person" category falls back to when no rule gives one.
// A change from a date is spliced over the current defaults by the API and updates everyone.

const coversDay = (row: CategoryDefaultView, day: string) =>
  row.validFrom <= day && (row.validTo === null || day < row.validTo)

const ChangeDefault = ({
  category,
  policies,
  today,
  onJob,
  onCancel,
}: {
  category: Category
  policies: Policy[]
  today: string
  onJob: (jobId: string) => void
  onCancel: () => void
}) => {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: CreateCategoryDefaultBody) =>
      api.post(`/categories/${category.id}/defaults`, body, CreateCategoryDefaultResponseSchema),
  })
  const form = useForm({
    defaultValues: { policyId: '', validFrom: today },
    onSubmit: ({ value }) =>
      save.mutateAsync({ policyId: value.policyId, validFrom: value.validFrom }).then((result) => {
        onJob(result.jobId)
        return queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })
      }),
  })
  const values = useStore(form.store, (state) => state.values)
  const errors = fieldErrorsFor(save.error)
  const selectId = `default-policy-${category.id}`
  return (
    <form
      noValidate
      aria-label={`Change the ${category.name} default`}
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-muted/40 p-3"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <form.Field name="policyId">
          {(field) => (
            <Field className="min-w-0">
              <FieldLabel htmlFor={selectId}>New default</FieldLabel>
              <Select
                value={field.state.value}
                onValueChange={(value) => {
                  field.handleChange(value)
                  if (save.error) save.reset()
                }}
              >
                <SelectTrigger id={selectId} className="h-10 w-full bg-card md:h-9">
                  <SelectValue placeholder="Pick a policy" />
                </SelectTrigger>
                <SelectContent position="popper">
                  {policies.map((policy) => (
                    <SelectItem key={policy.id} value={policy.id}>
                      {policy.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        </form.Field>
        <form.Field name="validFrom">
          {(field) => (
            <DateField
              id={`default-from-${category.id}`}
              label="From"
              required
              value={field.state.value}
              onChange={(value) => {
                field.handleChange(value)
                if (save.error) save.reset()
              }}
              error={errors.validFrom}
            />
          )}
        </form.Field>
      </div>
      {save.error ? <ErrorNote error={save.error} variant="inline" /> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          className="h-10 md:h-9"
          disabled={values.policyId === '' || values.validFrom === '' || save.isPending}
        >
          {save.isPending ? 'Saving…' : 'Save default'}
        </Button>
        <Button type="button" variant="outline" className="h-10 md:h-9" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

const DefaultCard = ({
  category,
  policies,
  today,
}: {
  category: Category
  policies: Policy[]
  today: string
}) => {
  const queryClient = useQueryClient()
  const [changing, setChanging] = useState(false)
  const [jobId, setJobId] = useState<string | null>(null)
  const defaults = useQuery({
    queryKey: queryKeys.reference.categoryDefaults(category.id),
    queryFn: ({ signal }) =>
      api.get(`/categories/${category.id}/defaults`, CategoryDefaultListSchema, undefined, {
        signal,
      }),
  })
  const live = policies.filter((policy) => policy.archivedAt === null)
  const nameOf = (policyId: string) =>
    policies.find((policy) => policy.id === policyId)?.name ?? 'A removed policy'
  const rows = defaults.data?.items.toSorted((a, b) => a.validFrom.localeCompare(b.validFrom))

  return (
    <section
      aria-label={category.name}
      data-testid="default-card"
      className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{category.name}</h2>
        {changing ? null : (
          <Button
            type="button"
            variant="outline"
            className="h-10 md:h-9"
            aria-label={`Change default for ${category.name}`}
            onClick={() => setChanging(true)}
          >
            Change default
          </Button>
        )}
      </div>
      {defaults.error ? (
        <ErrorNote
          error={defaults.error}
          variant="inline"
          onRetry={() => void defaults.refetch()}
        />
      ) : !rows ? (
        <LoadingBlock rows={1} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No company default. Anyone no rule covers gets no policy here.
        </p>
      ) : (
        <ul aria-label={`${category.name} defaults`} className="flex flex-col">
          {rows.map((row) => (
            <li
              key={row.id}
              data-testid="default-row"
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-t py-3 first:border-t-0 first:pt-0 last:pb-0 md:grid md:grid-cols-[220px_minmax(0,1fr)]"
            >
              <span className="text-[13px] font-medium">
                {formatRange(row.validFrom, row.validTo)}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <PolicyChip name={nameOf(row.policyId)} source="default" />
                {coversDay(row, today) ? <Chip size="sm">In use today</Chip> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {changing ? (
        <ChangeDefault
          category={category}
          policies={live}
          today={today}
          onJob={(id) => {
            setJobId(id)
            setChanging(false)
          }}
          onCancel={() => setChanging(false)}
        />
      ) : null}
      {jobId ? (
        <JobProgress
          key={jobId}
          jobId={jobId}
          label="Updating everyone on the default"
          onDone={() => void invalidateAfterWrite(queryClient)}
        />
      ) : null}
    </section>
  )
}

export const DefaultsTab = ({ today }: { today: string }) => {
  const categories = useQuery({
    queryKey: queryKeys.reference.categories({ limit: ALL_ROWS }),
    queryFn: ({ signal }) =>
      api.get('/categories', CategoryPageSchema, { limit: ALL_ROWS }, { signal }),
  })
  // Archived policies too, so an old default row still reads by name.
  const policies = useQuery({
    queryKey: queryKeys.reference.policies({ includeArchived: true, limit: ALL_ROWS }),
    queryFn: ({ signal }) =>
      api.get(
        '/policies',
        PolicyPageSchema,
        { includeArchived: 'true', limit: ALL_ROWS },
        { signal },
      ),
  })
  const error = categories.error ?? policies.error
  if (error)
    return (
      <ErrorNote
        error={error}
        onRetry={() => {
          void categories.refetch()
          void policies.refetch()
        }}
      />
    )
  if (!categories.data || !policies.data) return <LoadingBlock rows={6} />

  const one = categories.data.items.filter((category) => category.cardinality === 'one')
  const many = categories.data.items.filter((category) => category.cardinality === 'many')
  if (one.length === 0)
    return (
      <EmptyState
        icon={<LayersIcon />}
        title="No one-per-person categories"
        description="Company defaults are only for categories where each person has exactly one policy."
      />
    )
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        The policy a person gets when no rule gives them one.
        {many.length > 0
          ? ` ${new Intl.ListFormat('en-GB').format(many.map((category) => category.name))} can hold any number of policies, so they have no default.`
          : null}
      </p>
      <div className="grid min-w-0 items-start gap-5 xl:grid-cols-2">
        {one.map((category) => (
          <DefaultCard
            key={category.id}
            category={category}
            policies={policies.data.items.filter((policy) => policy.categoryId === category.id)}
            today={today}
          />
        ))}
      </div>
    </div>
  )
}
