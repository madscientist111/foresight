import { AssignmentHistorySchema, ExplainResponseSchema } from '@foresight/contracts'
import { useQuery } from '@tanstack/react-query'
import { Chip } from '@/components/chip'
import { DecisionStepper } from '@/components/decision-stepper'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PolicyChip } from '@/components/policy-chip'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { api } from '@/lib/api'
import { formatDate, formatRange } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { queryKeys } from '@/lib/query-keys'

// The "Why?" drawer: how one category's policy was picked on one date, then the category's
// stored history. Open while `why=<categoryId>` is in the URL.

type WhyDrawerProps = {
  employeeId: string
  employeeName: string
  categoryId: string | null
  categoryName: string | undefined
  date: string
  lookups?: Lookups
  onClose: () => void
}

const WhyBody = ({
  employeeId,
  categoryId,
  date,
  lookups,
}: {
  employeeId: string
  categoryId: string
  date: string
  lookups?: Lookups
}) => {
  const explain = useQuery({
    queryKey: queryKeys.employees.explain(employeeId, categoryId, date),
    queryFn: ({ signal }) =>
      api.get(
        `/employees/${employeeId}/policies/${categoryId}/explain`,
        ExplainResponseSchema,
        { date },
        { signal },
      ),
  })
  const history = useQuery({
    queryKey: queryKeys.employees.history(employeeId, categoryId),
    queryFn: ({ signal }) =>
      api.get(
        `/employees/${employeeId}/assignment-history`,
        AssignmentHistorySchema,
        { categoryId },
        { signal },
      ),
  })

  return (
    <div className="flex flex-col gap-6 px-4 pb-6 md:px-6">
      {explain.error ? (
        <ErrorNote error={explain.error} onRetry={() => void explain.refetch()} />
      ) : explain.isPending ? (
        <LoadingBlock rows={4} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2" data-testid="why-summary">
            {explain.data.category.policies.length === 0 ? (
              <Chip tone="danger">No policy</Chip>
            ) : (
              explain.data.category.policies.map((policy) => (
                <PolicyChip key={policy.policyId} name={policy.name} source={policy.source} />
              ))
            )}
            <Chip shape="square">{formatDate(explain.data.date)}</Chip>
          </div>
          <DecisionStepper
            decision={explain.data.category.reason}
            cardinality={explain.data.category.cardinality}
            policyNames={explain.data.policyNames}
            lookups={lookups}
          />
        </>
      )}

      <section className="flex flex-col gap-3" aria-label="History">
        <h3 className="text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
          History
        </h3>
        {history.error ? (
          <ErrorNote error={history.error} onRetry={() => void history.refetch()} />
        ) : history.isPending ? (
          <LoadingBlock rows={2} />
        ) : history.data.assignments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No policy has been set in this category.</p>
        ) : (
          <ol className="flex flex-col rounded-xl border bg-card px-4">
            {history.data.assignments.map((assignment) => (
              <li
                key={assignment.id}
                className="flex flex-wrap items-center justify-between gap-2 border-t py-3 first:border-t-0"
              >
                <span className="text-[13px] font-medium">
                  {formatRange(assignment.validFrom, assignment.validTo)}
                </span>
                <PolicyChip name={assignment.policyName} source={assignment.source} size="sm" />
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}

export const WhyDrawer = ({
  employeeId,
  employeeName,
  categoryId,
  categoryName,
  date,
  lookups,
  onClose,
}: WhyDrawerProps) => (
  <Sheet open={categoryId !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
    <SheetContent
      side="right"
      className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-none data-[side=right]:md:w-[720px]"
    >
      <SheetHeader className="px-4 pt-5 pb-4 pr-14 md:px-6">
        <SheetTitle className="text-lg font-semibold">
          {categoryName ? `${employeeName} · ${categoryName}` : employeeName}
        </SheetTitle>
        <SheetDescription>{`How this was decided on ${formatDate(date)}`}</SheetDescription>
      </SheetHeader>
      {categoryId ? (
        <WhyBody employeeId={employeeId} categoryId={categoryId} date={date} lookups={lookups} />
      ) : null}
    </SheetContent>
  </Sheet>
)
