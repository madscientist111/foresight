import { useEffect, useMemo, useState } from 'react'
import {
  RuleDetailSchema,
  RulePageSchema,
  RuleStatusSchema,
  type RuleListQuery,
  type RuleStatus,
  type RuleSummary,
} from '@foresight/contracts'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ListChecksIcon, PlusIcon, SearchIcon } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Chip, type Tone } from '@/components/chip'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PageHeader } from '@/components/page-header'
import { PolicyChip } from '@/components/policy-chip'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { api } from '@/lib/api'
import { formatRange } from '@/lib/format'
import { useLookups, type Lookups } from '@/lib/lookups'
import { queryKeys } from '@/lib/query-keys'
import { useToday } from '@/lib/session'
import { baseVersion } from './draft'

// The rules HR has written. Filters live in the URL so a list can be shared; keyset pages with
// "Load more".

const PAGE_SIZE = 50
const ALL = 'all'
const FILTER_KEYS = ['query', 'categoryId', 'status'] as const

type Filters = Pick<Partial<RuleListQuery>, 'query' | 'categoryId' | 'status'>

const readFilters = (params: URLSearchParams): Filters => {
  const filters: Filters = {}
  const query = params.get('query')?.trim()
  const categoryId = params.get('categoryId')
  const status = RuleStatusSchema.options.find((option) => option === params.get('status'))
  if (query) filters.query = query
  if (categoryId) filters.categoryId = categoryId
  if (status) filters.status = status
  return filters
}

const STATUS: Record<RuleStatus, { label: string; tone: Tone }> = {
  live: { label: 'Live', tone: 'success' },
  scheduled: { label: 'Scheduled', tone: 'info' },
  ended: { label: 'Ended', tone: 'neutral' },
}

const StatusChip = ({ status }: { status: RuleStatus }) => (
  <Chip tone={STATUS[status].tone} size="sm">
    {STATUS[status].label}
  </Chip>
)

const categoryNames = (rule: RuleSummary, lookups?: Lookups) => [
  ...new Set(
    rule.policyIds.flatMap((id) => {
      const policy = lookups?.policies.get(id)
      const category = policy ? lookups?.categories.get(policy.categoryId) : undefined
      return category ? [category.name] : []
    }),
  ),
]

const Policies = ({ rule, lookups }: { rule: RuleSummary; lookups?: Lookups }) => (
  <div className="flex min-w-0 flex-wrap gap-1.5">
    {rule.policyIds.map((id) => (
      <PolicyChip key={id} size="sm" name={lookups?.policies.get(id)?.name ?? 'A policy'} />
    ))}
  </div>
)

const Categories = ({ rule, lookups }: { rule: RuleSummary; lookups?: Lookups }) => (
  <div className="flex min-w-0 flex-wrap gap-1.5">
    {categoryNames(rule, lookups).map((name) => (
      <Chip key={name} size="sm">
        {name}
      </Chip>
    ))}
  </div>
)

/** Dates and priority of the version in force: the list row does not carry them. */
const useRuleDates = (ruleId: string, today: string | undefined) => {
  const detail = useQuery({
    queryKey: queryKeys.rules.detail(ruleId),
    queryFn: ({ signal }) => api.get(`/rules/${ruleId}`, RuleDetailSchema, undefined, { signal }),
  })
  const version = detail.data && today ? baseVersion(detail.data.versions, today) : undefined
  return { version, isPending: detail.isPending }
}

const DatesText = ({ ruleId, today }: { ruleId: string; today: string | undefined }) => {
  const { version, isPending } = useRuleDates(ruleId, today)
  if (isPending) return <Skeleton className="h-4 w-28" />
  if (!version) return <span className="text-muted-foreground">—</span>
  return <span>{formatRange(version.validFrom, version.validTo)}</span>
}

const PriorityText = ({ ruleId, today }: { ruleId: string; today: string | undefined }) => {
  const { version, isPending } = useRuleDates(ruleId, today)
  if (isPending) return <Skeleton className="h-4 w-16" />
  if (!version || version.priority === null) {
    return <span className="text-muted-foreground">No priority</span>
  }
  return <span>{`Priority ${version.priority}`}</span>
}

type ListProps = { rules: RuleSummary[]; lookups?: Lookups; today: string | undefined }

const RulesTable = ({ rules, lookups, today }: ListProps) => {
  const navigate = useNavigate()
  return (
    <div className="hidden overflow-hidden rounded-xl border bg-card md:block">
      <Table>
        <TableHeader className="bg-muted">
          <TableRow>
            <TableHead className="pl-5">Rule</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Gives</TableHead>
            <TableHead>Dates</TableHead>
            <TableHead>Priority</TableHead>
            <TableHead className="pr-5">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rules.map((rule) => (
            <TableRow
              key={rule.id}
              data-testid="rule-row"
              className="cursor-pointer"
              onClick={() => void navigate(`/rules/${rule.id}`)}
            >
              <TableCell className="py-3 pl-5 whitespace-normal">
                <Link
                  to={`/rules/${rule.id}`}
                  className="font-medium hover:text-primary hover:underline"
                  onClick={(event) => event.stopPropagation()}
                >
                  {rule.name}
                </Link>
              </TableCell>
              <TableCell className="whitespace-normal">
                <Categories rule={rule} lookups={lookups} />
              </TableCell>
              <TableCell className="max-w-72 whitespace-normal">
                <Policies rule={rule} lookups={lookups} />
              </TableCell>
              <TableCell className="text-[13px]">
                <DatesText ruleId={rule.id} today={today} />
              </TableCell>
              <TableCell className="text-[13px]">
                <PriorityText ruleId={rule.id} today={today} />
              </TableCell>
              <TableCell className="pr-5">
                <StatusChip status={rule.status} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

const RuleCards = ({ rules, lookups, today }: ListProps) => (
  <ul className="flex flex-col gap-3 md:hidden">
    {rules.map((rule) => (
      <li key={rule.id} data-testid="rule-card">
        <Link
          to={`/rules/${rule.id}`}
          className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-4 hover:shadow-sm"
        >
          <div className="flex min-w-0 items-start justify-between gap-2">
            <span className="min-w-0 font-medium break-words">{rule.name}</span>
            <StatusChip status={rule.status} />
          </div>
          <Categories rule={rule} lookups={lookups} />
          <Policies rule={rule} lookups={lookups} />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
            <DatesText ruleId={rule.id} today={today} />
            <PriorityText ruleId={rule.id} today={today} />
          </div>
        </Link>
      </li>
    ))}
  </ul>
)

type Option = { value: string; label: string }

const FilterSelect = ({
  label,
  value,
  onChange,
  options,
  allLabel,
}: {
  label: string
  value: string | undefined
  onChange: (value: string | undefined) => void
  options: Option[]
  allLabel: string
}) => (
  <Select value={value ?? ALL} onValueChange={(next) => onChange(next === ALL ? undefined : next)}>
    <SelectTrigger aria-label={label} className="h-10 w-full min-w-0 bg-card sm:w-auto md:h-9">
      <SelectValue />
    </SelectTrigger>
    <SelectContent position="popper">
      <SelectItem value={ALL}>{allLabel}</SelectItem>
      {options.map((option) => (
        <SelectItem key={option.value} value={option.value}>
          {option.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
)

const useRuleList = (filters: Filters) =>
  useInfiniteQuery({
    queryKey: queryKeys.rules.list({ ...filters, limit: PAGE_SIZE }),
    // An empty cursor is dropped by the fetch wrapper, so the first page asks without one.
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) =>
      api.get(
        '/rules',
        RulePageSchema,
        { ...filters, limit: PAGE_SIZE, cursor: pageParam },
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })

export const RulesPage = () => {
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => readFilters(params), [params])
  const { lookups, error: lookupsError } = useLookups()
  const { today } = useToday()
  const list = useRuleList(filters)

  const setParam = (key: string, value: string | undefined) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    })

  // The search box writes to the URL 300 ms after the last keystroke (replacing, not pushing).
  const urlQuery = params.get('query') ?? ''
  const [search, setSearch] = useState(urlQuery)
  const [seenQuery, setSeenQuery] = useState(urlQuery)
  if (seenQuery !== urlQuery) {
    setSeenQuery(urlQuery)
    if (search.trim() !== urlQuery.trim()) setSearch(urlQuery)
  }
  useEffect(() => {
    const typed = search.trim()
    if (typed === urlQuery.trim()) return
    const timer = window.setTimeout(
      () =>
        setParams(
          (previous) => {
            const next = new URLSearchParams(previous)
            if (typed) next.set('query', typed)
            else next.delete('query')
            return next
          },
          { replace: true },
        ),
      300,
    )
    return () => window.clearTimeout(timer)
  }, [search, urlQuery, setParams])

  const anyFilter = FILTER_KEYS.some((key) => params.has(key))
  const clearFilters = () => {
    setSearch('')
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const key of FILTER_KEYS) next.delete(key)
      return next
    })
  }

  const rules = list.data?.pages.flatMap((page) => page.items) ?? []
  const categoryOptions = [...(lookups?.categories.values() ?? [])]
    .map((category) => ({ value: category.id, label: category.name }))
    .toSorted((a, b) => a.label.localeCompare(b.label))
  const statusOptions = RuleStatusSchema.options.map((status) => ({
    value: status,
    label: STATUS[status].label,
  }))

  const error = list.error ?? lookupsError
  return (
    <>
      <PageHeader
        title="Rules"
        actions={
          <Button asChild className="h-10 md:h-9">
            <Link to="/rules/new">
              <PlusIcon aria-hidden="true" />
              New rule
            </Link>
          </Button>
        }
      />

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative min-w-0 sm:w-72">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label="Search rules"
            placeholder="Search rule names"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-10 bg-card pl-9 md:h-9"
          />
        </div>
        <FilterSelect
          label="Category"
          allLabel="All categories"
          value={filters.categoryId}
          onChange={(value) => setParam('categoryId', value)}
          options={categoryOptions}
        />
        <FilterSelect
          label="Status"
          allLabel="Any status"
          value={filters.status}
          onChange={(value) => setParam('status', value)}
          options={statusOptions}
        />
        {anyFilter ? (
          <Button variant="ghost" className="h-10 w-fit md:h-9" onClick={clearFilters}>
            Clear filters
          </Button>
        ) : null}
      </div>

      {error ? (
        <ErrorNote error={error} onRetry={() => void list.refetch()} />
      ) : list.isPending ? (
        <LoadingBlock rows={6} />
      ) : rules.length === 0 ? (
        <EmptyState
          icon={<ListChecksIcon />}
          title={anyFilter ? 'No rule matches' : 'No rules yet'}
          description={
            anyFilter
              ? 'Try another name or fewer filters.'
              : 'A rule gives policies to the people who match it.'
          }
          action={
            anyFilter ? (
              <Button variant="outline" className="h-10 md:h-9" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : (
              <Button asChild className="h-10 md:h-9">
                <Link to="/rules/new">New rule</Link>
              </Button>
            )
          }
        />
      ) : (
        <div className="flex flex-col gap-4">
          <RulesTable rules={rules} lookups={lookups} today={today} />
          <RuleCards rules={rules} lookups={lookups} today={today} />
          {list.hasNextPage ? (
            <Button
              variant="outline"
              className="h-10 w-fit self-center bg-card md:h-9"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
            </Button>
          ) : null}
        </div>
      )}
    </>
  )
}
