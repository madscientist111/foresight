import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type { MiddlewareHandler } from 'hono'
import type { MeResponse } from '@foresight/contracts'
import { MeResponseSchema, ProblemDetailsSchema } from '@foresight/contracts'
import type { MeService } from '../../services/me.service.js'
import { anyMember } from '../access.js'
import type { AppEnv, ResolveSession } from '../context.js'
import { createRequireSession, validateRequest, type AuthedEnv } from '../pipeline.js'

export type MeRoutesDeps = { resolveSession: ResolveSession; meService: MeService }

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: ProblemDetailsSchema } },
})

// The pipeline order, spelled out for the same reason as in test.routes.ts: an annotated tuple
// (not `as const`) lets zod-openapi merge the envs, so the handler reads a narrowed c.var.
type MeMiddleware = [
  MiddlewareHandler<AppEnv>,
  MiddlewareHandler<AuthedEnv>,
  MiddlewareHandler<AppEnv>,
]

/** Every role may read its own identity; this is the one route an employee can call. */
export const createMeRoutes = (deps: MeRoutesDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()

  const meRequest = { query: z.strictObject({}) } satisfies RouteConfig['request']

  const meMiddleware: MeMiddleware = [
    validateRequest(meRequest),
    createRequireSession(deps.resolveSession),
    anyMember,
  ]

  const meRoute = createRoute({
    method: 'get',
    path: '/api/me',
    tags: ['me'],
    summary: 'The signed-in user, the active company, the role there and the linked employee',
    request: meRequest,
    middleware: meMiddleware,
    responses: {
      200: {
        description: 'The caller, the company the session is in and the employee record it owns',
        content: { 'application/json': { schema: MeResponseSchema } },
      },
      401: problem('Not signed in'),
      403: problem('Not allowed for this role / no active company'),
      422: problem('Request validation failed'),
    },
  })

  app.openapi(meRoute, async (c) => {
    const body: MeResponse = await deps.meService.getMe({
      userId: c.var.user.id,
      companyId: c.var.companyId,
      role: c.var.role,
    })
    return c.json(body, 200)
  })

  return app
}
