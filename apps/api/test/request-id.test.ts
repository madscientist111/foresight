import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProblemDetails } from '@foresight/contracts'
import { createTestApp, type TestApp } from './helpers/app.js'

const UUIDV7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('request ids', () => {
  let testApp: TestApp

  beforeAll(async () => {
    testApp = await createTestApp()
  })

  afterAll(async () => {
    await testApp.close()
  })

  it('keeps a valid incoming id on an error response', async () => {
    const res = await testApp.app.request('/api/does-not-exist', {
      headers: { 'X-Request-Id': 'abc-123' },
    })
    expect(res.status).toBe(404)
    expect(res.headers.get('x-request-id')).toBe('abc-123')
    const body = (await res.json()) as ProblemDetails
    expect(body.requestId).toBe('abc-123')
  })

  it('keeps a valid incoming id on a success response', async () => {
    const res = await testApp.app.request('/api/health', {
      headers: { 'X-Request-Id': 'abc-123' },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-request-id')).toBe('abc-123')
  })

  it.each(['has spaces here', 'x'.repeat(129), 'bad/slash'])(
    'replaces the invalid incoming id %s',
    async (incoming) => {
      const res = await testApp.app.request('/api/health', {
        headers: { 'X-Request-Id': incoming },
      })
      const header = res.headers.get('x-request-id')
      expect(header).not.toBe(incoming)
      expect(header ?? '').toMatch(UUIDV7_PATTERN)
    },
  )

  it('generates a UUIDv7 when no id is sent', async () => {
    const res = await testApp.app.request('/api/health')
    const header = res.headers.get('x-request-id')
    expect(typeof header).toBe('string')
    expect(header ?? '').toMatch(UUIDV7_PATTERN)
  })

  it('generates a different id for every request without one', async () => {
    const first = await testApp.app.request('/api/health')
    const second = await testApp.app.request('/api/health')
    const firstId = first.headers.get('x-request-id')
    const secondId = second.headers.get('x-request-id')
    expect(firstId).not.toBe('')
    expect(secondId).not.toBe('')
    expect(firstId).not.toBe(secondId)
  })

  it('logs one access entry with method, path, status and ms', async () => {
    const res = await testApp.app.request('/api/health', {
      headers: { 'X-Request-Id': 'trace-me-1' },
    })
    expect(res.status).toBe(200)

    const entry = testApp.logger.entries.find(
      (line) => line.msg === 'request' && line.requestId === 'trace-me-1',
    )
    expect(entry).toBeDefined()
    expect(entry?.level).toBe('info')
    expect(entry?.method).toBe('GET')
    expect(entry?.path).toBe('/api/health')
    expect(entry?.status).toBe(200)
    expect(typeof entry?.ms).toBe('number')
  })
})
