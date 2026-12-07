import type { ReactNode } from 'react'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  BuildingIcon,
  CalendarCheckIcon,
  ChevronsUpDownIcon,
  CheckIcon,
  ListChecksIcon,
  LogOutIcon,
  SettingsIcon,
  UserRoundIcon,
  UsersIcon,
} from 'lucide-react'
import { NavLink, useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar'
import type { MeResponse } from '@foresight/contracts'
import { signOut, switchCompany } from '@/lib/auth'
import { errorCopyFor } from '@/lib/error-copy'
import { isHrRole, useCompanies } from '@/lib/session'
import { roleLabel } from '@/lib/vocabulary'

type NavItem = { to: string; label: string; icon: ReactNode }

const HR_NAV: NavItem[] = [
  { to: '/today', label: 'Today', icon: <CalendarCheckIcon /> },
  { to: '/people', label: 'People', icon: <UsersIcon /> },
  { to: '/rules', label: 'Rules', icon: <ListChecksIcon /> },
  { to: '/setup', label: 'Setup', icon: <SettingsIcon /> },
]

const MY_POLICIES: NavItem = { to: '/me', label: 'My policies', icon: <UserRoundIcon /> }

const navFor = (me: MeResponse): NavItem[] => {
  if (!isHrRole(me.role)) return [MY_POLICIES]
  return me.employeeId ? [...HR_NAV, MY_POLICIES] : HR_NAV
}

const CompanySwitcher = ({ me }: { me: MeResponse }) => {
  const companies = useCompanies()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [switching, setSwitching] = useState(false)
  const options = companies.data ?? []

  const choose = async (id: string) => {
    if (id === me.company.id) return
    setSwitching(true)
    try {
      await switchCompany(id)
      queryClient.clear()
      await navigate('/')
    } catch (error) {
      toast.error(errorCopyFor(error).message)
    } finally {
      setSwitching(false)
    }
  }

  const name = (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <BuildingIcon className="size-4" aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-col text-left leading-tight">
        <span className="truncate font-semibold" data-testid="company-name">
          {me.company.name}
        </span>
        <span className="truncate text-xs text-muted-foreground">Foresight</span>
      </span>
    </span>
  )

  if (options.length <= 1) return <div className="flex h-12 items-center px-2">{name}</div>

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton
          size="lg"
          aria-label={`Company: ${me.company.name}. Switch company`}
          disabled={switching}
        >
          {name}
          <ChevronsUpDownIcon className="ml-auto" aria-hidden="true" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          Switch company
        </DropdownMenuLabel>
        {options.map((company) => (
          <DropdownMenuItem
            key={company.id}
            className="h-10"
            onSelect={() => void choose(company.id)}
          >
            {company.name}
            {company.id === me.company.id ? (
              <CheckIcon className="ml-auto" aria-hidden="true" />
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const NavList = ({ items }: { items: NavItem[] }) => {
  const { setOpenMobile } = useSidebar()
  const location = useLocation()
  return (
    <SidebarMenu>
      {items.map((item) => {
        const active = location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)
        return (
          <SidebarMenuItem key={item.to}>
            <SidebarMenuButton asChild isActive={active} className="h-10 md:h-9">
              <NavLink to={item.to} onClick={() => setOpenMobile(false)}>
                {item.icon}
                <span>{item.label}</span>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        )
      })}
    </SidebarMenu>
  )
}

const UserMenu = ({ me }: { me: MeResponse }) => {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)

  const leave = async () => {
    setBusy(true)
    try {
      await signOut()
      queryClient.clear()
      await navigate('/sign-in')
    } catch (error) {
      toast.error(errorCopyFor(error).message)
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t px-2 pt-3">
      <div className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-medium">{me.user.name}</span>
        <span className="truncate text-xs text-muted-foreground">{roleLabel(me.role)}</span>
      </div>
      <Button
        type="button"
        variant="outline"
        className="h-10 justify-start md:h-9"
        onClick={() => void leave()}
        disabled={busy}
      >
        <LogOutIcon aria-hidden="true" />
        Sign out
      </Button>
    </div>
  )
}

const MobileTopBar = ({ me }: { me: MeResponse }) => (
  <div className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-card px-3 md:hidden">
    <SidebarTrigger aria-label="Open menu" className="size-10" />
    <span className="truncate font-semibold">{me.company.name}</span>
  </div>
)

/** The signed-in frame: sidebar (a sheet below md), mobile top bar, and the page. */
export const AppShell = ({ me, children }: { me: MeResponse; children: ReactNode }) => (
  <SidebarProvider>
    <Sidebar collapsible="offcanvas">
      <SidebarHeader className="p-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <CompanySwitcher me={me} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <nav aria-label="Main">
              <NavList items={navFor(me)} />
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="p-3">
        <UserMenu me={me} />
      </SidebarFooter>
    </Sidebar>
    <SidebarInset className="min-w-0">
      <MobileTopBar me={me} />
      <div className="mx-auto w-full max-w-[1376px] min-w-0 px-4 py-5 md:px-8 md:py-8">
        {children}
      </div>
    </SidebarInset>
  </SidebarProvider>
)
