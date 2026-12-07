import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context.js'

const INDEX_HTML = 'index.html'

const API_PREFIX = '/api'

const ASSETS_PREFIX = '/assets/'

const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable'

const NO_CACHE = 'no-cache'

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

const FALLBACK_CONTENT_TYPE = 'application/octet-stream'

const isApiPath = (path: string): boolean =>
  path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)

const contentTypeOf = (filePath: string): string =>
  CONTENT_TYPES[extname(filePath).toLowerCase()] ?? FALLBACK_CONTENT_TYPE

// Vite fingerprints everything under /assets, so those files never change; index.html always does.
const cacheControlOf = (requestPath: string, isIndex: boolean): string =>
  requestPath.startsWith(ASSETS_PREFIX) && !isIndex ? IMMUTABLE_CACHE : NO_CACHE

/** The SPA dist dir is only served when it was built and carries an index.html. */
export const canServeSpa = (dir: string | null | undefined): dir is string =>
  typeof dir === 'string' && existsSync(join(dir, INDEX_HTML))

// Decodes and contains the request path inside the dist dir; anything escaping it is not ours.
const resolveWithin = (root: string, requestPath: string): string | null => {
  let decoded: string
  try {
    decoded = decodeURIComponent(requestPath)
  } catch {
    return null
  }

  const candidate = resolve(root, `.${decoded}`)
  const inside = candidate === root || candidate.startsWith(`${root}${sep}`)
  return inside ? candidate : null
}

const readFileOrNull = async (filePath: string): Promise<Uint8Array<ArrayBuffer> | null> => {
  try {
    return Uint8Array.from(await readFile(filePath))
  } catch {
    return null
  }
}

/**
 * Serves the built web app: real files when they exist, index.html for client-side routes, and
 * next() for /api so unknown API paths still end as Problem Details 404s.
 */
export const createStaticHandler = (webDistDir: string): MiddlewareHandler<AppEnv> => {
  const root = resolve(webDistDir)
  const indexPath = join(root, INDEX_HTML)

  return async (c, next) => {
    const requestPath = c.req.path
    if (isApiPath(requestPath)) return next()

    const respondWithFile = (data: Uint8Array<ArrayBuffer>, filePath: string) =>
      c.body(data, 200, {
        'Content-Type': contentTypeOf(filePath),
        'Cache-Control': cacheControlOf(requestPath, filePath === indexPath),
      })

    const target = resolveWithin(root, requestPath)
    const file = target === null ? null : await readFileOrNull(target)
    if (target !== null && file !== null) return respondWithFile(file, target)

    const indexHtml = await readFileOrNull(indexPath)
    return indexHtml === null ? next() : respondWithFile(indexHtml, indexPath)
  }
}
