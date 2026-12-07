import { useState } from 'react'
import type { ConditionValue, RuleField } from '@foresight/contracts'
import { ChevronsUpDownIcon, XIcon } from 'lucide-react'
import { DateField } from '@/components/date-field'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { countryName } from '@/lib/format'
import type { Lookups } from '@/lib/lookups'
import { cn } from '@/lib/utils'
import { fieldLabel, operatorLabel, valueLabel } from '@/lib/vocabulary'
import { conditionError, fieldOf, isMultiOperator, type ConditionValues } from './draft'

// One condition as a row of square controls: what to check, how to compare, and the value(s).
// The value editor follows the field's `valueType` from the rule catalogue.

type Option = { value: string; label: string }

const CONTROL = 'h-10 rounded-md bg-card md:h-9'

const byLabel = (a: Option, b: Option) => a.label.localeCompare(b.label)

const lookupOptions = (field: RuleField, lookups: Lookups): Option[] => {
  const source =
    field.lookup === 'departments'
      ? lookups.departments
      : field.lookup === 'work-locations'
        ? lookups.workLocations
        : field.lookup === 'groups'
          ? lookups.groups
          : lookups.employees
  return [...source.entries()].map(([value, label]) => ({ value, label })).toSorted(byLabel)
}

type ValuePickerProps = {
  label: string
  options: Option[]
  values: ConditionValue[]
  multiple: boolean
  invalid: boolean
  onChange: (values: string[]) => void
}

/** A searchable list; ticks several values for "is any of" / "is none of". */
const ValuePicker = ({ label, options, values, multiple, invalid, onChange }: ValuePickerProps) => {
  const [open, setOpen] = useState(false)
  const picked = values.map(String)
  const names = options.filter((option) => picked.includes(option.value)).map((o) => o.label)
  const toggle = (value: string) => {
    if (!multiple) {
      onChange([value])
      setOpen(false)
      return
    }
    onChange(picked.includes(value) ? picked.filter((item) => item !== value) : [...picked, value])
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-invalid={invalid ? true : undefined}
          className={cn(CONTROL, 'w-full min-w-0 justify-between font-normal sm:w-56')}
        >
          <span className={cn('truncate', names.length === 0 && 'text-muted-foreground')}>
            {names.length > 0 ? names.join(', ') : multiple ? 'Pick values' : 'Pick a value'}
          </span>
          <ChevronsUpDownIcon className="opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search" />
          <CommandList>
            <CommandEmpty>Nothing found.</CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option.value}
                  value={`${option.label} ${option.value}`}
                  keywords={[option.label]}
                  onSelect={() => toggle(option.value)}
                  data-checked={picked.includes(option.value)}
                >
                  {option.label}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

type SimpleSelectProps = {
  label: string
  value: string
  options: Option[]
  placeholder: string
  invalid?: boolean
  onChange: (value: string) => void
  className?: string
}

const SimpleSelect = ({
  label,
  value,
  options,
  placeholder,
  invalid,
  onChange,
  className,
}: SimpleSelectProps) => (
  <Select value={value} onValueChange={onChange}>
    <SelectTrigger
      aria-label={label}
      aria-invalid={invalid ? true : undefined}
      className={cn(CONTROL, 'w-full min-w-0', className)}
    >
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
    <SelectContent position="popper">
      {options.map((option) => (
        <SelectItem key={option.value} value={option.value}>
          {option.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
)

const splitList = (text: string) =>
  text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

type ValueEditorProps = {
  field: RuleField
  condition: ConditionValues
  lookups: Lookups
  countries: string[]
  invalid: boolean
  onChange: (values: ConditionValue[]) => void
}

/** The value control for the field's type. */
const ValueEditor = ({
  field,
  condition,
  lookups,
  countries,
  invalid,
  onChange,
}: ValueEditorProps) => {
  const multiple = isMultiOperator(condition.operator)
  const label = 'Value'
  const first = condition.values[0]

  if (field.valueType === 'enum' || (field.valueType === 'string' && field.field === 'country')) {
    const options =
      field.valueType === 'enum'
        ? (field.values ?? []).map((value) => ({ value, label: valueLabel(field.field, value) }))
        : [...new Set([...countries, ...condition.values.map(String)])]
            .map((code) => ({ value: code, label: countryName(code) }))
            .toSorted(byLabel)
    if (multiple) {
      return (
        <ValuePicker
          label={label}
          options={options}
          values={condition.values}
          multiple
          invalid={invalid}
          onChange={onChange}
        />
      )
    }
    return (
      <SimpleSelect
        label={label}
        value={first === undefined ? '' : String(first)}
        options={options}
        placeholder="Pick a value"
        invalid={invalid}
        onChange={(value) => onChange([value])}
        className="sm:w-52"
      />
    )
  }

  if (field.valueType === 'id') {
    return (
      <ValuePicker
        label={label}
        options={lookupOptions(field, lookups)}
        values={condition.values}
        multiple={multiple}
        invalid={invalid}
        onChange={onChange}
      />
    )
  }

  if (field.valueType === 'boolean') {
    return (
      <SimpleSelect
        label={label}
        value={first === undefined ? '' : String(first)}
        options={[
          { value: 'true', label: 'Yes' },
          { value: 'false', label: 'No' },
        ]}
        placeholder="Yes or no"
        invalid={invalid}
        onChange={(value) => onChange([value === 'true'])}
        className="sm:w-32"
      />
    )
  }

  if (field.valueType === 'date') {
    return (
      <div className="w-full min-w-0 sm:w-60">
        <DateField
          label="Date"
          value={typeof first === 'string' ? first : ''}
          onChange={(iso) => onChange(iso ? [iso] : [])}
          error={invalid ? 'Pick a date.' : undefined}
        />
      </div>
    )
  }

  if (field.valueType === 'number' && !multiple) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          aria-label={label}
          aria-invalid={invalid ? true : undefined}
          className={cn(CONTROL, 'w-28')}
          value={first === undefined ? '' : String(first)}
          onChange={(event) => {
            const text = event.target.value
            const number = Number(text)
            onChange(text === '' || !Number.isFinite(number) ? [] : [number])
          }}
        />
        {field.field === 'tenure_months' ? (
          <span className="text-[13px] text-muted-foreground">months</span>
        ) : null}
      </div>
    )
  }

  // Free text (state) and lists of numbers: comma separated.
  const isNumber = field.valueType === 'number'
  return (
    <Input
      aria-label={label}
      aria-invalid={invalid ? true : undefined}
      placeholder={multiple ? 'Comma separated, e.g. CA, NY' : 'e.g. CA'}
      className={cn(CONTROL, 'w-full min-w-0 sm:w-52')}
      defaultValue={condition.values.map(String).join(', ')}
      onChange={(event) => {
        const parts = multiple ? splitList(event.target.value) : [event.target.value.trim()]
        const kept = parts.filter(Boolean)
        onChange(
          isNumber
            ? kept.map(Number).filter((value) => Number.isFinite(value))
            : kept.map((part) => (field.field === 'state' ? part.toUpperCase() : part)),
        )
      }}
    />
  )
}

type ConditionRowProps = {
  index: number
  condition: ConditionValues
  fields: RuleField[]
  lookups: Lookups
  countries: string[]
  serverError?: string
  onChange: (condition: ConditionValues) => void
  onRemove: () => void
}

export const ConditionRow = ({
  index,
  condition,
  fields,
  lookups,
  countries,
  serverError,
  onChange,
  onRemove,
}: ConditionRowProps) => {
  const field = fieldOf(fields, condition.field)
  // A row that has not picked a field yet is just new: it says what it needs without alarm.
  const error = condition.field ? conditionError(condition) : null
  const fieldOptions = fields.map((item) => ({ value: item.field, label: fieldLabel(item.field) }))
  const operatorOptions = (field?.operators ?? []).map((operator) => ({
    value: operator,
    label: operatorLabel(operator),
  }))

  const pickField = (key: string) => {
    const next = fieldOf(fields, key)
    onChange({ ...condition, field: key, operator: next?.operators[0] ?? '', values: [] })
  }
  const pickOperator = (operator: string) => {
    // Going from a list to a single value keeps only the first value.
    const values = isMultiOperator(operator) ? condition.values : condition.values.slice(0, 1)
    onChange({ ...condition, operator, values })
  }

  return (
    <li
      role="group"
      aria-label={`Condition ${index + 1}`}
      className="flex min-w-0 flex-col gap-1.5 border-t pt-3 first:border-t-0 first:pt-0"
    >
      <div className="flex min-w-0 items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
          <SimpleSelect
            label="Field"
            value={condition.field}
            options={fieldOptions}
            placeholder="Pick what to check"
            onChange={pickField}
            className="sm:w-48"
          />
          {field ? (
            <SimpleSelect
              label="Operator"
              value={condition.operator}
              options={operatorOptions}
              placeholder="How"
              onChange={pickOperator}
              className="sm:w-36"
            />
          ) : null}
          {field && condition.operator ? (
            <ValueEditor
              // A new field or operator starts the value editor afresh (free-text inputs keep
              // their own text).
              key={`${condition.field}-${isMultiOperator(condition.operator)}`}
              field={field}
              condition={condition}
              lookups={lookups}
              countries={countries}
              invalid={error !== null}
              onChange={(values) => onChange({ ...condition, values })}
            />
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Remove condition ${index + 1}`}
          className="size-10 shrink-0 md:size-9"
          onClick={onRemove}
        >
          <XIcon />
        </Button>
      </div>
      {error || serverError ? (
        <p className="text-[13px] text-danger-foreground" role="alert">
          {error ?? serverError}
        </p>
      ) : null}
    </li>
  )
}
