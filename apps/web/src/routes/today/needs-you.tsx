import { AttentionReportSchema, type AttentionReport } from '@foresight/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { Chip } from '@/components/chip'
import { CountTile } from '@/components/count-tile'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PersonLink } from '@/components/person-link'
import { PolicyChip } from '@/components/policy-chip'
import { api } from '@/lib/api'
import { formatInstant, plural } from '@/lib/format'
import type { Person } from '@/lib/lookups'
import { queryKeys } from '@/lib/query-keys'
import type { Tone } from '@/lib/tones'
import { Card, Row, Section } from './parts'

type TileKey = keyof AttentionReport['counts']

type TileSpec = { key: TileKey; label: string; tone: Tone }

const TILES: TileSpec[] = [
  { key: 'gaps', label: 'No policy', tone: 'danger' },
  { key: 'arbitraryWinners', label: 'Needs a priority', tone: 'warning' },
  { key: 'failedJobs', label: 'Updates that failed', tone: 'danger' },
  { key: 'stalePins', label: 'HR setting no longer needed', tone: 'neutral' },
  { key: 'onDefault', label: 'On company default', tone: 'neutral' },
]

const isTileKey = (value: string | null): value is TileKey =>
  TILES.some((tile) => tile.key === value)

type PersonEntry = { employeeId: string; fullName: string }

/** The distinct people of a list, in list order. */
const distinctPeople = (entries: PersonEntry[]): Person[] => {
  const seen = new Map<string, Person>()
  for (const entry of entries) {
    if (!seen.has(entry.employeeId))
      seen.set(entry.employeeId, { id: entry.employeeId, name: entry.fullName })
  }
  return [...seen.values()]
}

const peopleOf = (report: AttentionReport, key: TileKey): Person[] =>
  key === 'failedJobs' ? [] : distinctPeople(report[key])

const WhyLink = ({
  employeeId,
  categoryId,
  date,
}: {
  employeeId: string
  categoryId: string
  date: string
}) => (
  <Link
    to={`/people/${employeeId}?date=${date}&why=${categoryId}`}
    className="ml-auto inline-flex h-10 items-center rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:h-9"
  >
    Why?
  </Link>
)

type EntryRowProps = {
  date: string
  employeeId: string
  fullName: string
  categoryId: string
  categoryName: string
  policy?: { name: string; source: 'rule' | 'override' | 'default' }
}

const EntryRow = ({
  date,
  employeeId,
  fullName,
  categoryId,
  categoryName,
  policy,
}: EntryRowProps) => (
  <Row>
    <PersonLink id={employeeId} name={fullName} date={date} />
    <Chip shape="square" size="sm">
      {categoryName}
    </Chip>
    {policy ? <PolicyChip name={policy.name} source={policy.source} size="sm" /> : null}
    <WhyLink employeeId={employeeId} categoryId={categoryId} date={date} />
  </Row>
)

const EntryList = ({
  report,
  show,
  date,
}: {
  report: AttentionReport
  show: TileKey
  date: string
}) => {
  if (show === 'failedJobs') {
    return (
      <ul className="flex flex-col">
        {report.failedJobs.map((job) => (
          <Row key={job.id}>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone="danger" size="sm">
                  Update failed
                </Chip>
                {job.finishedAt ? (
                  <span className="text-[13px] text-muted-foreground">
                    {formatInstant(job.finishedAt)}
                  </span>
                ) : null}
              </div>
              <span className="font-mono text-[11px] break-all text-muted-foreground">
                {`Reference: ${job.id}`}
              </span>
            </div>
          </Row>
        ))}
      </ul>
    )
  }
  if (show === 'gaps') {
    return (
      <ul className="flex flex-col">
        {report.gaps.map((entry) => (
          <EntryRow key={`${entry.employeeId}-${entry.categoryId}`} date={date} {...entry} />
        ))}
      </ul>
    )
  }
  if (show === 'stalePins') {
    return (
      <ul className="flex flex-col">
        {report.stalePins.map((entry) => (
          <EntryRow
            key={entry.overrideId}
            date={date}
            {...entry}
            policy={{ name: entry.policyName, source: 'override' }}
          />
        ))}
      </ul>
    )
  }
  const source = show === 'onDefault' ? 'default' : 'rule'
  return (
    <ul className="flex flex-col">
      {report[show].map((entry) => (
        <EntryRow
          key={`${entry.employeeId}-${entry.categoryId}-${entry.policyId}`}
          date={date}
          {...entry}
          policy={{ name: entry.policyName, source }}
        />
      ))}
    </ul>
  )
}

const listTitle = (tile: TileSpec, report: AttentionReport) => {
  const count = report.counts[tile.key]
  if (tile.key === 'failedJobs') return `${tile.label} · ${plural(count, 'update', 'updates')}`
  return `${tile.label} · ${plural(peopleOf(report, tile.key).length, 'person', 'people')}`
}

/** "Needs you": one count tile per report list; the selected tile's list opens below. */
export const NeedsYou = ({ date }: { date: string }) => {
  const [params, setParams] = useSearchParams()
  const showParam = params.get('show')
  const show = isTileKey(showParam) ? showParam : null

  const query = useQuery({
    queryKey: queryKeys.attention(date),
    queryFn: ({ signal }) =>
      api.get('/reports/attention', AttentionReportSchema, { date }, { signal }),
  })

  const select = (key: TileKey) => {
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (key === show) next.delete('show')
      else next.set('show', key)
      return next
    })
  }

  const report = query.data
  const selected = TILES.find((tile) => tile.key === show)

  return (
    <Section label="Needs you">
      {query.isPending ? <LoadingBlock rows={2} /> : null}
      {query.error ? <ErrorNote error={query.error} onRetry={() => void query.refetch()} /> : null}
      {report ? (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4 md:gap-5">
            {TILES.map((tile) => (
              <CountTile
                key={tile.key}
                label={tile.label}
                count={report.counts[tile.key]}
                tone={tile.tone}
                people={peopleOf(report, tile.key)}
                selected={tile.key === show}
                action={{
                  label: tile.key === show ? 'Hide' : 'Show',
                  onClick: () => select(tile.key),
                }}
              />
            ))}
          </div>
          {selected ? (
            <Card>
              <h3 className="text-base font-semibold">{listTitle(selected, report)}</h3>
              {report.counts[selected.key] === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing here today.</p>
              ) : (
                <EntryList report={report} show={selected.key} date={date} />
              )}
            </Card>
          ) : null}
        </>
      ) : null}
    </Section>
  )
}
