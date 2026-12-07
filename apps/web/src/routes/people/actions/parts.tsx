import type { ReactNode } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'

// Small building blocks for the action dialogs: the dialog frame and labelled fields.

export type Option = { value: string; label: string }

type ActionDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: ReactNode
  wide?: boolean
  children: ReactNode
}

/** design.md: dialogs are at most 880px, nearly full width on a phone, content scrolls inside. */
export const ActionDialog = ({
  open,
  onOpenChange,
  title,
  description,
  wide,
  children,
}: ActionDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent
      className={cn(
        'flex max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] flex-col gap-4 overflow-y-auto p-4 md:p-5',
        wide ? 'sm:max-w-[880px]' : 'sm:max-w-lg',
      )}
    >
      <DialogHeader className="pr-8">
        <DialogTitle className="text-base font-semibold">{title}</DialogTitle>
        {description ? (
          <DialogDescription className="text-[13px]">{description}</DialogDescription>
        ) : null}
      </DialogHeader>
      {children}
    </DialogContent>
  </Dialog>
)

type FieldShellProps = {
  id: string
  label: string
  error?: string
  description?: ReactNode
  children: ReactNode
}

export const FieldShell = ({ id, label, error, description, children }: FieldShellProps) => (
  <Field data-invalid={error ? true : undefined} className="min-w-0">
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    {children}
    {description ? <FieldDescription>{description}</FieldDescription> : null}
    {error ? <FieldError>{error}</FieldError> : null}
  </Field>
)

type SelectFieldProps = {
  id: string
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
  placeholder?: string
  error?: string
  description?: ReactNode
}

export const SelectField = ({
  id,
  label,
  value,
  options,
  onChange,
  placeholder = 'Pick one',
  error,
  description,
}: SelectFieldProps) => (
  <FieldShell id={id} label={label} error={error} description={description}>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-invalid={error ? true : undefined} className="h-10 w-full md:h-9">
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
  </FieldShell>
)

/** The footer row of a dialog step: buttons on the right, wrapping on a phone. */
export const DialogButtons = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">{children}</div>
)

export type Choice<T extends string> = { value: T; title: string; description: string }

type ChoiceCardsProps<T extends string> = {
  id: string
  legend: string
  value: T
  choices: Choice<T>[]
  onChange: (value: T) => void
}

/** A radio question answered by picking one card ("What happened?"). */
export const ChoiceCards = <T extends string>({
  id,
  legend,
  value,
  choices,
  onChange,
}: ChoiceCardsProps<T>) => (
  <FieldSet className="min-w-0">
    <FieldLegend variant="label">{legend}</FieldLegend>
    <RadioGroup
      value={value}
      onValueChange={(next) => {
        const picked = choices.find((choice) => choice.value === next)
        if (picked) onChange(picked.value)
      }}
      className="grid gap-2 md:grid-cols-2"
    >
      {choices.map((choice) => (
        <FieldLabel key={choice.value} htmlFor={`${id}-${choice.value}`}>
          <Field orientation="horizontal">
            <RadioGroupItem value={choice.value} id={`${id}-${choice.value}`} />
            <FieldContent>
              <FieldTitle>{choice.title}</FieldTitle>
              <FieldDescription>{choice.description}</FieldDescription>
            </FieldContent>
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  </FieldSet>
)
