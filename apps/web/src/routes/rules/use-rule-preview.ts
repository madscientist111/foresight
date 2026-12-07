import { useEffect, useMemo, useState } from 'react'
import {
  RulePreviewBodySchema,
  RulePreviewResponseSchema,
  type RulePreviewBody,
} from '@foresight/contracts'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import type { ImpactPreview } from './impact-dialog'

const DEBOUNCE_MS = 500

/** Waits until the value has not changed for `ms`, then returns it. */
const useDebounced = <T>(value: T, ms: number) => {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return debounced
}

/**
 * The live preview of a rule body (a draft or an end), 500 ms after the last edit. `isCurrent`
 * says the answer is for exactly `body`, so a confirm never sends an older preview's fingerprint.
 * `refresh` asks again after the server said the preview is out of date.
 */
export const useRulePreview = (body: RulePreviewBody | null) => {
  const queryClient = useQueryClient()
  // Compared by content: the editor rebuilds an equal body on every render.
  const text = body === null ? null : JSON.stringify(body)
  const debouncedText = useDebounced(text, DEBOUNCE_MS)
  const debounced = useMemo(
    () => (debouncedText === null ? null : RulePreviewBodySchema.parse(JSON.parse(debouncedText))),
    [debouncedText],
  )
  const query = useQuery({
    queryKey: queryKeys.rules.preview(debounced ?? {}),
    queryFn: ({ signal }) =>
      api.post('/rules/preview', debounced, RulePreviewResponseSchema, { signal }),
    enabled: debounced !== null,
    placeholderData: keepPreviousData,
    staleTime: 0,
  })
  const isCurrent =
    text !== null && debouncedText === text && query.isSuccess && !query.isPlaceholderData
  const preview: ImpactPreview = {
    data: body === null ? undefined : query.data,
    isCurrent,
    isFetching: query.isFetching,
    error: query.error,
    refetch: () => void query.refetch(),
  }
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: queryKeys.rules.preview(debounced ?? {}) })
  return { preview, refresh, previewedBody: isCurrent ? debounced : null }
}
