import type { OpenAPIHonoOptions } from '@hono/zod-openapi'
import { HTTPException } from 'hono/http-exception'
import type { Logger } from '../../lib/logger.js'
import type { AppContext, AppEnv } from '../context.js'
import type { AppError } from '../errors.js'
import {
  badRequest,
  forbidden,
  internalError,
  isAppError,
  notFound,
  payloadTooLarge,
  toProblemDetails,
  unauthorized,
  unprocessable,
  unsupportedMediaType,
  zodIssuesToFieldErrors,
} from '../errors.js'
import { REQUEST_ID_HEADER } from './request-id.js'

const MALFORMED_JSON = /malformed json/i

const fromHttpException = (err: HTTPException): AppError => {
  if (MALFORMED_JSON.test(err.message)) {
    return badRequest('invalid_json', 'Request body is not valid JSON')
  }

  switch (err.status) {
    case 400:
      return badRequest('bad_request', err.message)
    case 401:
      return unauthorized()
    case 403:
      return forbidden()
    case 404:
      return notFound()
    // The body limit in app.ts and the JSON-only media type gate of each route.
    case 413:
      return payloadTooLarge('Request body is larger than the limit')
    case 415:
      return unsupportedMediaType('Send the request body as application/json')
    default:
      return internalError()
  }
}

const requestIdOf = (c: AppContext): string => {
  const requestId: string | undefined = c.get('requestId')
  return requestId ?? 'unknown'
}

/** The one place that renders Problem Details, so every error shares the same shape. */
export const problemResponse = (c: AppContext, err: AppError): Response => {
  const requestId = requestIdOf(c)

  return new Response(JSON.stringify(toProblemDetails(err, requestId)), {
    status: err.status,
    headers: {
      'Content-Type': 'application/problem+json',
      [REQUEST_ID_HEADER]: requestId,
    },
  })
}

// A failure before the request-id middleware runs leaves no logger on the context.
const logOf = (c: AppContext): Logger | undefined => c.get('log')

/** Known failures keep their status and code; everything else becomes a 500 without its message. */
export const onError = (err: Error, c: AppContext): Response => {
  const appError = isAppError(err)
    ? err
    : err instanceof HTTPException
      ? fromHttpException(err)
      : internalError()

  if (appError.status === 500) logOf(c)?.error('unhandled error', { err })

  return problemResponse(c, appError)
}

export const onNotFound = (c: AppContext): Response =>
  problemResponse(c, notFound('not_found', `No route for ${c.req.method} ${c.req.path}`))

// OpenAPIHono's default hook: built-in validators report through the same 422 as our pipeline.
export const validationHook: NonNullable<OpenAPIHonoOptions<AppEnv>['defaultHook']> = (result) => {
  if (result.success) return

  throw unprocessable(
    'validation_error',
    'Request validation failed',
    zodIssuesToFieldErrors(result.error.issues),
  )
}
