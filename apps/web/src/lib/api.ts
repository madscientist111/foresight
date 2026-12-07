import { ProblemDetailsSchema, type FieldError } from '@foresight/contracts'

// The one way the web app talks to the API. Every non-2xx answer rejects with an ApiError that
// keeps the Problem Details `code` and `requestId`; every 2xx body is parsed with the contract
// schema the caller passes, so a wrong shape never lands in TanStack Query's success cache.

type Parser<T> = { parse: (data: unknown) => T }
type QueryValue = string | number | boolean | null | undefined
type Query = Record<string, QueryValue>
type Init = { signal?: AbortSignal }

export type ApiError = Error & {
  name: 'ApiError'
  status: number
  code: string
  requestId: string | null
  detail: string | null
  errors: FieldError[]
}

type ApiErrorFields = {
  title: string
  status: number
  code: string
  requestId: string | null
  detail?: string | null
  errors?: FieldError[]
}

export const makeApiError = (fields: ApiErrorFields): ApiError =>
  Object.assign(new Error(fields.title), {
    name: 'ApiError' as const,
    status: fields.status,
    code: fields.code,
    requestId: fields.requestId,
    detail: fields.detail ?? null,
    errors: fields.errors ?? [],
  })

export const isApiError = (value: unknown): value is ApiError =>
  value instanceof Error &&
  value.name === 'ApiError' &&
  'code' in value &&
  typeof value.code === 'string' &&
  'status' in value &&
  typeof value.status === 'number'

// Called on any 401 `unauthenticated`; the session module registers the `me` invalidation here
// so this file does not depend on the query client.
let onUnauthenticated: () => void = () => {}
export const setUnauthenticatedHandler = (handler: () => void) => {
  onUnauthenticated = handler
}

const buildUrl = (path: string, query?: Query) => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const search = params.toString()
  return `/api${path}${search ? `?${search}` : ''}`
}

const readJson = async (response: Response): Promise<unknown> => {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const request = async <T>(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  schema: Parser<T>,
  options: { query?: Query; body?: unknown; signal?: AbortSignal },
): Promise<T> => {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  let response: Response
  try {
    const init: RequestInit = { method, credentials: 'include', headers, signal: options.signal }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    response = await fetch(buildUrl(path, options.query), init)
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause
    throw makeApiError({
      title: 'Network error',
      status: 0,
      code: 'network_error',
      requestId: null,
    })
  }

  const headerRequestId = response.headers.get('X-Request-Id')
  const data = await readJson(response)

  if (!response.ok) {
    const problem = ProblemDetailsSchema.safeParse(data)
    const error = problem.success
      ? makeApiError({
          title: problem.data.title,
          status: response.status,
          code: problem.data.code,
          requestId: problem.data.requestId,
          detail: problem.data.detail,
          errors: problem.data.errors,
        })
      : makeApiError({
          title: response.statusText || `HTTP ${response.status}`,
          status: response.status,
          code: `http_${response.status}`,
          requestId: headerRequestId,
        })
    // `/me` itself is what the guard watches; invalidating it from its own 401 would loop.
    if (error.code === 'unauthenticated' && path !== '/me') onUnauthenticated()
    throw error
  }

  try {
    return schema.parse(data)
  } catch (cause) {
    console.error(`Unexpected response shape from ${method} ${path}`, cause)
    throw makeApiError({
      title: 'Invalid response',
      status: response.status,
      code: 'invalid_response',
      requestId: headerRequestId,
    })
  }
}

export const api = {
  get: <T>(path: string, schema: Parser<T>, query?: Query, init?: Init) =>
    request('GET', path, schema, { query, signal: init?.signal }),
  post: <T>(path: string, body: unknown, schema: Parser<T>, init?: Init) =>
    request('POST', path, schema, { body, signal: init?.signal }),
  patch: <T>(path: string, body: unknown, schema: Parser<T>, init?: Init) =>
    request('PATCH', path, schema, { body, signal: init?.signal }),
}
