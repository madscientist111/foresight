import { useEffect, useMemo, useState } from 'react'
import {
  EmployeePageSchema,
  EmployeeVersionListSchema,
  EmploymentTypeSchema,
  WorkLocationPageSchema,
  type EmployeeListQuery,
  type EmploymentStatus,
} from '@foresight/contracts'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { PlusIcon, SearchIcon, UsersIcon } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { Chip } from '@/components/chip'
import { EmptyState } from '@/components/empty-state'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PageHeader } from '@/components/page-header'
import { PersonLink } from '@/components/person-link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { api } from '@/lib/api'
import { countryName } from '@/lib/format'
import { useLookups, type Lookups } from '@/lib/lookups'
import { queryKeys } from '@/lib/query-keys'
import { valueLabel } from '@/lib/vocabulary'
import { listLocationText, notEmployedText } from './people-helpers'

// U2, first half: HR finds a person. Filters, sort and search live in the URL so a list can be
// shared; the list pages by cursor ("Load more").

const PAGE_SIZE = 50
const ALL = 'all'
const FILTER_KEYS = ['query', 'departmentId', 'country', 'employmentType', 'sort'] as const

const SORTS = [
  { value: 'fullName:asc', label: 'Name, A to Z', sortBy: 'fullName', sortOrder: 'asc' },
  { value: 'fullName:desc', label: 'Name, Z to A', sortBy: 'fullName', sortOrder: 'desc' },
  { value: 'email:asc', label: 'Email', sortBy: 'email', sortOrder: 'asc' },
  { value: 'hireDate:desc', label: 'Newest hires first', sortBy: 'hireDate', sortOrder: 'desc' },
  { value: 'hireDate:asc', label: 'Longest serving first', sortBy: 'hireDate', sortOrder: 'asc' },
] as const

type Filters = Pick<
  Partial<EmployeeListQuery>,
  'query' | 'departmentId' | 'country' | 'employmentType' | 'sortBy' | 'sortOrder'
>

const readFilters = (params: URLSearchParams): Filters => {
  const sort = SORTS.find((item) => item.value === params.get('sort'))
  const employmentType = EmploymentTypeSchema.options.find(
    (option) => option === params.get('employmentType'),
  )
  const filters: Filters = {}
  const query = params.get('query')?.trim()
  const departmentId = params.get('departmentId')
  const country = params.get('country')
  if (query) filters.query = query
  if (departmentId) filters.departmentId = departmentId
  if (country) filters.country = country
  if (employmentType) filters.employmentType = employmentType
  if (sort) {
    filters.sortBy = sort.sortBy
    filters.sortOrder = sort.sortOrder
  }
  return filters
}

const useEmployeeList = (filters: Filters) =>
  useInfiniteQuery({
    queryKey: queryKeys.employees.list({ ...filters, limit: PAGE_SIZE }),
    // An empty cursor is dropped by the fetch wrapper, so the first page asks without one.
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) =>
      api.get(
        '/employees',
        EmployeePageSchema,
        { ...filters, limit: PAGE_SIZE, cursor: pageParam },
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })

/** Every work location (archived too), for the country filter. Same cache entry as the lookups. */
const useWorkLocations = () =>
  useQuery({
    queryKey: queryKeys.reference.workLocations({ includeArchived: true, limit: 500 }),
    queryFn: ({ signal }) =>
      api.get(
        '/work-locations',
        WorkLocationPageSchema,
        { includeArchived: 'true', limit: 500 },
        { signal },
      ),
    staleTime: 5 * 60_000,
  })

type Row = {
  id: string
  fullName: string
  email: string
  status: EmploymentStatus
  version: {
    departmentId: string
    workLocationId: string | null
    country: string
    state: string | null
    employmentType: string
  } | null
}

/** "Starts 5 Jan 2027" needs the future version, which the list row does not carry. */
const StatusChip = ({ id, status }: { id: string; status: EmploymentStatus }) => {
  const versions = useQuery({
    queryKey: queryKeys.employees.versions(id, {}),
    queryFn: ({ signal }) =>
      api.get(`/employees/${id}/versions`, EmployeeVersionListSchema, undefined, { signal }),
    enabled: status === 'not_started',
  })
  if (status === 'employed') return null
  if (status === 'ended') return <Chip tone="neutral">Left</Chip>
  // Before the first version, the words are "Starts <its first day>".
  const label = versions.data ? notEmployedText(versions.data.items, '0000-01-01') : 'Starts later'
  return <Chip tone="neutral">{label}</Chip>
}

const departmentText = (row: Row, lookups?: Lookups) =>
  row.version ? (lookups?.departments.get(row.version.departmentId) ?? '—') : '—'

const typeText = (row: Row) =>
  row.version ? valueLabel('employment_type', row.version.employmentType) : '—'

const locationText = (row: Row, lookups?: Lookups) =>
  row.version ? listLocationText(row.version, lookups) : '—'

const PeopleTable = ({ rows, lookups }: { rows: Row[]; lookups?: Lookups }) => (
  <div className="hidden overflow-hidden rounded-xl border bg-card md:block">
    <Table>
      <TableHeader className="bg-muted">
        <TableRow>
          <TableHead className="pl-5">Person</TableHead>
          <TableHead>Department</TableHead>
          <TableHead>Location</TableHead>
          <TableHead>Type</TableHead>
          <TableHead className="pr-5">Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id} data-testid="person-row">
            <TableCell className="py-3 pl-5">
              <div className="flex min-w-0 flex-col gap-0.5">
                <PersonLink id={row.id} name={row.fullName} />
                <span className="pl-8 text-[13px] text-muted-foreground">{row.email}</span>
              </div>
            </TableCell>
            <TableCell>{departmentText(row, lookups)}</TableCell>
            <TableCell>{locationText(row, lookups)}</TableCell>
            <TableCell>{typeText(row)}</TableCell>
            <TableCell className="pr-5">
              <StatusChip id={row.id} status={row.status} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </div>
)

const PeopleCards = ({ rows, lookups }: { rows: Row[]; lookups?: Lookups }) => (
  <ul className="flex flex-col gap-3 md:hidden">
    {rows.map((row) => (
      <li
        key={row.id}
        data-testid="person-card"
        className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4"
      >
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <PersonLink id={row.id} name={row.fullName} />
          <StatusChip id={row.id} status={row.status} />
        </div>
        <span className="truncate text-[13px] text-muted-foreground">{row.email}</span>
        {row.version ? (
          <div className="flex flex-wrap gap-2">
            <Chip size="sm">{departmentText(row, lookups)}</Chip>
            <Chip size="sm">{locationText(row, lookups)}</Chip>
            <Chip size="sm">{typeText(row)}</Chip>
          </div>
        ) : null}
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
  allLabel?: string
}) => (
  <Select value={value ?? ALL} onValueChange={(next) => onChange(next === ALL ? undefined : next)}>
    <SelectTrigger aria-label={label} className="h-10 w-full min-w-0 bg-card sm:w-auto md:h-9">
      <SelectValue />
    </SelectTrigger>
    <SelectContent position="popper">
      {allLabel ? <SelectItem value={ALL}>{allLabel}</SelectItem> : null}
      {options.map((option) => (
        <SelectItem key={option.value} value={option.value}>
          {option.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
)

const byLabel = (a: Option, b: Option) => a.label.localeCompare(b.label)

export const PeoplePage = () => {
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => readFilters(params), [params])
  const { lookups, error: lookupsError } = useLookups()
  const locations = useWorkLocations()
  const list = useEmployeeList(filters)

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
  // Back/forward change the URL: the box follows unless it already says that (adjusting state
  // while rendering, React's pattern for state derived from a changing input).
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

  const clearFilters = () => {
    setSearch('')
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const key of FILTER_KEYS) next.delete(key)
      return next
    })
  }
  const anyFilter = FILTER_KEYS.some((key) => params.has(key))

  const rows: Row[] = list.data?.pages.flatMap((page) => page.items) ?? []

  const departmentOptions = [...(lookups?.departments ?? new Map<string, string>())]
    .map(([value, label]) => ({ value, label }))
    .toSorted(byLabel)
  const countries = new Set([
    ...(locations.data?.items.map((location) => location.country) ?? []),
    ...rows.flatMap((row) => (row.version ? [row.version.country] : [])),
    ...(filters.country ? [filters.country] : []),
  ])
  const countryOptions = [...countries]
    .map((code) => ({ value: code, label: countryName(code) }))
    .toSorted(byLabel)
  const typeOptions = EmploymentTypeSchema.options.map((option) => ({
    value: option,
    label: valueLabel('employment_type', option),
  }))
  const sortOptions = SORTS.map(({ value, label }) => ({ value, label }))

  const error = list.error ?? lookupsError
  return (
    <>
      <PageHeader
        title="People"
        actions={
          <Button asChild className="h-10 md:h-9">
            <Link to="/people/new">
              <PlusIcon aria-hidden="true" />
              New hire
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
            aria-label="Search people"
            placeholder="Search name or email"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-10 bg-card pl-9 md:h-9"
          />
        </div>
        <FilterSelect
          label="Department"
          allLabel="All departments"
          value={filters.departmentId}
          onChange={(value) => setParam('departmentId', value)}
          options={departmentOptions}
        />
        <FilterSelect
          label="Country"
          allLabel="All countries"
          value={filters.country}
          onChange={(value) => setParam('country', value)}
          options={countryOptions}
        />
        <FilterSelect
          label="Employment type"
          allLabel="All types"
          value={filters.employmentType}
          onChange={(value) => setParam('employmentType', value)}
          options={typeOptions}
        />
        <FilterSelect
          label="Sort"
          value={params.get('sort') ?? SORTS[0].value}
          onChange={(value) => setParam('sort', value === SORTS[0].value ? undefined : value)}
          options={sortOptions}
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
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<UsersIcon />}
          title="No one matches"
          description="Try another name or fewer filters."
          action={
            anyFilter ? (
              <Button variant="outline" className="h-10 md:h-9" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="flex flex-col gap-4">
          <PeopleTable rows={rows} lookups={lookups} />
          <PeopleCards rows={rows} lookups={lookups} />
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
