import {
  CategoryPageSchema,
  DepartmentPageSchema,
  EmployeePageSchema,
  GroupPageSchema,
  PolicyPageSchema,
  WorkLocationPageSchema,
  type Category,
  type Policy,
} from '@foresight/contracts'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { queryKeys } from './query-keys'
import { isHrRole, useMe } from './session'

export type Person = { id: string; name: string }

/** id -> display name maps for the reference data, so HR never sees a raw id. */
export type Lookups = {
  departments: Map<string, string>
  workLocations: Map<string, string>
  groups: Map<string, string>
  employees: Map<string, string>
  categories: Map<string, Category>
  policies: Map<string, Policy>
}

const FIVE_MINUTES = 5 * 60_000
const ALL = { includeArchived: 'true', limit: 500 } as const

const nameMap = (items: { id: string; name: string }[]) =>
  new Map(items.map((item) => [item.id, item.name]))

/** HR only: loads every reference list once (archived rows too, so old records still read). */
export const useLookups = () => {
  const me = useMe()
  const enabled = isHrRole(me.data?.role)
  const options = { enabled, staleTime: FIVE_MINUTES }

  const departments = useQuery({
    ...options,
    queryKey: queryKeys.reference.departments({ includeArchived: true, limit: 500 }),
    queryFn: ({ signal }) => api.get('/departments', DepartmentPageSchema, ALL, { signal }),
  })
  const workLocations = useQuery({
    ...options,
    queryKey: queryKeys.reference.workLocations({ includeArchived: true, limit: 500 }),
    queryFn: ({ signal }) => api.get('/work-locations', WorkLocationPageSchema, ALL, { signal }),
  })
  const groups = useQuery({
    ...options,
    queryKey: queryKeys.reference.groups({ includeArchived: true, limit: 500 }),
    queryFn: ({ signal }) => api.get('/groups', GroupPageSchema, ALL, { signal }),
  })
  const categories = useQuery({
    ...options,
    queryKey: queryKeys.reference.categories({ limit: 500 }),
    queryFn: ({ signal }) => api.get('/categories', CategoryPageSchema, { limit: 500 }, { signal }),
  })
  const policies = useQuery({
    ...options,
    queryKey: queryKeys.reference.policies({ includeArchived: true, limit: 500 }),
    queryFn: ({ signal }) => api.get('/policies', PolicyPageSchema, ALL, { signal }),
  })
  const employees = useQuery({
    ...options,
    queryKey: queryKeys.employees.list({ limit: 500 }),
    queryFn: ({ signal }) => api.get('/employees', EmployeePageSchema, { limit: 500 }, { signal }),
  })

  const all = [departments, workLocations, groups, categories, policies, employees]
  const error = all.find((query) => query.error)?.error ?? null
  const isLoading = all.some((query) => query.isLoading)

  const lookups: Lookups | undefined =
    departments.data &&
    workLocations.data &&
    groups.data &&
    categories.data &&
    policies.data &&
    employees.data
      ? {
          departments: nameMap(departments.data.items),
          workLocations: nameMap(workLocations.data.items),
          groups: nameMap(groups.data.items),
          employees: new Map(employees.data.items.map((item) => [item.id, item.fullName])),
          categories: new Map(categories.data.items.map((item) => [item.id, item])),
          policies: new Map(policies.data.items.map((item) => [item.id, item])),
        }
      : undefined

  return { lookups, isLoading, error }
}
