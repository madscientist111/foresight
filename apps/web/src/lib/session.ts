import { HealthResponseSchema, MeResponseSchema, type MeResponse } from '@foresight/contracts'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { listCompanies } from './auth'
import { queryKeys } from './query-keys'

export const useMe = () =>
  useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => api.get('/me', MeResponseSchema, undefined, { signal }),
    retry: false,
  })

/** "Today" as the server sees it (the demo clock), never the browser's date. */
export const useToday = () => {
  const query = useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => api.get('/health', HealthResponseSchema, undefined, { signal }),
  })
  return { ...query, today: query.data?.today }
}

export const isHrRole = (role: MeResponse['role'] | undefined) =>
  role === 'owner' || role === 'hr_admin'

export const useCompanies = () =>
  useQuery({ queryKey: queryKeys.companies, queryFn: listCompanies })
