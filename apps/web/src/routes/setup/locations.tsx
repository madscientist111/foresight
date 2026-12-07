import {
  WorkLocationPageSchema,
  WorkLocationSchema,
  type CreateWorkLocation,
} from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MapPinIcon } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { api } from '@/lib/api'
import { fieldErrorsFor } from '@/lib/error-copy'
import { countryName } from '@/lib/format'
import { queryKeys } from '@/lib/query-keys'
import { listState, splitDuplicate, useListParams } from './list-state'
import { AddButton, AddCard, ArchiveButton, ListToolbar, RecordList, TextField } from './parts'

// The countries HR can pick for a new office; the seed's own countries are among them.
const COUNTRIES = ['US', 'GB', 'DE', 'CA', 'FR', 'IE', 'IN', 'NL', 'ES', 'AU', 'SG', 'JP', 'BR']
const COUNTRY_OPTIONS = COUNTRIES.map((code) => ({
  value: code,
  label: countryName(code),
})).toSorted((a, b) => a.label.localeCompare(b.label))

const AddLocation = () => {
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: (body: CreateWorkLocation) => api.post('/work-locations', body, WorkLocationSchema),
  })
  const form = useForm({
    defaultValues: { name: '', country: '', state: '' },
    onSubmit: ({ value, formApi }) => {
      const state = value.state.trim()
      return create
        .mutateAsync({
          name: value.name.trim(),
          country: value.country,
          state: state === '' ? null : state,
        })
        .then(() => {
          formApi.reset()
          return queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })
        })
    },
  })
  const values = useStore(form.store, (state) => state.values)
  const { nameError, other } = splitDuplicate(create.error)
  const fieldErrors = fieldErrorsFor(create.error)
  const clearError = () => {
    if (create.error) create.reset()
  }
  return (
    <AddCard
      title="Add a location"
      label="Add a location"
      error={Object.keys(fieldErrors).length > 0 ? null : other}
      onSubmit={() => void form.handleSubmit().catch(() => undefined)}
    >
      <form.Field name="name">
        {(field) => (
          <TextField
            id="location-name"
            label="Name"
            value={field.state.value}
            onChange={(value) => {
              field.handleChange(value)
              clearError()
            }}
            error={nameError ?? fieldErrors.name}
          />
        )}
      </form.Field>
      <form.Field name="country">
        {(field) => (
          <Field data-invalid={fieldErrors.country ? true : undefined} className="min-w-0 md:w-56">
            <FieldLabel htmlFor="location-country">Country</FieldLabel>
            <Select
              value={field.state.value}
              onValueChange={(value) => {
                field.handleChange(value)
                clearError()
              }}
            >
              <SelectTrigger id="location-country" className="h-10 w-full md:h-9">
                <SelectValue placeholder="Pick a country" />
              </SelectTrigger>
              <SelectContent position="popper">
                {COUNTRY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {fieldErrors.country ? <FieldError>{fieldErrors.country}</FieldError> : null}
          </Field>
        )}
      </form.Field>
      <form.Field name="state">
        {(field) => (
          <TextField
            id="location-state"
            label="State (optional)"
            placeholder="CA"
            className="min-w-0 md:w-40"
            value={field.state.value}
            onChange={(value) => {
              field.handleChange(value)
              clearError()
            }}
            error={fieldErrors.state}
          />
        )}
      </form.Field>
      <AddButton
        disabled={values.name.trim() === '' || values.country === ''}
        pending={create.isPending}
      />
    </AddCard>
  )
}

export const LocationsTab = () => {
  const queryClient = useQueryClient()
  const list = useListParams()
  const state = listState(list)
  const locations = useQuery({
    queryKey: queryKeys.reference.workLocations(state.key),
    queryFn: ({ signal }) =>
      api.get('/work-locations', WorkLocationPageSchema, state.fetch, { signal }),
  })
  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })

  return (
    <div className="flex flex-col gap-5">
      <AddLocation />
      <ListToolbar
        id="locations"
        label="Search locations"
        placeholder="Search locations"
        list={list}
      />
      {locations.error ? (
        <ErrorNote error={locations.error} onRetry={() => void locations.refetch()} />
      ) : locations.isPending ? (
        <LoadingBlock rows={4} />
      ) : locations.data.items.length === 0 ? (
        <EmptyState
          icon={<MapPinIcon />}
          title={list.query ? 'No location matches' : 'No locations yet'}
          description={list.query ? 'Try another name.' : 'Add the first one above.'}
        />
      ) : (
        <RecordList
          label="Locations"
          rows={locations.data.items}
          columns={[
            { header: 'Country', cell: (row) => countryName(row.country) },
            { header: 'State', cell: (row) => row.state ?? '—' },
          ]}
          renderActions={(row) =>
            row.archivedAt ? null : (
              <ArchiveButton
                name={row.name}
                what="location"
                archive={() =>
                  api.post(`/work-locations/${row.id}/archive`, undefined, WorkLocationSchema)
                }
                onArchived={refresh}
              />
            )
          }
        />
      )}
    </div>
  )
}
