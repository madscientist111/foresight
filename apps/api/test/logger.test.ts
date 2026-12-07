import { describe, expect, it } from 'vitest'
import { createCapturingLogger, createLogger } from '../src/lib/logger.js'

describe('createLogger', () => {
  it('writes one JSON line per call with level, time, msg, base and fields', () => {
    const lines: string[] = []
    const log = createLogger({
      write: (line) => {
        lines.push(line)
      },
      now: () => new Date('2026-12-06T10:00:00Z'),
      base: { app: 'api' },
    })

    log.info('hello', { a: 1 })

    expect(lines).toHaveLength(1)
    const line = lines[0] ?? ''
    expect(line.endsWith('\n')).toBe(true)
    expect(JSON.parse(line)).toEqual({
      level: 'info',
      time: '2026-12-06T10:00:00.000Z',
      msg: 'hello',
      app: 'api',
      a: 1,
    })
  })

  it('keeps the fields bound by child()', () => {
    const lines: string[] = []
    const log = createLogger({
      write: (line) => {
        lines.push(line)
      },
      now: () => new Date('2026-12-06T10:00:00Z'),
    })

    log.child({ requestId: 'r1' }).warn('x')

    const entry = JSON.parse(lines[0] ?? '') as { level?: string; requestId?: string }
    expect(entry.level).toBe('warn')
    expect(entry.requestId).toBe('r1')
  })

  it('serialises Error values with name, message and stack', () => {
    const lines: string[] = []
    const log = createLogger({
      write: (line) => {
        lines.push(line)
      },
      now: () => new Date('2026-12-06T10:00:00Z'),
    })

    log.error('failed', { err: new Error('boom') })

    const entry = JSON.parse(lines[0] ?? '') as {
      err?: { name?: string; message?: string; stack?: string }
    }
    expect(entry.err?.name).toBe('Error')
    expect(entry.err?.message).toBe('boom')
    expect(typeof entry.err?.stack).toBe('string')
  })
})

describe('createCapturingLogger', () => {
  it('records entries from the logger and its children', () => {
    const log = createCapturingLogger()

    log.info('one')
    log.child({ requestId: 'r1' }).warn('two')

    expect(log.entries).toHaveLength(2)
    expect(log.entries[0]?.msg).toBe('one')
    expect(log.entries[0]?.level).toBe('info')
    expect(log.entries[1]?.msg).toBe('two')
    expect(log.entries[1]?.level).toBe('warn')
    expect(log.entries[1]?.requestId).toBe('r1')
  })
})
