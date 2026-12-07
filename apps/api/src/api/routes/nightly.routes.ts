import { OpenAPIHono, createRoute } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import { NightlyRunResultSchema, RunNightlySchema } from '@foresight/contracts'
import type { DbKind } from '../../db/client.js'
import type { Nightly } from '../../nightly/index.js'
import { hrOnly } from '../access.js'
import type { AppEnv, ResolveSession } from '../context.js'
import {
  createPipeline,
  jsonBody,
  jsonResponse,
  problemResponses,
  validBody,
  type CheckArgs,
} from '../route-kit.js'

export type NightlyRouteDeps = { resolveSession: ResolveSession; nightly: Nightly; dbKind: DbKind }

/**
 * The nightly run: the HR demo control that moves "today" forward in the pinned demo clock, and
 * the catch-up the scheduler calls on the real clock. It queues recompute work; it writes no
 * assignment itself.
 */
export const createNightlyRoutes = (deps: NightlyRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const pipeline = createPipeline(deps.resolveSession)

  const runNightlyRequest = { body: jsonBody(RunNightlySchema) } satisfies RouteConfig['request']

  // On the real clock a date after the company's own today is impossible; the pinned demo clock
  // never refuses, since a future date is exactly what the demo wants to ask for.
  const notFuture = async ({ c, companyId }: CheckArgs<never>): Promise<void> => {
    const body = await validBody(c, RunNightlySchema)
    await deps.nightly.assertNotFuture(companyId, body.date)
  }

  const runNightlyRoute = createRoute({
    method: 'post',
    path: '/api/admin/nightly',
    tags: ['admin'],
    summary: 'Run the nightly date-driven recompute up to a date',
    request: runNightlyRequest,
    middleware: pipeline({ request: runNightlyRequest, role: hrOnly, eligibility: [notFuture] }),
    responses: {
      200: jsonResponse(
        'The run dates covered, the jobs queued and the business date after the run',
        NightlyRunResultSchema,
      ),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(runNightlyRoute, async (c) => {
    const body = c.req.valid('json')
    // PGlite has one connection, so the demo waits for the queue it just filled; Postgres has
    // workers and the caller passes `wait: true` when it wants the same guarantee.
    const result = await deps.nightly.runAndWait(c.var.companyId, body.date, {
      wait: body.wait ?? deps.dbKind === 'pglite',
    })
    return c.json(result, 200)
  })

  return app
}
