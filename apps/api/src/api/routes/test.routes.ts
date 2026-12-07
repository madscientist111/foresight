import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type { Context, Next } from 'hono'
import type { AppEnv, ResolveSession } from '../context.js'
import { conflict } from '../errors.js'
import { requireRole } from '../pipeline.js'
import {
  createPipeline,
  jsonBody,
  jsonResponse,
  problemResponses,
  type CheckArgs,
  type LoadArgs,
} from '../route-kit.js'

export type Widget = { id: string; status: 'open' | 'locked' }

export type PipelineStage = 'session' | 'role' | 'load' | 'eligibility' | 'controller'

export type PipelineTestHooks = {
  // Called when a stage STARTS, so a rejected request records exactly the stages it reached.
  onStage?: (stage: PipelineStage) => void
  findWidget: (id: string) => Widget | null
}

export type TestDeps = { resolveSession: ResolveSession; hooks: PipelineTestHooks }

const WidgetParamsSchema = z.strictObject({ id: z.string().min(1) })

const WidgetBodySchema = z.strictObject({ name: z.string().min(1) })

const WidgetResponseSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  status: z.enum(['open', 'locked']),
})

const boomRoute = createRoute({
  method: 'get',
  path: '/api/_test/boom',
  hide: true,
  responses: { 500: { description: 'Always throws, for the error boundary test' } },
})

export const createTestRoutes = (deps: TestDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()
  const { hooks } = deps

  // The stages live in the kit now, so the hooks sit in the one thing each stage calls: the
  // session resolver, the role middleware, the loader, the eligibility check and the controller.
  const pipeline = createPipeline(async (c) => {
    hooks.onStage?.('session')
    return deps.resolveSession(c)
  })

  const trackedRole = async (c: Context<AppEnv>, next: Next): Promise<void> => {
    hooks.onStage?.('role')
    await requireRole('owner', 'hr_admin')(c, next)
  }

  const findWidget = ({ id }: LoadArgs): Widget | null => {
    hooks.onStage?.('load')
    return hooks.findWidget(id)
  }

  const requireOpenWidget = ({ record }: CheckArgs<Widget>): void => {
    hooks.onStage?.('eligibility')
    if (record.status === 'locked') throw conflict('widget_locked', 'Widget is locked')
  }

  const pipelineRequest = {
    params: WidgetParamsSchema,
    body: jsonBody(WidgetBodySchema),
  } satisfies RouteConfig['request']

  const pipelineRoute = createRoute({
    method: 'post',
    path: '/api/_test/pipeline/{id}',
    hide: true,
    request: pipelineRequest,
    middleware: pipeline({
      request: pipelineRequest,
      role: trackedRole,
      load: { key: 'widget', by: findWidget },
      eligibility: [requireOpenWidget],
    }),
    responses: {
      200: jsonResponse(
        'The loaded widget echoed back with the submitted name',
        WidgetResponseSchema,
      ),
      ...problemResponses(401, 403, 404, 409, 422),
    },
  })

  app.openapi(pipelineRoute, (c) => {
    hooks.onStage?.('controller')

    const widget = c.var.widget
    return c.json({ id: widget.id, name: c.req.valid('json').name, status: widget.status }, 200)
  })

  app.openapi(boomRoute, () => {
    throw new Error('secret database password leaked')
  })

  return app
}
