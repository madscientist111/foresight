import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { isApiError } from '@/lib/api'
import { errorCopy } from '@/lib/error-copy'

export const ALL_ROWS = 500

/** The list state of the open tab, held in the URL (`query`, `archived=1`). */
export const useListParams = () => {
  const [params, setParams] = useSearchParams()
  const urlQuery = params.get('query') ?? ''
  const showArchived = params.get('archived') === '1'

  // The box writes to the URL 300 ms after the last keystroke; back/forward move the box too.
  const [search, setSearch] = useState(urlQuery)
  const [seenQuery, setSeenQuery] = useState(urlQuery)
  if (seenQuery !== urlQuery) {
    setSeenQuery(urlQuery)
    if (search.trim() !== urlQuery.trim()) setSearch(urlQuery)
  }
  useEffect(() => {
    const typed = search.trim()
    if (typed === urlQuery.trim()) return
    const timer = window.setTimeout(
      () =>
        setParams(
          (previous) => {
            const next = new URLSearchParams(previous)
            if (typed) next.set('query', typed)
            else next.delete('query')
            return next
          },
          { replace: true },
        ),
      300,
    )
    return () => window.clearTimeout(timer)
  }, [search, urlQuery, setParams])

  const setShowArchived = (on: boolean) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (on) next.set('archived', '1')
        else next.delete('archived')
        return next
      },
      { replace: true },
    )

  const query = urlQuery.trim()
  return { query: query || undefined, search, setSearch, showArchived, setShowArchived }
}

/** The fetch query and the cache key part for a list with search and "Show archived". */
export const listState = (list: { query: string | undefined; showArchived: boolean }) => ({
  key: {
    ...(list.query ? { query: list.query } : {}),
    ...(list.showArchived ? { includeArchived: true } : {}),
    limit: ALL_ROWS,
  },
  fetch: {
    query: list.query,
    includeArchived: list.showArchived ? 'true' : undefined,
    limit: ALL_ROWS,
  },
})

export type ListParams = ReturnType<typeof useListParams>

/** `duplicate` belongs under the name field; every other error goes to the ErrorNote. */
export const splitDuplicate = (error: unknown) => {
  const duplicate = isApiError(error) && error.code === 'duplicate'
  return {
    nameError: duplicate ? errorCopy('duplicate').message : undefined,
    other: duplicate ? null : error,
  }
}
