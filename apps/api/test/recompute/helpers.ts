import { expect } from 'vitest'
import type { Db } from '../../src/db/client.js'
import { listChangesForCompany } from '../../src/db/queries/assignment_changes.queries.js'
import {
  getEmployeeVersionById,
  insertEmployeeVersion,
  supersedeEmployeeVersions,
} from '../../src/db/queries/employee_versions.queries.js'
import { listAssignmentsForCompany } from '../../src/db/queries/policy_assignments.queries.js'
import type { EmployeeVersion, PolicyAssignment } from '../../src/db/schema/index.js'
import { createPinnedClock, type PinnedClock } from '../../src/lib/clock.js'
import { createSilentLogger } from '../../src/lib/logger.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import { createRecompute, type RecomputeDeps } from '../../src/recompute/index.js'
import type { CompanyRef, Fixtures, JobScope } from '../fixtures/index.js'

export const TODAY = '2026-12-06'

/** The fixtures' `recorded_at` and default `run_after`; the worker clock starts here. */
export const START = new Date('2026-12-06T12:00:00Z')

export type TestClock = PinnedClock & {
  advance: (ms: number) => void
  set: (instant: Date) => void
}

/** A pinned business date with a real-instant clock the test moves by hand (lock ages, retries). */
export const createTestClock = (today: string = TODAY, start: Date = START): TestClock => {
  let current = start
  const clock = createPinnedClock(today, { now: () => current })
  return {
    ...clock,
    advance: (ms) => {
      current = new Date(current.getTime() + ms)
    },
    set: (instant) => {
      current = instant
    },
  }
}

export const createTestRecompute = (
  db: Db,
  clock: TestClock,
  overrides: Partial<Omit<RecomputeDeps, 'db' | 'clock'>> = {},
) => createRecompute({ db, clock, logger: createSilentLogger(), ...overrides })

export type Snapshot = {
  rows: PolicyAssignment[]
  changes: Awaited<ReturnType<typeof listChangesForCompany>>
}

export const snapshot = async (db: Db, companyId: string): Promise<Snapshot> => ({
  rows: await listAssignmentsForCompany(db, companyId),
  changes: await listChangesForCompany(db, companyId),
})

export type RowOutline = Pick<
  PolicyAssignment,
  'employeeId' | 'categoryId' | 'policyId' | 'source' | 'validFrom' | 'validTo'
>

export const outline = (rows: readonly PolicyAssignment[]): RowOutline[] =>
  rows.map(({ employeeId, categoryId, policyId, source, validFrom, validTo }) => ({
    employeeId,
    categoryId,
    policyId,
    source,
    validFrom,
    validTo,
  }))

export const rowsOf = (rows: readonly PolicyAssignment[], employeeId: string): RowOutline[] =>
  outline(rows.filter((row) => row.employeeId === employeeId))

export const changeOutline = (changes: Snapshot['changes'], employeeId?: string) =>
  changes
    .filter((change) => employeeId === undefined || change.employeeId === employeeId)
    .map(({ employeeId: id, categoryId, effectiveDate, before, after }) => ({
      employeeId: id,
      categoryId,
      effectiveDate,
      before,
      after,
    }))

export const sortedIds = (...ids: string[]): string[] =>
  ids.toSorted((a, b) => (a === b ? 0 : a < b ? -1 : 1))

/** No stored row ever starts after today (LLD invariant). */
export const expectNoRowAfterToday = (rows: readonly PolicyAssignment[], today = TODAY): void => {
  expect(rows.filter((row) => row.validFrom > today)).toEqual([])
}

/**
 * The C6 repeat: enqueue the same scope again and drain. Nothing may be written: same rows (ids,
 * ranges, reasons, updated_at) and no new change rows.
 */
export const expectRepeatWritesNothing = async (
  db: Db,
  fx: Fixtures,
  co: CompanyRef,
  scope: JobScope,
  recompute: ReturnType<typeof createRecompute>,
): Promise<void> => {
  const before = await snapshot(db, co.companyId)
  await fx.job(co, scope)
  expect(await recompute.drain()).toBeGreaterThan(0)
  const after = await snapshot(db, co.companyId)
  expect(after.rows).toEqual(before.rows)
  expect(after.changes).toEqual(before.changes)
}

/**
 * What the Step 5 write routes will do for an employee version change: supersede the current row and
 * insert its replacement in one go (constraints are deferred, so the order does not matter).
 */
export const replaceEmployeeVersion = async (
  db: Db,
  co: CompanyRef,
  versionId: string,
  changes: Partial<Omit<EmployeeVersion, 'id' | 'companyId' | 'employeeId'>>,
): Promise<string> => {
  const current = await getEmployeeVersionById(db, co.companyId, versionId)
  if (!current) throw new Error(`replaceEmployeeVersion: ${versionId} not found`)
  const { id: _id, companyId: _companyId, createdAt: _c, updatedAt: _u, ...rest } = current
  await supersedeEmployeeVersions(db, co.companyId, [versionId], START)
  const id = uuidv7()
  await insertEmployeeVersion(db, co.companyId, {
    ...rest,
    supersededAt: null,
    ...changes,
    id,
    recordedAt: START,
  })
  return id
}
