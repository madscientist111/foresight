import { describe, expect, it } from 'vitest'
import {
  CategoryDecisionSchema,
  EmployeeAttributesSchema,
  EmployeeListQuerySchema,
  FingerprintSchema,
  VersionPreviewBodySchema,
} from '@foresight/contracts'

const UUID = '0190a0b0-0000-7000-8000-000000000000'
const UUID_B = '0190a0b0-0000-7000-8000-000000000001'
const FINGERPRINT = 'a'.repeat(64)

describe('EmployeeListQuerySchema', () => {
  it('fills the defaults of a list query', () => {
    expect(EmployeeListQuerySchema.parse({})).toStrictEqual({
      sortBy: 'fullName',
      sortOrder: 'asc',
      limit: 50,
    })
  })

  it('refuses a page larger than the maximum', () => {
    expect(EmployeeListQuerySchema.safeParse({ limit: '600' }).success).toBe(false)
  })

  it('refuses an unknown query parameter', () => {
    expect(EmployeeListQuerySchema.safeParse({ foo: '1' }).success).toBe(false)
  })
})

describe('EmployeeAttributesSchema', () => {
  const full = {
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    departmentId: UUID,
    positionType: 'ic',
    positionLevel: 60,
    workMode: 'remote',
  }

  it('accepts a full set without state, workLocationId, managerId or hireDate', () => {
    expect(EmployeeAttributesSchema.safeParse(full).success).toBe(true)
  })

  it('refuses an unknown attribute', () => {
    expect(EmployeeAttributesSchema.safeParse({ ...full, hiredOn: '2026-01-01' }).success).toBe(
      false,
    )
  })
})

describe('VersionPreviewBodySchema', () => {
  const base = { attributes: {}, validFrom: '2026-07-01', mode: 'change' }

  it('accepts an empty patch', () => {
    expect(VersionPreviewBodySchema.safeParse(base).success).toBe(true)
  })

  it('accepts an open end date', () => {
    expect(VersionPreviewBodySchema.safeParse({ ...base, validTo: null }).success).toBe(true)
  })

  it('refuses a range that ends on or before it starts', () => {
    const same = VersionPreviewBodySchema.safeParse({ ...base, validTo: '2026-07-01' })
    const before = VersionPreviewBodySchema.safeParse({ ...base, validTo: '2026-06-30' })

    expect(same.success).toBe(false)
    expect(before.success).toBe(false)
    expect(same.error?.issues[0]).toMatchObject({
      path: ['validTo'],
      message: 'validTo must be after validFrom',
    })
  })
})

describe('CategoryDecisionSchema', () => {
  it('parses a decision with one candidate', () => {
    const decision = {
      categoryId: UUID,
      outcome: 'picked',
      policies: [{ policyId: UUID_B, source: 'rule', ruleVersionIds: [UUID] }],
      decidedAt: 'specificity',
      winnerIsArbitrary: false,
      candidates: [
        {
          ruleId: UUID,
          ruleName: 'US full-timers',
          ruleVersionId: UUID_B,
          policyId: UUID_B,
          specificity: 2,
          priority: null,
          validFrom: '2026-01-01',
          checks: [
            {
              groupIndex: 0,
              groupKind: 'include',
              field: 'country',
              operator: 'is',
              values: ['US'],
              actual: 'US',
              passed: true,
            },
          ],
          lostAt: 'specificity',
        },
      ],
      blocked: [],
    }

    const parsed = CategoryDecisionSchema.parse(decision)

    expect(parsed.outcome).toBe('picked')
    expect(parsed.policies[0]?.source).toBe('rule')
    expect(parsed.candidates[0]?.checks[0]?.passed).toBe(true)
    expect(parsed.candidates[0]?.lostAt).toBe('specificity')
  })
})

describe('FingerprintSchema', () => {
  it('accepts 64 lowercase hex characters', () => {
    expect(FingerprintSchema.safeParse(FINGERPRINT).success).toBe(true)
  })

  it('refuses a short string', () => {
    expect(FingerprintSchema.safeParse('abc').success).toBe(false)
  })
})
