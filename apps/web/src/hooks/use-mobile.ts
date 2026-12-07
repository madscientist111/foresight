import { useSyncExternalStore } from 'react'

const MOBILE_BREAKPOINT = 768
const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`

// Reads the viewport through useSyncExternalStore instead of setState in an effect, so the first
// render already has the right answer and oxlint's set-state-in-effect rule holds.
const subscribe = (onChange: () => void) => {
  const mql = window.matchMedia(QUERY)
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}

const getSnapshot = () => window.matchMedia(QUERY).matches

export const useIsMobile = () => useSyncExternalStore(subscribe, getSnapshot, () => false)
