import { useState } from 'react'
import {
  CategoryPageSchema,
  CategorySchema,
  PolicyHolderPageSchema,
  PolicyPageSchema,
  PolicySchema,
  type Category,
  type CreateCategory,
  type CreatePolicy,
  type Policy,
} from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LayersIcon, UsersIcon } from 'lucide-react'
import { Chip } from '@/components/chip'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PersonLink } from '@/components/person-link'
import { PolicyChip } from '@/components/policy-chip'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { api } from '@/lib/api'
import { formatDate, formatRange, plural } from '@/lib/format'
import { queryKeys } from '@/lib/query-keys'
import { cardinalityLabel } from '@/lib/vocabulary'
import { ALL_ROWS, listState, splitDuplicate, useListParams } from './list-state'
import { AddButton, AddCard, ArchiveButton, ArchivedChip, ListToolbar, TextField } from './parts'

/** "Pay schedule" -> "pay_schedule": lowercase, underscores, starting with a letter. */
const categoryKeyOf = (name: string) => {
  const key = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
  if (key === '') return ''
  return /^[a-z]/.test(key) ? key : `c_${key}`
}

type CardinalityValue = Category['cardinality']

const isCardinality = (value: string): value is CardinalityValue =>
  value === 'one' || value === 'many'

const AddCategory = () => {
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: (body: CreateCategory) => api.post('/categories', body, CategorySchema),
  })
  const form = useForm({
    defaultValues: { name: '', cardinality: 'one' as CardinalityValue },
    onSubmit: ({ value, formApi }) =>
      create
        .mutateAsync({
          key: categoryKeyOf(value.name),
          name: value.name.trim(),
          cardinality: value.cardinality,
        })
        .then(() => {
          formApi.reset()
          return queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })
        }),
  })
  const name = useStore(form.store, (state) => state.values.name)
  const { nameError, other } = splitDuplicate(create.error)
  return (
    <AddCard
      title="Add a category"
      label="Add a category"
      error={other}
      onSubmit={() => void form.handleSubmit().catch(() => undefined)}
    >
      <form.Field name="name">
        {(field) => (
          <TextField
            id="category-name"
            label="Name"
            placeholder="Parking"
            value={field.state.value}
            onChange={(value) => {
              field.handleChange(value)
              if (create.error) create.reset()
            }}
            error={nameError}
          />
        )}
      </form.Field>
      <form.Field name="cardinality">
        {(field) => (
          <FieldSet className="min-w-0 gap-2 md:w-auto">
            <FieldLegend variant="label" className="mb-0">
              Each person gets
            </FieldLegend>
            <RadioGroup
              value={field.state.value}
              onValueChange={(value) => {
                if (isCardinality(value)) field.handleChange(value)
              }}
              className="flex min-h-10 flex-wrap items-center gap-x-5 gap-y-2 md:min-h-9"
            >
              {(['one', 'many'] as const).map((option) => (
                <Field key={option} orientation="horizontal" className="w-fit">
                  <RadioGroupItem value={option} id={`category-cardinality-${option}`} />
                  <FieldLabel htmlFor={`category-cardinality-${option}`} className="font-normal">
                    {cardinalityLabel(option)}
                  </FieldLabel>
                </Field>
              ))}
            </RadioGroup>
          </FieldSet>
        )}
      </form.Field>
      <AddButton disabled={categoryKeyOf(name) === ''} pending={create.isPending} />
    </AddCard>
  )
}

const AddPolicy = ({ category }: { category: Category }) => {
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: (body: CreatePolicy) => api.post('/policies', body, PolicySchema),
  })
  const form = useForm({
    defaultValues: { name: '' },
    onSubmit: ({ value, formApi }) =>
      create.mutateAsync({ categoryId: category.id, name: value.name.trim() }).then(() => {
        formApi.reset()
        return queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })
      }),
  })
  const name = useStore(form.store, (state) => state.values.name)
  const { nameError, other } = splitDuplicate(create.error)
  const id = `policy-name-${category.id}`
  return (
    <form
      noValidate
      aria-label={`Add a policy to ${category.name}`}
      className="flex min-w-0 flex-col gap-3 border-t pt-3.5 md:flex-row md:items-start"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <form.Field name="name">
        {(field) => (
          <TextField
            id={id}
            label="New policy"
            placeholder="Policy name"
            value={field.state.value}
            onChange={(value) => {
              field.handleChange(value)
              if (create.error) create.reset()
            }}
            error={nameError}
          />
        )}
      </form.Field>
      <AddButton disabled={name.trim() === ''} pending={create.isPending} />
      {other ? <ErrorNote error={other} variant="inline" /> : null}
    </form>
  )
}

const PolicyRow = ({
  policy,
  onWho,
  onArchived,
}: {
  policy: Policy
  onWho: (policy: Policy) => void
  onArchived: () => void
}) => (
  <li
    data-testid="policy-row"
    aria-label={policy.name}
    className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t py-3 first:border-t-0 first:pt-0"
  >
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="font-medium break-words">{policy.name}</span>
      <ArchivedChip archivedAt={policy.archivedAt} />
    </span>
    <span className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant="outline"
        className="h-10 md:h-9"
        aria-label={`Who has ${policy.name}`}
        onClick={() => onWho(policy)}
      >
        <UsersIcon aria-hidden="true" />
        Who has it
      </Button>
      {policy.archivedAt ? null : (
        <ArchiveButton
          name={policy.name}
          what="policy"
          archive={() => api.post(`/policies/${policy.id}/archive`, undefined, PolicySchema)}
          onArchived={onArchived}
        />
      )}
    </span>
  </li>
)

const CategoryCard = ({
  category,
  policies,
  onWho,
  onArchived,
}: {
  category: Category
  policies: Policy[]
  onWho: (policy: Policy) => void
  onArchived: () => void
}) => (
  <section
    aria-label={category.name}
    data-testid="category-card"
    className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5"
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">{category.name}</h2>
      <span className="flex flex-wrap items-center gap-2">
        <Chip size="sm">{cardinalityLabel(category.cardinality)}</Chip>
        <span className="text-[13px] text-muted-foreground">
          {plural(policies.length, 'policy', 'policies')}
        </span>
      </span>
    </div>
    {policies.length === 0 ? (
      <p className="text-sm text-muted-foreground">No policies in this category yet.</p>
    ) : (
      <ul className="flex flex-col">
        {policies.map((policy) => (
          <PolicyRow key={policy.id} policy={policy} onWho={onWho} onArchived={onArchived} />
        ))}
      </ul>
    )}
    <AddPolicy category={category} />
  </section>
)

const HoldersBody = ({ policy, today }: { policy: Policy; today: string }) => {
  const holders = useQuery({
    queryKey: queryKeys.policyHolders(policy.id, { date: today, limit: ALL_ROWS }),
    queryFn: ({ signal }) =>
      api.get(
        `/policies/${policy.id}/assignments`,
        PolicyHolderPageSchema,
        { date: today, limit: ALL_ROWS },
        { signal },
      ),
  })
  if (holders.error)
    return <ErrorNote error={holders.error} onRetry={() => void holders.refetch()} />
  if (holders.isPending) return <LoadingBlock rows={4} />
  if (holders.data.items.length === 0)
    return (
      <EmptyState
        icon={<UsersIcon />}
        title="Nobody has it today"
        description="No rule, HR setting or company default gives this policy to anyone today."
      />
    )
  return (
    <section className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4">
      <h3 className="text-base font-semibold">
        {`${plural(holders.data.items.length, 'person', 'people')} on ${formatDate(today)}`}
      </h3>
      <ul aria-label="People who have it" className="flex flex-col">
        {holders.data.items.map((holder) => (
          <li
            key={holder.employeeId}
            data-testid="policy-holder"
            className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t py-3 first:border-t-0 first:pt-0 last:pb-0"
          >
            <div className="flex min-w-0 flex-col gap-0.5">
              <PersonLink id={holder.employeeId} name={holder.fullName} date={today} />
              {holder.validFrom ? (
                <span className="pl-8 text-[13px] text-muted-foreground">
                  {formatRange(holder.validFrom, holder.validTo)}
                </span>
              ) : null}
            </div>
            <PolicyChip name={policy.name} source={holder.source} size="sm" />
          </li>
        ))}
      </ul>
    </section>
  )
}

const HoldersSheet = ({
  policy,
  today,
  onClose,
}: {
  policy: Policy | null
  today: string
  onClose: () => void
}) => (
  <Sheet open={policy !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
    <SheetContent
      side="right"
      className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-none data-[side=right]:md:w-[720px]"
    >
      <SheetHeader className="px-4 pt-5 pr-14 pb-4 md:px-6">
        <SheetTitle className="text-lg font-semibold">
          {policy ? `Who has ${policy.name}` : 'Who has it'}
        </SheetTitle>
        <SheetDescription>Everyone who has this policy today, and why.</SheetDescription>
      </SheetHeader>
      <div className="flex min-w-0 flex-col gap-5 px-4 pb-6 md:px-6">
        {policy ? <HoldersBody policy={policy} today={today} /> : null}
      </div>
    </SheetContent>
  </Sheet>
)

export const PoliciesTab = ({ today }: { today: string }) => {
  const queryClient = useQueryClient()
  const list = useListParams()
  const state = listState(list)
  const [who, setWho] = useState<Policy | null>(null)
  const categories = useQuery({
    queryKey: queryKeys.reference.categories({ limit: ALL_ROWS }),
    queryFn: ({ signal }) =>
      api.get('/categories', CategoryPageSchema, { limit: ALL_ROWS }, { signal }),
  })
  const policies = useQuery({
    queryKey: queryKeys.reference.policies(state.key),
    queryFn: ({ signal }) => api.get('/policies', PolicyPageSchema, state.fetch, { signal }),
  })
  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })

  const error = categories.error ?? policies.error
  const byCategory = (category: Category) =>
    policies.data?.items.filter((policy) => policy.categoryId === category.id) ?? []
  // While searching, only the categories with a matching policy are shown.
  const shown =
    categories.data?.items.filter((category) => !list.query || byCategory(category).length > 0) ??
    []

  return (
    <div className="flex flex-col gap-5">
      <AddCategory />
      <ListToolbar
        id="policies"
        label="Search policies"
        placeholder="Search policies"
        list={list}
      />
      {error ? (
        <ErrorNote
          error={error}
          onRetry={() => {
            void categories.refetch()
            void policies.refetch()
          }}
        />
      ) : categories.isPending || policies.isPending ? (
        <LoadingBlock rows={6} />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<LayersIcon />}
          title={list.query ? 'No policy matches' : 'No categories yet'}
          description={list.query ? 'Try another name.' : 'Add the first category above.'}
        />
      ) : (
        <div className="grid min-w-0 items-start gap-5 xl:grid-cols-2">
          {shown.map((category) => (
            <CategoryCard
              key={category.id}
              category={category}
              policies={byCategory(category)}
              onWho={setWho}
              onArchived={refresh}
            />
          ))}
        </div>
      )}
      <HoldersSheet policy={who} today={today} onClose={() => setWho(null)} />
    </div>
  )
}
