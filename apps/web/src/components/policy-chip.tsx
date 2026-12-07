import type { AssignmentSource } from '@foresight/contracts'
import { PinIcon } from 'lucide-react'
import { Chip } from './chip'

type PolicyChipProps = { name: string; source?: AssignmentSource; size?: 'sm' | 'md' }

/** A policy name: from a rule (blue), set by HR (purple, pin icon) or the company default (grey). */
export const PolicyChip = ({ name, source = 'rule', size = 'md' }: PolicyChipProps) => {
  if (source === 'override') {
    return (
      <Chip tone="pin" size={size} icon={<PinIcon />} title={`${name} (set by HR)`}>
        {name}
      </Chip>
    )
  }
  if (source === 'default') {
    return (
      <Chip tone="neutral" size={size}>
        {`${name} (default)`}
      </Chip>
    )
  }
  return (
    <Chip tone="info" size={size}>
      {name}
    </Chip>
  )
}
