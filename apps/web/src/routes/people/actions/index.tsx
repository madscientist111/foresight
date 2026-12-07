import { useState } from 'react'
import type { CategoryView, EmployeeDetail } from '@foresight/contracts'
import { EllipsisIcon, PencilIcon, PinIcon, PinOffIcon, UserMinusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ChangeDetailsDialog } from './change-details'
import { EndHrSettingDialog, SetByHrDialog } from './hr-setting'
import { OffboardDialog } from './offboard'

// The write actions of the employee page: the header's "Change details" and "Offboard", and one
// "Set by HR" / "End HR setting" per category row. Each is form -> preview -> confirm -> job.

type Open = 'change' | 'offboard' | null

/** Header buttons; below `md` they fold into a "More" menu. */
export const EmployeeActions = ({ employee, date }: { employee: EmployeeDetail; date: string }) => {
  const [open, setOpen] = useState<Open>(null)
  // A person not employed on this day has nothing to offboard; a fix may still be needed.
  const canOffboard = employee.status === 'employed'
  const toggle = (which: Exclude<Open, null>) => (next: boolean) => setOpen(next ? which : null)

  return (
    <div className="flex items-start gap-2 md:pt-[22px]">
      <div className="hidden flex-wrap gap-2 md:flex">
        <Button variant="outline" className="h-9" onClick={() => setOpen('change')}>
          <PencilIcon aria-hidden="true" />
          Change details
        </Button>
        {canOffboard ? (
          <Button variant="outline" className="h-9" onClick={() => setOpen('offboard')}>
            <UserMinusIcon aria-hidden="true" />
            Offboard
          </Button>
        ) : null}
      </div>
      <div className="md:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="h-10">
              <EllipsisIcon aria-hidden="true" />
              More
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => setOpen('change')}>
              <PencilIcon aria-hidden="true" />
              Change details
            </DropdownMenuItem>
            {canOffboard ? (
              <DropdownMenuItem onSelect={() => setOpen('offboard')}>
                <UserMinusIcon aria-hidden="true" />
                Offboard
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {/* Mounted only while open: closing unmounts at once, so a finished job never leaves a
          closing dialog behind while the page refreshes under it. */}
      {open === 'change' ? (
        <ChangeDetailsDialog employee={employee} date={date} open onOpenChange={toggle('change')} />
      ) : null}
      {canOffboard && open === 'offboard' ? (
        <OffboardDialog employee={employee} open onOpenChange={toggle('offboard')} />
      ) : null}
    </div>
  )
}

/** "Set by HR" on a category row, or "End HR setting" when HR already decided it. */
export const PinAction = ({
  employeeId,
  view,
  date,
}: {
  employeeId: string
  view: CategoryView
  date: string
}) => {
  const [open, setOpen] = useState<'set' | 'end' | null>(null)
  const hasSetting =
    view.policies.some((policy) => policy.source === 'override') || view.reason.blocked.length > 0
  // In an "any number" category HR can still give or remove another policy.
  const canSet = !hasSetting || view.cardinality === 'many'

  return (
    <>
      {canSet ? (
        <Button
          variant="outline"
          className="h-10 rounded-lg md:h-9"
          aria-label={`Set by HR: ${view.name}`}
          onClick={() => setOpen('set')}
        >
          <PinIcon aria-hidden="true" />
          Set by HR
        </Button>
      ) : null}
      {hasSetting ? (
        <Button
          variant="outline"
          className="h-10 rounded-lg md:h-9"
          aria-label={`End HR setting: ${view.name}`}
          onClick={() => setOpen('end')}
        >
          <PinOffIcon aria-hidden="true" />
          End HR setting
        </Button>
      ) : null}
      {open === 'set' ? (
        <SetByHrDialog
          employeeId={employeeId}
          view={view}
          date={date}
          open
          onOpenChange={(next) => setOpen(next ? 'set' : null)}
        />
      ) : null}
      {open === 'end' ? (
        <EndHrSettingDialog
          employeeId={employeeId}
          view={view}
          date={date}
          open
          onOpenChange={(next) => setOpen(next ? 'end' : null)}
        />
      ) : null}
    </>
  )
}
