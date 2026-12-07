import { useState, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ArchiveIcon, ChevronsUpDownIcon, SearchIcon } from 'lucide-react'
import { Chip } from '@/components/chip'
import { ErrorNote } from '@/components/error-note'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { ListParams } from './list-state'

// Pieces every Setup tab shares: the search and "Show archived" toolbar, the one-line
// "Add" card, the archive confirm, and a list that is a table on desktop and cards on a phone.

type ListToolbarProps = {
  label: string
  placeholder: string
  list: ListParams
  id: string
}

export const ListToolbar = ({ label, placeholder, list, id }: ListToolbarProps) => (
  <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
    <div className="relative min-w-0 sm:w-72">
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={list.search}
        onChange={(event) => list.setSearch(event.target.value)}
        className="h-10 bg-card pl-9 md:h-9"
      />
    </div>
    <div className="flex h-10 items-center gap-2 md:h-9">
      <Switch
        id={`${id}-archived`}
        checked={list.showArchived}
        onCheckedChange={list.setShowArchived}
      />
      <Label htmlFor={`${id}-archived`} className="text-sm font-normal">
        Show archived
      </Label>
    </div>
  </div>
)

/** A card holding a one-line create form (fields grow, the button sits at the end). */
export const AddCard = ({
  title,
  label,
  onSubmit,
  children,
  error,
}: {
  title: string
  label: string
  onSubmit: () => void
  children: ReactNode
  error?: unknown
}) => (
  <form
    noValidate
    aria-label={label}
    className="flex min-w-0 flex-col gap-3.5 rounded-xl border bg-card p-4 md:p-5"
    onSubmit={(event) => {
      event.preventDefault()
      onSubmit()
    }}
  >
    <h2 className="text-base font-semibold">{title}</h2>
    <div className="flex min-w-0 flex-col gap-3 md:flex-row md:flex-wrap md:items-start">
      {children}
    </div>
    {error ? <ErrorNote error={error} variant="inline" /> : null}
  </form>
)

type TextFieldProps = {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
  placeholder?: string
  className?: string
}

export const TextField = ({
  id,
  label,
  value,
  onChange,
  error,
  placeholder,
  className,
}: TextFieldProps) => (
  <Field data-invalid={error ? true : undefined} className={className ?? 'min-w-0 md:w-72'}>
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    <Input
      id={id}
      autoComplete="off"
      className="h-10 md:h-9"
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      aria-invalid={error ? true : undefined}
    />
    {error ? <FieldError>{error}</FieldError> : null}
  </Field>
)

/** The submit button of an AddCard, lined up with the inputs (below their labels). */
export const AddButton = ({ disabled, pending }: { disabled: boolean; pending: boolean }) => (
  <Button type="submit" className="h-10 w-fit md:mt-[26px] md:h-9" disabled={disabled || pending}>
    {pending ? 'Adding…' : 'Add'}
  </Button>
)

export const ArchivedChip = ({ archivedAt }: { archivedAt: string | null }) =>
  archivedAt ? <Chip size="sm">Archived</Chip> : null

/** "Archive" with a confirm dialog; the dialog shows the server's error (e.g. policy in use). */
export const ArchiveButton = ({
  name,
  what,
  archive,
  onArchived,
}: {
  name: string
  what: string
  archive: () => Promise<unknown>
  onArchived: () => void
}) => {
  const [open, setOpen] = useState(false)
  const mutation = useMutation({
    mutationFn: archive,
    onSuccess: () => {
      setOpen(false)
      onArchived()
    },
  })
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) mutation.reset()
      }}
    >
      <Button
        type="button"
        variant="outline"
        className="h-10 md:h-9"
        aria-label={`Archive ${name}`}
        onClick={() => setOpen(true)}
      >
        <ArchiveIcon aria-hidden="true" />
        Archive
      </Button>
      <DialogContent className="w-[calc(100vw-32px)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{`Archive ${name}?`}</DialogTitle>
          <DialogDescription>
            {`Past records keep this ${what}, but nobody can pick it for anything new.`}
          </DialogDescription>
        </DialogHeader>
        {mutation.error ? <ErrorNote error={mutation.error} variant="inline" /> : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" className="h-10 md:h-9">
              Cancel
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            className="h-10 md:h-9"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? 'Archiving…' : 'Archive'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export type Column<T> = { header: string; cell: (row: T) => ReactNode }

type RecordListProps<T extends { id: string; name: string; archivedAt: string | null }> = {
  label: string
  rows: T[]
  columns: Column<T>[]
  renderActions: (row: T) => ReactNode
}

/** A table in a card on desktop; below md every row is a stacked card (name first). */
export const RecordList = <T extends { id: string; name: string; archivedAt: string | null }>({
  label,
  rows,
  columns,
  renderActions,
}: RecordListProps<T>) => (
  <>
    <div className="hidden overflow-hidden rounded-xl border bg-card md:block">
      <Table aria-label={label}>
        <TableHeader className="bg-muted">
          <TableRow>
            <TableHead className="pl-5">Name</TableHead>
            {columns.map((column) => (
              <TableHead key={column.header}>{column.header}</TableHead>
            ))}
            <TableHead className="pr-5 text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id} data-testid="setup-row">
              <TableCell className="py-3 pl-5">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-medium">{row.name}</span>
                  <ArchivedChip archivedAt={row.archivedAt} />
                </span>
              </TableCell>
              {columns.map((column) => (
                <TableCell key={column.header}>{column.cell(row)}</TableCell>
              ))}
              <TableCell className="pr-5">
                <div className="flex justify-end gap-2">{renderActions(row)}</div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
    <ul aria-label={label} className="flex flex-col gap-3 md:hidden">
      {rows.map((row) => (
        <li
          key={row.id}
          data-testid="setup-card"
          className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4"
        >
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-medium break-words">{row.name}</span>
            <ArchivedChip archivedAt={row.archivedAt} />
          </span>
          {columns.map((column) => (
            <div key={column.header} className="flex min-w-0 items-baseline gap-2 text-sm">
              <span className="shrink-0 text-[13px] text-muted-foreground">{column.header}</span>
              <span className="min-w-0 break-words">{column.cell(row)}</span>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">{renderActions(row)}</div>
        </li>
      ))}
    </ul>
  </>
)

type PersonPickerProps = {
  id: string
  value: string
  onChange: (employeeId: string) => void
  employees: Map<string, string>
}

/** A searchable list of people (lookups.employees). */
export const PersonPicker = ({ id, value, onChange, employees }: PersonPickerProps) => {
  const [open, setOpen] = useState(false)
  const people = [...employees.entries()]
    .map(([personId, name]) => ({ id: personId, name }))
    .toSorted((a, b) => a.name.localeCompare(b.name))
  const selected = value ? employees.get(value) : undefined
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-10 w-full justify-between bg-transparent font-normal md:h-9"
        >
          <span className={selected ? 'truncate' : 'truncate text-muted-foreground'}>
            {selected ?? 'Pick a person'}
          </span>
          <ChevronsUpDownIcon className="opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search people" />
          <CommandList>
            <CommandEmpty>No one found.</CommandEmpty>
            <CommandGroup>
              {people.map((person) => (
                <CommandItem
                  key={person.id}
                  value={`${person.name} ${person.id}`}
                  keywords={[person.name]}
                  onSelect={() => {
                    onChange(person.id)
                    setOpen(false)
                  }}
                  data-checked={person.id === value}
                >
                  {person.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
