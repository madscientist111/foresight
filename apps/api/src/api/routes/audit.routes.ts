import { OpenAPIHono, createRoute } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type { AttentionReport, EventPage, Job, JobPage } from '@foresight/contracts'
import {
  AttentionReportSchema,
  DateQuerySchema,
  EventListQuerySchema,
  EventPageSchema,
  IdParamsSchema,
  JobListQuerySchema,
  JobPageSchema,
  JobSchema,
} from '@foresight/contracts'
import { createReadServices, type ReadRouteDeps } from '../../read/wiring.js'
import { hrOnly } from '../access.js'
import type { AppEnv } from '../context.js'
import {
  companyIdOf,
  createPipeline,
  jsonResponse,
  problemResponses,
  type LoadArgs,
} from '../route-kit.js'

/** The audit surface and the HR attention report: what happened, what ran and what needs a decision. */
export const createAuditRoutes = (deps: ReadRouteDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const pipeline = createPipeline(deps.resolveSession)
  const { audit, attention } = createReadServices(deps)

  const eventsRequest = { query: EventListQuerySchema } satisfies RouteConfig['request']

  const eventsRoute = createRoute({
    method: 'get',
    path: '/api/events',
    tags: ['audit'],
    summary: 'One page of audit events',
    request: eventsRequest,
    middleware: pipeline({ request: eventsRequest, role: hrOnly }),
    responses: {
      200: jsonResponse('One page of events, newest first by default', EventPageSchema),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(eventsRoute, async (c) => {
    const query = c.req.valid('query')
    const body: EventPage = await audit.eventsPage(companyIdOf(c), query)
    return c.json(body, 200)
  })

  const jobsRequest = { query: JobListQuerySchema } satisfies RouteConfig['request']

  const jobsRoute = createRoute({
    method: 'get',
    path: '/api/jobs',
    tags: ['audit'],
    summary: 'One page of top-level recompute jobs, newest first',
    request: jobsRequest,
    middleware: pipeline({ request: jobsRequest, role: hrOnly }),
    responses: {
      200: jsonResponse('One page of jobs with their batch counts', JobPageSchema),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(jobsRoute, async (c) => {
    const query = c.req.valid('query')
    const body: JobPage = await audit.jobsPage(companyIdOf(c), query)
    return c.json(body, 200)
  })

  const jobRequest = { params: IdParamsSchema } satisfies RouteConfig['request']

  const jobRoute = createRoute({
    method: 'get',
    path: '/api/jobs/{id}',
    tags: ['audit'],
    summary: 'One recompute job with its batch counts',
    request: jobRequest,
    middleware: pipeline({
      request: jobRequest,
      role: hrOnly,
      load: {
        key: 'job',
        by: ({ companyId, id }: LoadArgs) => audit.getJob(companyId, id),
      },
    }),
    responses: {
      200: jsonResponse('The job, its reported status and the counts of its batches', JobSchema),
      ...problemResponses(401, 403, 404, 422),
    },
  })

  app.openapi(jobRoute, async (c) => {
    const body: Job = c.var.job
    return c.json(body, 200)
  })

  const attentionRequest = { query: DateQuerySchema } satisfies RouteConfig['request']

  const attentionRoute = createRoute({
    method: 'get',
    path: '/api/reports/attention',
    tags: ['audit'],
    summary: 'What needs HR attention on a date',
    request: attentionRequest,
    middleware: pipeline({ request: attentionRequest, role: hrOnly }),
    responses: {
      200: jsonResponse(
        'Gaps, defaults, arbitrary winners, stale pins and failed jobs on the date',
        AttentionReportSchema,
      ),
      ...problemResponses(401, 403, 422),
    },
  })

  app.openapi(attentionRoute, async (c) => {
    const query = c.req.valid('query')
    const body: AttentionReport = await attention.report(companyIdOf(c), query.date)
    return c.json(body, 200)
  })

  return app
}
