import { useState } from 'react'
import { ChevronsUpDownIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

type ManagerPickerProps = {
  id: string
  value: string
  onChange: (managerId: string) => void
  employees: Map<string, string>
  invalid?: boolean
}

const NO_MANAGER = 'No manager'

/** A searchable list of people; picking "No manager" clears it. */
export const ManagerPicker = ({ id, value, onChange, employees, invalid }: ManagerPickerProps) => {
  const [open, setOpen] = useState(false)
  const people = [...employees.entries()]
    .map(([personId, name]) => ({ id: personId, name }))
    .toSorted((a, b) => a.name.localeCompare(b.name))
  const selected = value ? employees.get(value) : undefined

  const pick = (managerId: string) => {
    onChange(managerId)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid ? true : undefined}
          className="h-10 w-full justify-between bg-transparent font-normal md:h-9"
        >
          <span className={selected ? 'truncate' : 'truncate text-muted-foreground'}>
            {selected ?? NO_MANAGER}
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
              <CommandItem value={NO_MANAGER} onSelect={() => pick('')} data-checked={!value}>
                {NO_MANAGER}
              </CommandItem>
              {people.map((person) => (
                <CommandItem
                  key={person.id}
                  value={`${person.name} ${person.id}`}
                  keywords={[person.name]}
                  onSelect={() => pick(person.id)}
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
