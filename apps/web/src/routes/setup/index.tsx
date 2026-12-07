import { useSearchParams } from 'react-router'
import { ErrorNote } from '@/components/error-note'
import { LoadingBlock } from '@/components/loading-block'
import { PageHeader } from '@/components/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useLookups } from '@/lib/lookups'
import { useToday } from '@/lib/session'
import { DefaultsTab } from './defaults'
import { DepartmentsTab } from './departments'
import { GroupsTab } from './groups'
import { LocationsTab } from './locations'
import { PoliciesTab } from './policies'

// Setup: the reference data HR keeps before rules can point at it. The open tab and its list
// state (search, "Show archived") live in the URL, so a view can be shared.

const TABS = [
  { value: 'departments', label: 'Departments' },
  { value: 'locations', label: 'Locations' },
  { value: 'groups', label: 'Groups' },
  { value: 'policies', label: 'Policies' },
  { value: 'defaults', label: 'Company defaults' },
] as const

type TabValue = (typeof TABS)[number]['value']

const readTab = (value: string | null): TabValue =>
  TABS.find((tab) => tab.value === value)?.value ?? 'departments'

export const SetupPage = () => {
  const [params, setParams] = useSearchParams()
  const tab = readTab(params.get('tab'))
  const today = useToday()
  const { lookups } = useLookups()

  // A new tab starts with its own list state.
  const openTab = (value: string) => setParams(new URLSearchParams({ tab: readTab(value) }))

  const body = () => {
    if (today.error) return <ErrorNote error={today.error} onRetry={() => void today.refetch()} />
    if (!today.today) return <LoadingBlock rows={5} />
    switch (tab) {
      case 'departments':
        return <DepartmentsTab />
      case 'locations':
        return <LocationsTab />
      case 'groups':
        return <GroupsTab today={today.today} lookups={lookups} />
      case 'policies':
        return <PoliciesTab today={today.today} />
      case 'defaults':
        return <DefaultsTab today={today.today} />
    }
  }

  return (
    <>
      <PageHeader title="Setup" />
      <Tabs value={tab} onValueChange={openTab} className="gap-5">
        {/* Below sm the five tabs wrap onto two lines inside their own box. */}
        <TabsList
          aria-label="Setup sections"
          className="h-auto w-full flex-wrap justify-start gap-1 group-data-horizontal/tabs:h-auto sm:w-fit"
        >
          {TABS.map((item) => (
            <TabsTrigger key={item.value} value={item.value} className="h-10 flex-none px-3 md:h-9">
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((item) => (
          <TabsContent key={item.value} value={item.value} className="min-w-0">
            {item.value === tab ? body() : null}
          </TabsContent>
        ))}
      </Tabs>
    </>
  )
}
