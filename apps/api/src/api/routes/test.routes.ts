import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import type { RouteConfig } from '@hono/zod-openapi'
import type { Env, MiddlewareHandler } from 'hono'
import type { AppContext, AppEnv, ResolveSession } from '../context.js'
import { conflict } from '../errors.js'
import {
  createRequireSession,
  eligibility,
  load,
  requireRole,
  validateRequest,
  type AuthedEnv,
} from '../pipeline.js'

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

// What `load('widget', …)` leaves on the context; the eligibility check reads it.
type WidgetEnv = { Variables: { widget: Widget } }

// The pipeline order, spelled out. Annotated rather than `as const`: a readonly tuple would make
// zod-openapi give up on merging these envs, and c.var would lose its widget.
type PipelineMiddleware = [
  MiddlewareHandler<AppEnv>,
  MiddlewareHandler<AuthedEnv>,
  MiddlewareHandler<AppEnv>,
  MiddlewareHandler<WidgetEnv>,
  MiddlewareHandler<WidgetEnv>,
]

const pipelineRequest = {
  params: WidgetParamsSchema,
  body: { required: true, content: { 'application/json': { schema: WidgetBodySchema } } },
} satisfies RouteConfig['request']

const boomRoute = createRoute({
  method: 'get',
  path: '/api/_test/boom',
  hide: true,
  responses: { 500: { description: 'Always throws, for the error boundary test' } },
})

export const createTestRoutes = (deps: TestDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>()

  // Records the stage the moment it starts, then hands over to the real middleware.
  const withStage =
    <E extends Env>(stage: PipelineStage, handler: MiddlewareHandler<E>): MiddlewareHandler<E> =>
    async (c, next) => {
      deps.hooks.onStage?.(stage)
      return handler(c, next)
    }

  const widgetLoader = (c: AppContext): Widget | null => {
    const id = c.req.param('id')
    return id === undefined ? null : deps.hooks.findWidget(id)
  }

  const requireOpenWidget = eligibility<WidgetEnv>((c) => {
    if (c.var.widget.status === 'locked') throw conflict('widget_locked', 'Widget is locked')
  })

  const pipelineMiddleware: PipelineMiddleware = [
    validateRequest(pipelineRequest),
    withStage('session', createRequireSession(deps.resolveSession)),
    withStage('role', requireRole('owner', 'hr_admin')),
    withStage('load', load('widget', widgetLoader)),
    withStage('eligibility', requireOpenWidget),
  ]

  const pipelineRoute = createRoute({
    method: 'post',
    path: '/api/_test/pipeline/{id}',
    hide: true,
    request: pipelineRequest,
    responses: {
      200: {
        description: 'The loaded widget echoed back with the submitted name',
        content: { 'application/json': { schema: WidgetResponseSchema } },
      },
    },
    middleware: pipelineMiddleware,
  })

  app.openapi(pipelineRoute, (c) => {
    deps.hooks.onStage?.('controller')

    const widget = c.var.widget
    return c.json({ id: widget.id, name: c.req.valid('json').name, status: widget.status }, 200)
  })

  app.openapi(boomRoute, () => {
    throw new Error('secret database password leaked')
  })

  return app
}
