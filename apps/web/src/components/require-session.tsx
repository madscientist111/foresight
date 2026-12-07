import { Navigate, Outlet, useLocation } from 'react-router'
import { isApiError } from '@/lib/api'
import { useMe } from '@/lib/session'
import { AppShell } from './app-shell'
import { ErrorNote } from './error-note'
import { FullPageSpinner } from './full-page-spinner'

/** Signed-in routes: no session -> sign-in (with `next`), no company -> choose one. */
export const RequireSession = () => {
  const me = useMe()
  const location = useLocation()

  if (me.error) {
    if (isApiError(me.error) && me.error.status === 401) {
      const next = encodeURIComponent(`${location.pathname}${location.search}`)
      return <Navigate to={`/sign-in?next=${next}`} replace />
    }
    if (isApiError(me.error) && me.error.code === 'no_active_company') {
      return <Navigate to="/choose-company" replace />
    }
    return (
      <div className="mx-auto max-w-xl p-4 md:p-8">
        <ErrorNote error={me.error} onRetry={() => void me.refetch()} />
      </div>
    )
  }
  if (!me.data) return <FullPageSpinner />

  return (
    <AppShell me={me.data}>
      <Outlet />
    </AppShell>
  )
}
