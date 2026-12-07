import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mapDbError, withDbErrors } from '../src/api/db-errors.js'
import { type AppError, isAppError } from '../src/api/errors.js'
import type { DbHandle } from '../src/db/client.js'
import { inTransaction } from '../src/db/tx.js'
import { createTestDb } from './helpers/db.js'
import {
  insertCompanyRow,
  insertDepartmentRow,
  insertEmployeeRow,
  insertGroupMembershipRow,
  insertGroupRow,
} from './helpers/rows.js'

/** Waits for p to fail and returns the AppError it threw. */
const appErrorOf = async (p: Promise<unknown>): Promise<AppError> => {
  try {
    await p
  } catch (err) {
    if (isAppError(err)) return err
    throw new Error(`expected an AppError, got ${String(err)}`, { cause: err })
  }
  throw new Error('expected a failure but the call succeeded')
}

/** mapDbError's result, narrowed to the AppError the known cases must produce. */
const mapped = (err: unknown): AppError => {
  const result = mapDbError(err)
  if (!isAppError(result)) throw new Error(`expected an AppError, got ${String(result)}`)
  return result
}

/** A hand-made driver error, the shape porsager/pg and PGlite throw. */
const pgError = (code: string, constraint?: string): { code: string; constraint?: string } =>
  constraint === undefined ? { code } : { code, constraint }

describe('mapDbError on driver errors', () => {
  it('maps an exclusion violation on the input tables to 409 overlap', () => {
    const appError = mapped(pgError('23P01', 'group_memberships_no_overlap'))

    expect(appError).toMatchObject({ status: 409, code: 'overlap' })
    expect(appError.detail).toContain('group_memberships_no_overlap')
  })

  it('finds the Postgres error through a cause chain', () => {
    const wrapped = new Error('query failed', {
      cause: pgError('23P01', 'rule_versions_no_overlap'),
    })

    expect(mapped(wrapped)).toMatchObject({ status: 409, code: 'overlap' })
  })

  it('maps an override exclusion violation to 409 override_conflict', () => {
    expect(mapped(pgError('23P01', 'overrides_one_pin_per_category'))).toMatchObject({
      status: 409,
      code: 'override_conflict',
    })
  })

  it('maps a duplicate rule version to 409 version_conflict', () => {
    expect(mapped(pgError('23505', 'rule_versions_rule_version_uq'))).toMatchObject({
      status: 409,
      code: 'version_conflict',
    })
  })

  it('maps any other unique violation to 409 duplicate', () => {
    const appError = mapped(pgError('23505', 'departments_live_name_uq'))

    expect(appError).toMatchObject({ status: 409, code: 'duplicate' })
    expect(appError.detail).toContain('departments_live_name_uq')
  })

  it('maps a foreign key violation to 422 unknown_reference', () => {
    expect(mapped(pgError('23503', 'recompute_jobs_cause_event_id_events_id_fk'))).toMatchObject({
      status: 422,
      code: 'unknown_reference',
    })
  })

  it('maps a block in a one-policy category to 422 block_on_one_category', () => {
    expect(mapped(pgError('23514', 'overrides_block_not_single_ck'))).toMatchObject({
      status: 422,
      code: 'block_on_one_category',
    })
  })

  it('maps an inverted date range to 422 invalid_range', () => {
    const appError = mapped(pgError('23514', 'employee_versions_valid_range_ck'))

    expect(appError).toMatchObject({ status: 422, code: 'invalid_range' })
    expect(appError.detail).toBe('validTo must be after validFrom')
  })

  it('leaves an unknown check violation and a plain error untouched', () => {
    const unknownCheck = pgError('23514', 'some_other_ck')
    expect(mapDbError(unknownCheck)).toBe(unknownCheck)

    const plain = new Error('x')
    expect(mapDbError(plain)).toBe(plain)

    const unknownCode = pgError('40001')
    expect(mapDbError(unknownCode)).toBe(unknownCode)
  })
})

describe('withDbErrors against a real database', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('maps two overlapping current memberships to 409 overlap at commit', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const group = await insertGroupRow(handle.db, companyId)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const keys = { groupId: group.id, employeeId: employee.id }

    const appError = await appErrorOf(
      withDbErrors(() =>
        inTransaction(handle.db, async (tx) => {
          await insertGroupMembershipRow(tx, companyId, keys, { validFrom: '2024-01-01' })
          await insertGroupMembershipRow(tx, companyId, keys, { validFrom: '2024-06-01' })
        }),
      ),
    )

    expect(appError).toMatchObject({ status: 409, code: 'overlap' })
    expect(appError.detail).toContain('group_memberships_no_overlap')
  })

  it('maps a duplicate live department name to 409 duplicate', async () => {
    const companyId = await insertCompanyRow(handle.db)
    await insertDepartmentRow(handle.db, companyId, { name: 'Engineering' })

    const appError = await appErrorOf(
      withDbErrors(() =>
        inTransaction(handle.db, (tx) =>
          insertDepartmentRow(tx, companyId, { name: 'Engineering' }),
        ),
      ),
    )

    expect(appError).toMatchObject({ status: 409, code: 'duplicate' })
    expect(appError.detail).toContain('departments_live_name_uq')
  })
})
