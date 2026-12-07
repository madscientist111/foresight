import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type { MeResponse } from '@foresight/contracts'
import { MeResponseSchema } from '@foresight/contracts'
import type { MeService } from '../../services/me.service.js'
import { anyMember } from '../access.js'
import type { AppEnv, ResolveSession } from '../context.js'
import { createPipeline, jsonResponse, problemResponses } from '../route-kit.js'

export type MeRoutesDeps = { resolveSession: ResolveSession; meService: MeService }

/** Every role may read its own identity; this is the one route an employee can call. */
export const createMeRoutes = (deps: MeRoutesDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const pipeline = createPipeline(deps.resolveSession)

  const meRequest = { query: z.strictObject({}) } satisfies RouteConfig['request']

  const meRoute = createRoute({
    method: 'get',
    path: '/api/me',
    tags: ['me'],
    summary: 'The signed-in user, the active company, the role there and the linked employee',
    request: meRequest,
    middleware: pipeline({ request: meRequest, role: anyMember }),
    responses: {
      200: jsonResponse(
        'The caller, the company the session is in and the employee record it owns',
        MeResponseSchema,
      ),
      ...problemResponses(401, 403, 422),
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
