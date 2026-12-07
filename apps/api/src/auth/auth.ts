import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { organization } from 'better-auth/plugins'
import type { Db } from '../db/client.js'
import { getOldestMembershipForUser } from '../db/queries/member.queries.js'
import { DEFAULT_TIMEZONE } from '../lib/clock.js'
import { uuidv7 } from '../lib/uuid.js'
import { ac, memberRoles } from './roles.js'

export type AuthDeps = {
  db: Db
  secret: string
  baseURL: string
  // Extra origins allowed to POST with a cookie (better-auth's CSRF check); baseURL is always one.
  trustedOrigins?: string[]
}

// better-auth's organization, member and invitation tables carry only created_at; AGENTS.md wants
// updated_at on every table, so each gets it as an additional field the library keeps current.
const updatedAtField = {
  type: 'date',
  required: true,
  input: false,
  defaultValue: () => new Date(),
  onUpdate: () => new Date(),
} as const

/**
 * better-auth on the app's own Drizzle handle: email and password only, organization = company.
 * Organizations and members are created by the seed and fixtures, never by public endpoints.
 */
export const createAuth = (deps: AuthDeps) =>
  betterAuth({
    secret: deps.secret,
    baseURL: deps.baseURL,
    basePath: '/api/auth',
    trustedOrigins: deps.trustedOrigins,
    database: drizzleAdapter(deps.db, { provider: 'pg' }),
    emailAndPassword: { enabled: true, disableSignUp: true },
    telemetry: { enabled: false },
    advanced: { database: { generateId: () => uuidv7() } },
    databaseHooks: {
      session: {
        create: {
          // Sign-in alone selects a single-company user's company: the session starts with no
          // organization, so it takes the oldest membership. No membership means no company,
          // and the session is created as-is.
          before: async (session) => {
            if (session.activeOrganizationId) return

            const membership = await getOldestMembershipForUser(deps.db, session.userId)
            if (!membership) return

            return { data: { ...session, activeOrganizationId: membership.organizationId } }
          },
        },
      },
    },
    plugins: [
      organization({
        ac,
        roles: memberRoles,
        allowUserToCreateOrganization: false,
        schema: {
          organization: {
            additionalFields: {
              timezone: {
                type: 'string',
                required: true,
                input: true,
                defaultValue: DEFAULT_TIMEZONE,
              },
              updatedAt: updatedAtField,
            },
          },
          member: { additionalFields: { updatedAt: updatedAtField } },
          invitation: { additionalFields: { updatedAt: updatedAtField } },
        },
      }),
    ],
  })

export type Auth = ReturnType<typeof createAuth>
