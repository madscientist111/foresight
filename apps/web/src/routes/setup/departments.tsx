import { DepartmentPageSchema, DepartmentSchema, type CreateDepartment } from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2Icon } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { api } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { listState, splitDuplicate, useListParams } from './list-state'
import { AddButton, AddCard, ArchiveButton, ListToolbar, RecordList, TextField } from './parts'

const AddDepartment = () => {
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: (body: CreateDepartment) => api.post('/departments', body, DepartmentSchema),
  })
  const form = useForm({
    defaultValues: { name: '' },
    onSubmit: ({ value, formApi }) =>
      create.mutateAsync({ name: value.name.trim() }).then(() => {
        formApi.reset()
        return queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })
      }),
  })
  const name = useStore(form.store, (state) => state.values.name)
  const { nameError, other } = splitDuplicate(create.error)
  return (
    <AddCard
      title="Add a department"
      label="Add a department"
      error={other}
      onSubmit={() => void form.handleSubmit().catch(() => undefined)}
    >
      <form.Field name="name">
        {(field) => (
          <TextField
            id="department-name"
            label="Name"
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
    </AddCard>
  )
}

export const DepartmentsTab = () => {
  const queryClient = useQueryClient()
  const list = useListParams()
  const state = listState(list)
  const departments = useQuery({
    queryKey: queryKeys.reference.departments(state.key),
    queryFn: ({ signal }) => api.get('/departments', DepartmentPageSchema, state.fetch, { signal }),
  })
  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })

  return (
    <div className="flex flex-col gap-5">
      <AddDepartment />
      <ListToolbar
        id="departments"
        label="Search departments"
        placeholder="Search departments"
        list={list}
      />
      {departments.error ? (
        <ErrorNote error={departments.error} onRetry={() => void departments.refetch()} />
      ) : departments.isPending ? (
        <LoadingBlock rows={4} />
      ) : departments.data.items.length === 0 ? (
        <EmptyState
          icon={<Building2Icon />}
          title={list.query ? 'No department matches' : 'No departments yet'}
          description={list.query ? 'Try another name.' : 'Add the first one above.'}
        />
      ) : (
        <RecordList
          label="Departments"
          rows={departments.data.items}
          columns={[]}
          renderActions={(row) =>
            row.archivedAt ? null : (
              <ArchiveButton
                name={row.name}
                what="department"
                archive={() =>
                  api.post(`/departments/${row.id}/archive`, undefined, DepartmentSchema)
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
