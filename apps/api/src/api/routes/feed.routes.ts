import { OpenAPIHono, createRoute } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type { ChangeFeedPage, NoticePage } from '@foresight/contracts'
import {
  ChangeFeedPageSchema,
  ChangeFeedQuerySchema,
  NoticePageSchema,
  NoticesQuerySchema,
} from '@foresight/contracts'
import { createReadServices, type ReadRouteDeps } from '../../read/wiring.js'
import { hrOnly } from '../access.js'
import type { AppEnv } from '../context.js'
import { companyIdOf, createPipeline, jsonResponse, problemResponses } from '../route-kit.js'

/**
 * The change feed and its employee-facing notices: what the recompute committed, in commit order,
 * and the same changes named for people rather than policy ids. Reads only.
 */
export const createFeedRoutes = (deps: ReadRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const pipeline = createPipeline(deps.resolveSession)
  const { feed } = createReadServices(deps)

  const changesRequest = { query: ChangeFeedQuerySchema } satisfies RouteConfig['request']

  const changesRoute = createRoute({
    method: 'get',
    path: '/api/assignment-changes',
    tags: ['feed'],
    summary: 'Assignment changes past the consumer watermark, oldest first',
    request: changesRequest,
    middleware: pipeline({ request: changesRequest, role: hrOnly }),
    responses: {
      200: jsonResponse(
        'One page of changes and the cursor to continue from',
        ChangeFeedPageSchema,
      ),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(changesRoute, async (c) => {
    const query = c.req.valid('query')
    const body: ChangeFeedPage = await feed.changesPage(companyIdOf(c), query)
    return c.json(body, 200)
  })

  const noticesRequest = { query: NoticesQuerySchema } satisfies RouteConfig['request']

  const noticesRoute = createRoute({
    method: 'get',
    path: '/api/notices',
    tags: ['feed'],
    summary: 'The changes on a date, named for employees',
    request: noticesRequest,
    middleware: pipeline({ request: noticesRequest, role: hrOnly }),
    responses: {
      200: jsonResponse(
        'One page of notices on the date and the cursor for the next page',
        NoticePageSchema,
      ),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(noticesRoute, async (c) => {
    const query = c.req.valid('query')
    const body: NoticePage = await feed.noticesPage(companyIdOf(c), query)
    return c.json(body, 200)
  })

  return app
}
