import { Chip } from '@/components/chip'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PageHeader } from '@/components/page-header'
import { formatDateLong } from '@/lib/format'
import { useToday } from '@/lib/session'
import { ChangesToday } from './changes-today'
import { NeedsYou } from './needs-you'
import { NightlyCard } from './nightly-card'
import { Updating } from './updating'

/** HR home: what needs attention, today's policy changes, updates running now, the demo clock. */
export const TodayPage = () => {
  const { today, error, refetch } = useToday()

  return (
    <>
      <PageHeader
        title="Today"
        meta={
          today ? (
            <Chip shape="square" tone="neutral">
              {formatDateLong(today)}
            </Chip>
          ) : null
        }
      />
      {error ? <ErrorNote error={error} onRetry={() => void refetch()} /> : null}
      {!today && !error ? <LoadingBlock /> : null}
      {today ? (
        <div className="flex flex-col gap-6 md:gap-8">
          <NeedsYou date={today} />
          <div className="flex flex-wrap gap-5">
            <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-5">
              <ChangesToday date={today} />
            </div>
            <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-5">
              <Updating />
              <NightlyCard today={today} />
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
