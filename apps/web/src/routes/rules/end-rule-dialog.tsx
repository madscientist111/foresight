import { useMemo, useState } from 'react'
import { EndRuleResponseSchema, type RulePreviewBody } from '@foresight/contracts'
import { Chip } from '@/components/chip'
import { DateField } from '@/components/date-field'
import { api } from '@/lib/api'
import { addDays, formatDate } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { ImpactDialog } from './impact-dialog'
import { useRulePreview } from './use-rule-preview'

type EndRuleDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  ruleId: string
  ruleName: string
  today: string
  lookups: Lookups
  onFinished: () => void
}

/** "End rule": pick the last day, see who loses what, confirm. */
export const EndRuleDialog = ({
  open,
  onOpenChange,
  ruleId,
  ruleName,
  today,
  lookups,
  onFinished,
}: EndRuleDialogProps) => {
  const [lastDay, setLastDay] = useState(today)
  const body = useMemo<RulePreviewBody | null>(
    () => (open && lastDay ? { ruleId, end: { validTo: addDays(lastDay, 1) } } : null),
    [open, lastDay, ruleId],
  )
  const { preview, refresh, previewedBody } = useRulePreview(body)

  const save = (fingerprint: string) => {
    const validTo =
      previewedBody && 'end' in previewedBody ? previewedBody.end.validTo : addDays(lastDay, 1)
    return api.post(`/rules/${ruleId}/end`, { validTo, fingerprint }, EndRuleResponseSchema)
  }

  return (
    <ImpactDialog
      open={open}
      onOpenChange={onOpenChange}
      title="End this rule"
      chips={
        <>
          <Chip tone="info">{ruleName}</Chip>
          {lastDay ? <Chip shape="square">{`Last day ${formatDate(lastDay)}`}</Chip> : null}
        </>
      }
      before={
        <DateField
          label="Last day"
          value={lastDay}
          onChange={setLastDay}
          description="The last day the rule gives its policies."
          error={lastDay ? undefined : 'Pick the last day.'}
        />
      }
      preview={preview}
      save={save}
      lookups={lookups}
      onStale={refresh}
      onFinished={onFinished}
    />
  )
}
