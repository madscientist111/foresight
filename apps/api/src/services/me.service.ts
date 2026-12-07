import type { MeResponse } from '@foresight/contracts'
import type { Role } from '../api/context.js'
import { notFound } from '../api/errors.js'
import type { Db } from '../db/client.js'
import type { getEmployeeByUserId } from '../db/queries/employees.queries.js'
import type { getOrganizationById } from '../db/queries/organization.queries.js'
import type { getUserById } from '../db/queries/user.queries.js'

export type MeServiceDeps = {
  db: Db
  userQueries: { getUserById: typeof getUserById }
  organizationQueries: { getOrganizationById: typeof getOrganizationById }
  employeeUserQueries: { getEmployeeByUserId: typeof getEmployeeByUserId }
}

/**
 * Everything the web app needs to draw the header: the signed-in user, the company the session
 * is in, the role there and the employee record this login owns in that company, if any.
 */
export const createMeService = (deps: MeServiceDeps) => ({
  getMe: async (session: {
    userId: string
    companyId: string
    role: Role
  }): Promise<MeResponse> => {
    const user = await deps.userQueries.getUserById(deps.db, session.userId)
    const company = await deps.organizationQueries.getOrganizationById(deps.db, session.companyId)
    const employee = await deps.employeeUserQueries.getEmployeeByUserId(
      deps.db,
      session.companyId,
      session.userId,
    )

    // A live session whose rows are gone means the session outlived its data, not a bad request.
    if (!user) throw notFound('not_found', 'Session user no longer exists')
    if (!company) throw notFound('not_found', 'Company no longer exists')

    return {
      user: { id: user.id, email: user.email, name: user.name },
      company: { id: company.id, name: company.name, timezone: company.timezone },
      role: session.role,
      employeeId: employee?.id ?? null,
    }
  },
})

export type MeService = ReturnType<typeof createMeService>
