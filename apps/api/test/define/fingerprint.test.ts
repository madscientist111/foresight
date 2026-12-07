import { describe, expect, it } from 'vitest'
import { fingerprint } from '../../src/define/fingerprint.js'
import type { FingerprintRow } from '../../src/define/fingerprint.js'

const at = new Date('2026-12-06T10:00:00.000Z')
const later = new Date('2026-12-06T11:30:00.000Z')

const version = (overrides: Partial<FingerprintRow> = {}): FingerprintRow => ({
  table: 'employee_versions',
  id: '0193a4b5-0000-7000-8000-000000000001',
  recordedAt: at,
  supersededAt: null,
  ...overrides,
})

const membership = (overrides: Partial<FingerprintRow> = {}): FingerprintRow => ({
  table: 'group_memberships',
  id: '0193a4b5-0000-7000-8000-000000000002',
  recordedAt: at,
  supersededAt: null,
  ...overrides,
})

const body = { attributes: { country: 'US', positionLevel: 4 }, validFrom: '2026-07-01' }

describe('fingerprint', () => {
  it('is a lowercase hex sha256', () => {
    expect(fingerprint(body, [version()])).toMatch(/^[0-9a-f]{64}$/)
  })

  it('ignores the fingerprint and expectedVersion keys of the body', () => {
    const echoed = { ...body, fingerprint: 'deadbeef', expectedVersion: 3 }

    expect(fingerprint(echoed, [version()])).toBe(fingerprint(body, [version()]))
  })

  it('ignores the key order of the body', () => {
    const reordered = {
      validFrom: '2026-07-01',
      attributes: { positionLevel: 4, country: 'US' },
    }

    expect(fingerprint(reordered, [version()])).toBe(fingerprint(body, [version()]))
  })

  it('ignores the order of the rows', () => {
    expect(fingerprint(body, [version(), membership()])).toBe(
      fingerprint(body, [membership(), version()]),
    )
  })

  it('changes when a row is superseded', () => {
    expect(fingerprint(body, [version({ supersededAt: later })])).not.toBe(
      fingerprint(body, [version()]),
    )
  })

  it('changes when a row is added', () => {
    expect(fingerprint(body, [version(), membership()])).not.toBe(fingerprint(body, [version()]))
  })

  it('changes when a body value changes', () => {
    expect(fingerprint({ ...body, validFrom: '2026-08-01' }, [version()])).not.toBe(
      fingerprint(body, [version()]),
    )
  })

  it('changes when a row id, table or recordedAt changes', () => {
    const base = fingerprint(body, [version()])

    expect(fingerprint(body, [version({ id: 'other' })])).not.toBe(base)
    expect(fingerprint(body, [version({ table: 'rule_versions' })])).not.toBe(base)
    expect(fingerprint(body, [version({ recordedAt: later })])).not.toBe(base)
  })

  it('accepts instants as ISO strings as well as Dates', () => {
    expect(fingerprint(body, [version({ recordedAt: at.toISOString() })])).toBe(
      fingerprint(body, [version()]),
    )
  })
})
