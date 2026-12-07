import { useState } from 'react'
import {
  AddMemberResponseSchema,
  GroupMemberListSchema,
  GroupPageSchema,
  GroupSchema,
  PatchMembershipResponseSchema,
  type AddMemberBody,
  type CreateGroup,
  type Group,
  type GroupMemberItem,
} from '@foresight/contracts'
import { useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UsersIcon, UsersRoundIcon } from 'lucide-react'
import { DateField } from '@/components/date-field'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { JobProgress } from '@/components/job-progress'
import { LoadingBlock } from '@/components/loading-block'
import { PersonLink } from '@/components/person-link'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { api } from '@/lib/api'
import { fieldErrorsFor } from '@/lib/error-copy'
import { addDays, formatDate, formatRange } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { invalidateAfterWrite } from '@/lib/query-client'
import { queryKeys } from '@/lib/query-keys'
import { listState, splitDuplicate, useListParams } from './list-state'
import {
  AddButton,
  AddCard,
  ArchiveButton,
  ListToolbar,
  PersonPicker,
  RecordList,
  TextField,
} from './parts'

const AddGroup = () => {
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: (body: CreateGroup) => api.post('/groups', body, GroupSchema),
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
      title="Add a group"
      label="Add a group"
      error={other}
      onSubmit={() => void form.handleSubmit().catch(() => undefined)}
    >
      <form.Field name="name">
        {(field) => (
          <TextField
            id="group-name"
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

/** One member on the date: who, since when, and "End membership" (a "Stop on" day). */
const MemberRow = ({
  item,
  today,
  onJob,
}: {
  item: GroupMemberItem
  today: string
  onJob: (jobId: string) => void
}) => {
  const queryClient = useQueryClient()
  const { membership, employee } = item
  const [ending, setEnding] = useState(false)
  const firstStop = addDays(membership.validFrom, 1)
  const [stopOn, setStopOn] = useState(today > firstStop ? today : firstStop)
  const end = useMutation({
    mutationFn: (validTo: string) =>
      api.patch(`/group-memberships/${membership.id}`, { validTo }, PatchMembershipResponseSchema),
    onSuccess: (result) => {
      setEnding(false)
      if (result.jobId) onJob(result.jobId)
      void queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })
    },
  })
  return (
    <li
      data-testid="group-member"
      className="flex flex-col gap-2.5 border-t py-3 first:border-t-0 first:pt-0 last:pb-0"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <PersonLink id={employee.id} name={employee.fullName} />
          <span className="pl-8 text-[13px] text-muted-foreground">
            {formatRange(membership.validFrom, membership.validTo)}
          </span>
        </div>
        {ending ? null : (
          <Button
            type="button"
            variant="outline"
            className="h-10 md:h-9"
            aria-label={`End membership of ${employee.fullName}`}
            onClick={() => setEnding(true)}
          >
            End membership
          </Button>
        )}
      </div>
      {ending ? (
        <form
          noValidate
          aria-label={`End membership of ${employee.fullName}`}
          className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (stopOn) end.mutate(stopOn)
          }}
        >
          <DateField
            id={`stop-${membership.id}`}
            label="Stop on"
            value={stopOn}
            min={firstStop}
            onChange={setStopOn}
            error={fieldErrorsFor(end.error).validTo}
          />
          <p className="text-[13px] text-muted-foreground">
            {stopOn
              ? `Not in the group from ${formatDate(stopOn)}; last day ${formatDate(addDays(stopOn, -1))}.`
              : 'Pick the first day they are no longer in the group.'}
          </p>
          {end.error ? <ErrorNote error={end.error} variant="inline" /> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className="h-10 md:h-9" disabled={!stopOn || end.isPending}>
              {end.isPending ? 'Saving…' : 'End membership'}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-10 md:h-9"
              onClick={() => {
                setEnding(false)
                end.reset()
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  )
}

const AddMember = ({
  group,
  today,
  employees,
  onJob,
}: {
  group: Group
  today: string
  employees: Map<string, string>
  onJob: (jobId: string) => void
}) => {
  const queryClient = useQueryClient()
  const add = useMutation({
    mutationFn: (body: AddMemberBody) =>
      api.post(`/groups/${group.id}/members`, body, AddMemberResponseSchema),
  })
  const form = useForm({
    defaultValues: { employeeId: '', validFrom: today, until: '' },
    onSubmit: ({ value, formApi }) =>
      add
        .mutateAsync({
          employeeId: value.employeeId,
          validFrom: value.validFrom,
          // "Until" is the last day in the group; the API's end is the day after.
          validTo: value.until ? addDays(value.until, 1) : null,
        })
        .then((result) => {
          formApi.reset()
          onJob(result.jobId)
          return queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })
        }),
  })
  const values = useStore(form.store, (state) => state.values)
  const errors = fieldErrorsFor(add.error)
  return (
    <form
      noValidate
      aria-label="Add member"
      className="flex flex-col gap-3.5 rounded-xl border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <h3 className="text-base font-semibold">Add member</h3>
      <form.Field name="employeeId">
        {(field) => (
          <Field className="min-w-0">
            <FieldLabel htmlFor="member-person">Person</FieldLabel>
            <PersonPicker
              id="member-person"
              value={field.state.value}
              onChange={field.handleChange}
              employees={employees}
            />
          </Field>
        )}
      </form.Field>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <form.Field name="validFrom">
          {(field) => (
            <DateField
              id="member-from"
              label="From"
              required
              value={field.state.value}
              onChange={field.handleChange}
              error={errors.validFrom}
            />
          )}
        </form.Field>
        <form.Field name="until">
          {(field) => (
            <DateField
              id="member-until"
              label="Until (optional)"
              value={field.state.value}
              min={values.validFrom}
              onChange={field.handleChange}
              error={errors.validTo}
            />
          )}
        </form.Field>
      </div>
      {add.error && Object.keys(errors).length === 0 ? (
        <ErrorNote error={add.error} variant="inline" />
      ) : null}
      <Button
        type="submit"
        className="h-10 w-fit md:h-9"
        disabled={values.employeeId === '' || values.validFrom === '' || add.isPending}
      >
        {add.isPending ? 'Adding…' : 'Add member'}
      </Button>
    </form>
  )
}

const MembersBody = ({
  group,
  today,
  lookups,
}: {
  group: Group
  today: string
  lookups?: Lookups
}) => {
  const queryClient = useQueryClient()
  const [jobId, setJobId] = useState<string | null>(null)
  const members = useQuery({
    queryKey: queryKeys.reference.groupMembers(group.id, today),
    queryFn: ({ signal }) =>
      api.get(`/groups/${group.id}/members`, GroupMemberListSchema, { asOf: today }, { signal }),
  })
  return (
    <div className="flex min-w-0 flex-col gap-5 px-4 pb-6 md:px-6">
      {jobId ? (
        <JobProgress
          key={jobId}
          jobId={jobId}
          label="Updating their policies"
          onDone={() => void invalidateAfterWrite(queryClient)}
        />
      ) : null}
      {members.error ? (
        <ErrorNote error={members.error} onRetry={() => void members.refetch()} />
      ) : members.isPending ? (
        <LoadingBlock rows={3} />
      ) : members.data.items.length === 0 ? (
        <EmptyState
          icon={<UsersIcon />}
          title="Nobody in this group today"
          description="Add a member below."
        />
      ) : (
        <section className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4">
          <h3 className="text-base font-semibold">{`Members on ${formatDate(today)}`}</h3>
          <ul aria-label="Members" className="flex flex-col">
            {members.data.items.map((item) => (
              <MemberRow key={item.membership.id} item={item} today={today} onJob={setJobId} />
            ))}
          </ul>
        </section>
      )}
      {group.archivedAt ? (
        <p className="text-sm text-muted-foreground">
          This group is archived, so nobody can be added to it.
        </p>
      ) : lookups ? (
        <AddMember group={group} today={today} employees={lookups.employees} onJob={setJobId} />
      ) : null}
    </div>
  )
}

const MembersSheet = ({
  group,
  today,
  lookups,
  onClose,
}: {
  group: Group | null
  today: string
  lookups?: Lookups
  onClose: () => void
}) => (
  <Sheet open={group !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
    <SheetContent
      side="right"
      className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-none data-[side=right]:md:w-[720px]"
    >
      <SheetHeader className="px-4 pt-5 pr-14 pb-4 md:px-6">
        <SheetTitle className="text-lg font-semibold">{group?.name ?? 'Group'}</SheetTitle>
        <SheetDescription>Who is in this group, and from when.</SheetDescription>
      </SheetHeader>
      {group ? <MembersBody group={group} today={today} lookups={lookups} /> : null}
    </SheetContent>
  </Sheet>
)

export const GroupsTab = ({ today, lookups }: { today: string; lookups?: Lookups }) => {
  const queryClient = useQueryClient()
  const list = useListParams()
  const state = listState(list)
  const [open, setOpen] = useState<Group | null>(null)
  const groups = useQuery({
    queryKey: queryKeys.reference.groups(state.key),
    queryFn: ({ signal }) => api.get('/groups', GroupPageSchema, state.fetch, { signal }),
  })
  const refresh = () => void queryClient.invalidateQueries({ queryKey: queryKeys.reference.all })

  return (
    <div className="flex flex-col gap-5">
      <AddGroup />
      <ListToolbar id="groups" label="Search groups" placeholder="Search groups" list={list} />
      {groups.error ? (
        <ErrorNote error={groups.error} onRetry={() => void groups.refetch()} />
      ) : groups.isPending ? (
        <LoadingBlock rows={4} />
      ) : groups.data.items.length === 0 ? (
        <EmptyState
          icon={<UsersRoundIcon />}
          title={list.query ? 'No group matches' : 'No groups yet'}
          description={list.query ? 'Try another name.' : 'Add the first one above.'}
        />
      ) : (
        <RecordList
          label="Groups"
          rows={groups.data.items}
          columns={[]}
          renderActions={(row) => (
            <>
              <Button
                type="button"
                variant="outline"
                className="h-10 md:h-9"
                aria-label={`Members of ${row.name}`}
                onClick={() => setOpen(row)}
              >
                <UsersIcon aria-hidden="true" />
                Members
              </Button>
              {row.archivedAt ? null : (
                <ArchiveButton
                  name={row.name}
                  what="group"
                  archive={() => api.post(`/groups/${row.id}/archive`, undefined, GroupSchema)}
                  onArchived={refresh}
                />
              )}
            </>
          )}
        />
      )}
      <MembersSheet group={open} today={today} lookups={lookups} onClose={() => setOpen(null)} />
    </div>
  )
}
