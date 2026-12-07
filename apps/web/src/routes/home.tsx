import { Navigate } from 'react-router'
import { isHrRole, useMe } from '@/lib/session'

/** `/`: HR starts on Today, an employee on their own policies. */
export const HomePage = () => {
  const me = useMe()
  return <Navigate to={isHrRole(me.data?.role) ? '/today' : '/me'} replace />
}
