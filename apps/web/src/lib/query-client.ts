import { QueryClient } from '@tanstack/react-query'
import { isApiError, setUnauthenticatedHandler } from './api'
import { queryKeys } from './query-keys'

// A 4xx is an answer, not a hiccup: retrying it only delays the error the user has to see.
const shouldRetry = (count: number, error: unknown) =>
  !(isApiError(error) && error.status >= 400 && error.status < 500) && count < 2

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: shouldRetry,
    },
  },
})

// Any call that finds the session gone re-asks `/me`, whose 401 sends the guard to sign-in.
setUnauthenticatedHandler(() => {
  void queryClient.invalidateQueries({ queryKey: queryKeys.me })
})

const WRITE_ROOTS = [
  'employees',
  'me',
  'attention',
  'notices',
  'jobs',
  'rules',
  'policy-holders',
  'reference',
] as const

/** After a job finishes or the clock moves, everything derived from assignments is stale. */
export const invalidateAfterWrite = (client: QueryClient) =>
  Promise.all(WRITE_ROOTS.map((root) => client.invalidateQueries({ queryKey: [root] })))
