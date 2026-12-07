import type { MiddlewareHandler } from 'hono'
import type { Logger } from '../../lib/logger.js'
import { uuidv7 } from '../../lib/uuid.js'
import type { AppContext, AppEnv } from '../context.js'

// Returned on every response and repeated in every error body and log line.
export const REQUEST_ID_HEADER = 'X-Request-Id'

// An id from a proxy or client is kept only when it is safe to echo back.
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/

const incomingRequestId = (c: AppContext): string | undefined => {
  const header = c.req.header(REQUEST_ID_HEADER)
  return header !== undefined && REQUEST_ID_PATTERN.test(header) ? header : undefined
}

export const requestIdMiddleware = (deps: { logger: Logger }): MiddlewareHandler<AppEnv> => {
  return async (c, next) => {
    const requestId = incomingRequestId(c) ?? uuidv7()

    c.set('requestId', requestId)
    c.set('log', deps.logger.child({ requestId }))
    c.set('user', null)
    c.set('companyId', null)
    c.set('role', null)

    // Before next(): reaches responses the boundary creates, since it keeps prepared headers.
    c.header(REQUEST_ID_HEADER, requestId)
    await next()
    // After next(): also reaches responses built outside the context (static files).
    c.header(REQUEST_ID_HEADER, requestId)
  }
}
