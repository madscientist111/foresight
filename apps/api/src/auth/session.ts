import type { ResolveSession, Role } from '../api/context.js'
import type { Db } from '../db/client.js'
import { getMember } from '../db/queries/member.queries.js'
import type { Auth } from './auth.js'
import { MEMBER_ROLES } from './roles.js'

const isRole = (value: string): value is Role => MEMBER_ROLES.some((role) => role === value)

/**
 * The one reader of the better-auth session. The company comes only from the session, never from
 * a header or query parameter; the role is read live from the member row on every request, so a
 * demotion or removal takes effect on the next call without any cache to invalidate.
 */
export const createResolveSession =
  (deps: { auth: Auth; db: Db }): ResolveSession =>
  async (c) => {
    const result = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    if (!result) return null

    const user = { id: result.user.id, email: result.user.email }
    const companyId = result.session.activeOrganizationId
    if (!companyId) return { user, companyId: null, role: null }

    const membership = await getMember(deps.db, companyId, user.id)
    if (!membership || !isRole(membership.role)) return { user, companyId: null, role: null }

    return { user, companyId, role: membership.role }
  }
