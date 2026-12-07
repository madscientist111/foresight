import type { Context } from 'hono'
import type { Logger } from '../lib/logger.js'

export type Role = 'owner' | 'hr_admin' | 'employee'

export type SessionUser = { id: string; email: string }

export type SessionInfo = { user: SessionUser; companyId: string | null; role: Role | null }

/**
 * Everything a handler may read from the request context. The middleware chain fills it in
 * this order: request id and logger first, then the session (user, company, role), then the
 * record a route loads for itself.
 */
export type AppVariables = {
  requestId: string
  // Request-scoped child logger; every line it writes carries the request id.
  log: Logger
  user: SessionUser | null
  companyId: string | null
  role: Role | null
}

export type AppEnv = { Variables: AppVariables }

export type AppContext = Context<AppEnv>

// Resolves the caller's session from the request; null means "no valid session".
export type ResolveSession = (c: AppContext) => Promise<SessionInfo | null>

export const noSession: ResolveSession = async () => null
