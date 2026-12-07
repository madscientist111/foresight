import { useState } from 'react'
import { PlusIcon, XIcon } from 'lucide-react'
import { PolicyChip } from '@/components/policy-chip'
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
import type { Lookups } from '@/lib/lookups'
import { cardinalityLabel } from '@/lib/vocabulary'

type PolicyPickerProps = {
  value: string[]
  onChange: (policyIds: string[]) => void
  lookups: Lookups
  invalid?: boolean
}

/** What the rule gives: live policies grouped by category, ticked on or off; chosen ones as chips. */
export const PolicyPicker = ({ value, onChange, lookups, invalid }: PolicyPickerProps) => {
  const [open, setOpen] = useState(false)
  const categories = [...lookups.categories.values()].toSorted((a, b) =>
    a.name.localeCompare(b.name),
  )
  const live = [...lookups.policies.values()].filter((policy) => policy.archivedAt === null)
  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((item) => item !== id) : [...value, id])

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {value.length > 0 ? (
        <ul
          className="flex min-w-0 flex-wrap items-center gap-2"
          aria-label="Policies this rule gives"
        >
          {value.map((id) => {
            const name = lookups.policies.get(id)?.name ?? 'A policy'
            return (
              <li key={id} className="inline-flex min-w-0 items-center gap-0.5">
                <PolicyChip name={name} />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${name}`}
                  className="size-9 md:size-8"
                  onClick={() => toggle(id)}
                >
                  <XIcon />
                </Button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No policy picked yet.</p>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            aria-expanded={open}
            aria-invalid={invalid ? true : undefined}
            className="h-10 w-fit md:h-9"
          >
            <PlusIcon aria-hidden="true" />
            Add a policy
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 max-w-[calc(100vw-32px)] p-0" align="start">
          <Command>
            <CommandInput placeholder="Search policies" />
            <CommandList>
              <CommandEmpty>No policy found.</CommandEmpty>
              {categories.map((category) => {
                const policies = live
                  .filter((policy) => policy.categoryId === category.id)
                  .toSorted((a, b) => a.name.localeCompare(b.name))
                if (policies.length === 0) return null
                return (
                  <CommandGroup
                    key={category.id}
                    heading={`${category.name} · ${cardinalityLabel(category.cardinality)}`}
                  >
                    {policies.map((policy) => (
                      <CommandItem
                        key={policy.id}
                        value={`${category.name} ${policy.name} ${policy.id}`}
                        keywords={[policy.name, category.name]}
                        onSelect={() => toggle(policy.id)}
                        data-checked={value.includes(policy.id)}
                      >
                        {policy.name}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )
              })}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  )
}
