import { useId } from 'react'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { formatDateLong } from '@/lib/format'

type DateFieldProps = {
  label: string
  value: string
  onChange: (iso: string) => void
  min?: string
  max?: string
  required?: boolean
  description?: string
  error?: string
  id?: string
}

/** A calendar day in and out as `YYYY-MM-DD`, with the plain date ("Sun 6 Dec 2026") under it. */
export const DateField = ({
  label,
  value,
  onChange,
  min,
  max,
  required,
  description,
  error,
  id,
}: DateFieldProps) => {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const descriptionId = `${inputId}-description`
  const hint = value ? formatDateLong(value) : description
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <Input
        id={inputId}
        type="date"
        value={value}
        min={min}
        max={max}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint ? descriptionId : undefined}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full max-w-60 md:h-9"
      />
      {hint ? <FieldDescription id={descriptionId}>{hint}</FieldDescription> : null}
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
  )
}
