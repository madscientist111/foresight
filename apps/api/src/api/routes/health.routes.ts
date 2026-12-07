import { OpenAPIHono, createRoute } from '@hono/zod-openapi'
import type { HealthResponse } from '@foresight/contracts'
import { HealthResponseSchema } from '@foresight/contracts'
import type { Db, DbKind } from '../../db/client.js'
import { pingDb } from '../../db/queries/health.queries.js'
import type { Clock } from '../../lib/clock.js'
import type { AppEnv } from '../context.js'

export type HealthDeps = { clock: Clock; dbKind: DbKind; db: Db }

const healthRoute = createRoute({
  method: 'get',
  path: '/api/health',
  tags: ['system'],
  summary: 'Liveness plus the calendar day the app treats as today',
  responses: {
    200: {
      description: 'The API is up, the database answered and the clock is readable',
      content: { 'application/json': { schema: HealthResponseSchema } },
    },
  },
})

/** Public: no session needed, since it doubles as the container health check. */
export const createHealthRoutes = (deps: HealthDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()

  app.openapi(healthRoute, async (c) => {
    await pingDb(deps.db)

    const body: HealthResponse = { status: 'ok', today: deps.clock.today(), db: deps.dbKind }
    return c.json(body, 200)
  })

  return app
}
