import { OpenAPIHono } from '@hono/zod-openapi'
import { swaggerUI } from '@hono/swagger-ui'
import type { Db, DbKind } from './db/client.js'
import type { Clock } from './lib/clock.js'
import type { Logger } from './lib/logger.js'
import type { AppEnv, ResolveSession } from './api/context.js'
import { noSession } from './api/context.js'
import { accessLogMiddleware } from './api/middleware/logger.js'
import { onError, onNotFound, validationHook } from './api/middleware/error-boundary.js'
import { requestIdMiddleware } from './api/middleware/request-id.js'
import { createHealthRoutes } from './api/routes/health.routes.js'
import { canServeSpa, createStaticHandler } from './api/routes/static.js'
import { createTestRoutes, type PipelineTestHooks } from './api/routes/test.routes.js'

export type AppDeps = {
  db: Db
  dbKind: DbKind
  clock: Clock
  logger: Logger
  // How a request proves who it is; defaults to "nobody", which is what step 1 needs.
  resolveSession?: ResolveSession
  // Mounts /api/_test/* so tests can watch the request pipeline; never on in production.
  enableTestRoutes?: boolean
  pipelineTestHooks?: PipelineTestHooks
  // The built web app; null, unset or missing dir means the API serves no static files.
  webDistDir?: string | null
}

const OPENAPI_CONFIG = {
  openapi: '3.1.0',
  info: { title: 'Foresight API', version: '0.1.0' },
}

const createTestRoutesFor = (deps: AppDeps): OpenAPIHono<AppEnv> =>
  createTestRoutes({
    resolveSession: deps.resolveSession ?? noSession,
    hooks: deps.pipelineTestHooks ?? { findWidget: () => null },
  })

/**
 * Builds the whole HTTP surface. Order matters: request id first (every response carries it,
 * including errors), then the access log, then the error boundary, then the routes, then the
 * SPA fallback so unknown /api paths still end at the 404 boundary.
 */
export const createApp = (deps: AppDeps): OpenAPIHono<AppEnv> => {
  const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook })

  app.use('*', requestIdMiddleware({ logger: deps.logger }))
  app.use('*', accessLogMiddleware())

  app.onError(onError)
  app.notFound(onNotFound)

  app.route('/', createHealthRoutes({ clock: deps.clock, dbKind: deps.dbKind, db: deps.db }))
  if (deps.enableTestRoutes) app.route('/', createTestRoutesFor(deps))

  app.doc31('/api/openapi.json', OPENAPI_CONFIG)
  app.get('/api/docs', swaggerUI<AppEnv>({ url: '/api/openapi.json' }))

  if (canServeSpa(deps.webDistDir)) app.get('*', createStaticHandler(deps.webDistDir))

  return app
}
