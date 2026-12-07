import { Navigate, Outlet } from 'react-router'
import { isHrRole, useMe } from '@/lib/session'

/** HR-only routes: an employee is sent to their own policies. */
export const RequireHr = () => {
  const me = useMe()
  if (!isHrRole(me.data?.role)) return <Navigate to="/me" replace />
  return <Outlet />
}
