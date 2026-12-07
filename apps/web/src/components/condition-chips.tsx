import type { ConditionValue, RuleField } from '@foresight/contracts'
import type { Lookups } from '@/lib/lookups'
import { fieldLabel, isIdField, operatorLabel, valueLabel } from '@/lib/vocabulary'
import { Chip } from './chip'

type ConditionChipsProps = {
  field: string
  operator: string
  values: ConditionValue[]
  lookups?: Lookups
  // The rule catalogue: when given, its `valueType` says whether the values are record ids.
  fields?: RuleField[]
}

/** One condition as square chips: the field, the operator, then each value. */
export const ConditionChips = ({
  field,
  operator,
  values,
  lookups,
  fields,
}: ConditionChipsProps) => {
  const catalogued = fields?.find((item) => item.field === field)
  const idValued = catalogued ? catalogued.valueType === 'id' : isIdField(field)
  const hideValues = idValued && !lookups
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5">
      <Chip tone="neutral" shape="square">
        {fieldLabel(field)}
      </Chip>
      <span className="text-[13px] text-muted-foreground">
        {hideValues ? 'matches' : operatorLabel(operator)}
      </span>
      {hideValues
        ? null
        : values.map((value) => (
            <Chip key={String(value)} tone="info" shape="square">
              {valueLabel(field, value, lookups)}
            </Chip>
          ))}
    </span>
  )
}
