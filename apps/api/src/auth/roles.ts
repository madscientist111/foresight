import { createAccessControl } from 'better-auth/plugins/access'
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from 'better-auth/plugins/organization/access'

/**
 * Member roles. `owner` and `hr_admin` may call every HR route; `employee` only `/api/me/*`.
 * Route access is enforced by `requireRole` in the request pipeline; these better-auth roles only
 * govern the organization plugin's own endpoints (members, invitations).
 */
export const MEMBER_ROLES = ['owner', 'hr_admin', 'employee'] as const

export const ac = createAccessControl(defaultStatements)

export const memberRoles = {
  owner: ac.newRole(ownerAc.statements),
  hr_admin: ac.newRole(adminAc.statements),
  employee: ac.newRole(memberAc.statements),
}
