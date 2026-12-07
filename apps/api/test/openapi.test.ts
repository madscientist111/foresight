import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from './helpers/app.js'

describe('OpenAPI document and docs UI', () => {
  let testApp: TestApp

  beforeAll(async () => {
    testApp = await createTestApp()
  })

  afterAll(async () => {
    await testApp.close()
  })

  it('serves an OpenAPI 3 document without test routes', async () => {
    const res = await testApp.app.request('/api/openapi.json')
    expect(res.status).toBe(200)
    expect(res.headers.get('x-request-id')).toBeTruthy()

    const doc = (await res.json()) as { openapi?: string; paths?: Record<string, unknown> }
    expect(doc.openapi?.startsWith('3.')).toBe(true)
    expect(doc.paths?.['/api/health']).toBeDefined()
    const paths = Object.keys(doc.paths ?? {})
    expect(paths.some((path) => path.includes('_test'))).toBe(false)
  })

  it('serves Swagger UI pointing at the document', async () => {
    const res = await testApp.app.request('/api/docs')
    expect(res.status).toBe(200)
    expect(res.headers.get('x-request-id')).toBeTruthy()
    expect(res.headers.get('content-type') ?? '').toContain('text/html')
    expect(await res.text()).toContain('/api/openapi.json')
  })
})
