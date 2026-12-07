import { NoticePageSchema, type Notice } from '@foresight/contracts'
import { useQuery } from '@tanstack/react-query'
import { AvatarStack } from '@/components/avatar-stack'
import { ChangeChip } from '@/components/change-chip'
import { Chip } from '@/components/chip'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PersonLink } from '@/components/person-link'
import { api } from '@/lib/api'
import { plural } from '@/lib/format'
import type { Lookups, Person } from '@/lib/lookups'
import { useLookups } from '@/lib/lookups'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { Card, Row, Section } from './parts'

type ChangeGroup = {
  key: string
  categoryId: string
  categoryName: string
  before: string[]
  after: string[]
  people: Person[]
}

const FEW = 3

const names = (policies: Notice['before']) => policies.map((policy) => policy.name)

const groupKey = (notice: Notice) =>
  [
    notice.categoryId,
    notice.before.map((policy) => policy.policyId).join(','),
    notice.after.map((policy) => policy.policyId).join(','),
  ].join('|')

/** Notices that make the same change (category, before, after) share one row. */
const groupNotices = (notices: Notice[]): ChangeGroup[] => {
  const groups = new Map<string, ChangeGroup>()
  for (const notice of notices) {
    const key = groupKey(notice)
    const group = groups.get(key) ?? {
      key,
      categoryId: notice.categoryId,
      categoryName: notice.categoryName,
      before: names(notice.before),
      after: names(notice.after),
      people: [],
    }
    if (!group.people.some((person) => person.id === notice.employeeId))
      group.people.push({ id: notice.employeeId, name: notice.fullName })
    groups.set(key, group)
  }
  return [...groups.values()]
}

const emptyLabelFor = (categoryId: string, lookups: Lookups | undefined) =>
  lookups?.categories.get(categoryId)?.cardinality === 'many' ? 'None' : 'No policy'

const ChangeRow = ({
  group,
  date,
  lookups,
}: {
  group: ChangeGroup
  date: string
  lookups: Lookups | undefined
}) => (
  <Row>
    <div className="flex min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-3 gap-y-2">
      {group.people.length > FEW ? (
        <div className="flex items-center gap-2">
          <AvatarStack people={group.people} size="sm" />
          <span className="hidden text-sm font-medium md:inline">
            {plural(group.people.length, 'person', 'people')}
          </span>
        </div>
      ) : null}
      {/* A few people read best by name; a crowd as a stack, with the names again on a phone. */}
      <ul
        className={cn(
          'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1',
          group.people.length > FEW && 'md:hidden',
        )}
      >
        {group.people.map((person) => (
          <li key={person.id} className="min-w-0">
            <PersonLink id={person.id} name={person.name} date={date} />
          </li>
        ))}
      </ul>
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Chip shape="square" size="sm">
        {group.categoryName}
      </Chip>
      <ChangeChip
        from={group.before}
        to={group.after}
        emptyLabel={emptyLabelFor(group.categoryId, lookups)}
      />
    </div>
  </Row>
)

/** "Changes today": every policy change effective on the date, same changes grouped. */
export const ChangesToday = ({ date }: { date: string }) => {
  const { lookups } = useLookups()
  const query = useQuery({
    queryKey: queryKeys.notices(date),
    queryFn: ({ signal }) =>
      api.get('/notices', NoticePageSchema, { date, limit: 500 }, { signal }),
  })

  const notices = query.data?.items ?? []
  const count = notices.length

  return (
    <Section label="Changes today">
      {query.isPending ? <LoadingBlock /> : null}
      {query.error ? <ErrorNote error={query.error} onRetry={() => void query.refetch()} /> : null}
      {query.data && count === 0 ? (
        <EmptyState
          title="No changes today"
          description="Policies change here when someone is hired, moves, or a rule starts or ends."
        />
      ) : null}
      {query.data && count > 0 ? (
        <Card>
          <div className="flex items-end gap-2">
            <span className="text-[44px] leading-none font-bold tracking-tight tabular-nums">
              {count}
            </span>
            <span className="pb-1 text-sm text-muted-foreground">
              {count === 1 ? 'change today' : 'changes today'}
            </span>
          </div>
          <ul className="flex flex-col">
            {groupNotices(notices).map((group) => (
              <ChangeRow key={group.key} group={group} date={date} lookups={lookups} />
            ))}
          </ul>
        </Card>
      ) : null}
    </Section>
  )
}
