import type { FieldError, ProblemDetails } from '@foresight/contracts'
import { PROBLEM_TYPE_BASE } from '@foresight/contracts'

export type AppErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 500 | 503

export type AppErrorInit = {
  status: AppErrorStatus
  code: string
  title: string
  detail?: string
  errors?: FieldError[]
}

/**
 * A known, mapped failure. Services and middleware throw these; the error boundary turns them
 * into Problem Details, so no layer below the boundary builds an error response.
 */
export class AppError extends Error {
  readonly status: AppErrorStatus
  readonly code: string
  readonly title: string
  readonly detail?: string
  readonly errors?: FieldError[]

  constructor(init: AppErrorInit) {
    super(init.detail ?? init.title)
    this.name = 'AppError'
    this.status = init.status
    this.code = init.code
    this.title = init.title
    this.detail = init.detail
    this.errors = init.errors
  }
}

export const badRequest = (code: string, detail?: string): AppError =>
  new AppError({ status: 400, code, title: 'Bad Request', detail })

export const unauthorized = (code = 'unauthenticated', detail?: string): AppError =>
  new AppError({ status: 401, code, title: 'Unauthorized', detail })

export const forbidden = (code = 'forbidden', detail?: string): AppError =>
  new AppError({ status: 403, code, title: 'Forbidden', detail })

export const notFound = (code = 'not_found', detail?: string): AppError =>
  new AppError({ status: 404, code, title: 'Not Found', detail })

export const conflict = (code: string, detail?: string): AppError =>
  new AppError({ status: 409, code, title: 'Conflict', detail })

export const payloadTooLarge = (detail?: string): AppError =>
  new AppError({ status: 413, code: 'payload_too_large', title: 'Content Too Large', detail })

export const unsupportedMediaType = (detail?: string): AppError =>
  new AppError({
    status: 415,
    code: 'unsupported_media_type',
    title: 'Unsupported Media Type',
    detail,
  })

export const unprocessable = (code: string, detail?: string, errors?: FieldError[]): AppError =>
  new AppError({ status: 422, code, title: 'Unprocessable Content', detail, errors })

export const internalError = (): AppError =>
  new AppError({ status: 500, code: 'internal_error', title: 'Internal Server Error' })

export const isAppError = (error: unknown): error is AppError => error instanceof AppError

/** RFC 9457 body; the original message of a 500 never reaches it. */
export const toProblemDetails = (err: AppError, requestId: string): ProblemDetails => ({
  type: `${PROBLEM_TYPE_BASE}${err.code}`,
  title: err.title,
  status: err.status,
  code: err.code,
  requestId,
  ...(err.detail ? { detail: err.detail } : {}),
  ...(err.errors ? { errors: err.errors } : {}),
})

type ZodLikeIssue = { path: readonly PropertyKey[]; message: string }

const pathOf = (path: readonly PropertyKey[]): string =>
  path.map((segment) => String(segment)).join('.')

/**
 * Flattens zod issues into `errors`, optionally naming the request part they came from, so a
 * client can point at `body.name` or `query.limit` instead of a bare field name.
 */
export const zodIssuesToFieldErrors = (
  issues: readonly ZodLikeIssue[],
  prefix?: string,
): FieldError[] =>
  issues.map((issue) => {
    const path = pathOf(issue.path)
    const prefixedPath = prefix ? (path === '' ? prefix : `${prefix}.${path}`) : path
    return { path: prefixedPath, message: issue.message }
  })
