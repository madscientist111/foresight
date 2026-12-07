import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context.js'

const roundTenths = (value: number): number => Math.round(value * 10) / 10

// One access line per request, including requests that end in a Problem Details response: the
// error boundary has already produced c.res by the time next() resolves.
export const accessLogMiddleware = (): MiddlewareHandler<AppEnv> => {
  return async (c, next) => {
    const startedAt = performance.now()

    await next()

    c.var.log.info('request', {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: roundTenths(performance.now() - startedAt),
    })
  }
}
