import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProblemDetails } from '@foresight/contracts'
import { createTestApp, type TestApp } from './helpers/app.js'

const INDEX_HTML = '<!doctype html><div id="root">shell</div>'

describe('static SPA serving', () => {
  let webDistDir = ''
  let testApp: TestApp
  let missingDistApp: TestApp

  beforeAll(async () => {
    webDistDir = await mkdtemp(join(tmpdir(), 'foresight-web-'))
    await writeFile(join(webDistDir, 'index.html'), INDEX_HTML)
    await mkdir(join(webDistDir, 'assets'), { recursive: true })
    await writeFile(join(webDistDir, 'assets', 'app.js'), 'console.log(1)')

    testApp = await createTestApp({ webDistDir })
    missingDistApp = await createTestApp({ webDistDir: join(webDistDir, 'missing') })
  })

  afterAll(async () => {
    await testApp.close()
    await missingDistApp.close()
    await rm(webDistDir, { recursive: true, force: true })
  })

  it('serves index.html at the root', async () => {
    const res = await testApp.app.request('/')
    expect(res.status).toBe(200)
    expect(res.headers.get('x-request-id')).toBeTruthy()
    expect(res.headers.get('content-type') ?? '').toContain('text/html')
    expect(await res.text()).toContain('shell')
  })

  it('serves index.html for client-side routes', async () => {
    const res = await testApp.app.request('/some/client/route')
    expect(res.status).toBe(200)
    expect(res.headers.get('x-request-id')).toBeTruthy()
    expect(res.headers.get('content-type') ?? '').toContain('text/html')
    expect(await res.text()).toContain('shell')
  })

  it('serves asset files with a javascript content type', async () => {
    const res = await testApp.app.request('/assets/app.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('x-request-id')).toBeTruthy()
    expect(res.headers.get('content-type') ?? '').toContain('javascript')
    expect(await res.text()).toBe('console.log(1)')
  })

  it('keeps unknown /api paths as Problem Details 404s', async () => {
    const res = await testApp.app.request('/api/nope')
    expect(res.status).toBe(404)
    expect(res.headers.get('x-request-id')).toBeTruthy()
    expect(res.headers.get('content-type') ?? '').toMatch(/^application\/problem\+json/)
    const body = (await res.json()) as ProblemDetails
    expect(body.code).toBe('not_found')
  })

  it('never serves files outside the web dist directory', async () => {
    const res = await testApp.app.request('/%2e%2e/%2e%2e/etc/passwd')
    expect([200, 404]).toContain(res.status)
    expect(res.headers.get('x-request-id')).toBeTruthy()
    expect(await res.text()).not.toContain('root:')
  })

  it('does not serve index.html when the web dist directory is missing', async () => {
    const res = await missingDistApp.app.request('/')
    expect(res.status).toBe(404)
    expect(res.headers.get('content-type') ?? '').toMatch(/^application\/problem\+json/)
    const body = (await res.json()) as ProblemDetails
    expect(body.code).toBe('not_found')

    const health = await missingDistApp.app.request('/api/health')
    expect(health.status).toBe(200)
  })
})
