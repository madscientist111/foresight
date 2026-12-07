import type {
  CreateEmployeeBody,
  CreateEmployeeResponse,
  EmployeePreviewBody,
  EmployeePreviewResponse,
  FieldError,
  OffboardBody,
  OffboardPreviewBody,
  OffboardPreviewResponse,
  OffboardResponse,
  VersionPreviewBody,
  VersionPreviewResponse,
  VersionWriteBody,
  VersionWriteResponse,
} from '@foresight/contracts'
import { withDbErrors } from '../api/db-errors.js'
import { conflict, unprocessable, type AppError } from '../api/errors.js'
import type { Db } from '../db/client.js'
import type { listCurrentDefaults } from '../db/queries/category_defaults.queries.js'
import type { getDepartmentById } from '../db/queries/departments.queries.js'
import type {
  insertEmployeeVersion,
  listCurrentVersionsForEmployee,
  supersedeEmployeeVersions,
} from '../db/queries/employee_versions.queries.js'
import type { getEmployeeById, insertEmployee } from '../db/queries/employees.queries.js'
import type { listCurrentMembershipsForEmployee } from '../db/queries/group_memberships.queries.js'
import type { listCurrentOverridesForEmployee } from '../db/queries/overrides.queries.js'
import type { listCurrentRuleVersionsWithNames } from '../db/queries/rule_versions.queries.js'
import type { getWorkLocationById } from '../db/queries/work_locations.queries.js'
import type { Employee, EmployeeVersion } from '../db/schema/index.js'
import { inTransaction } from '../db/tx.js'
import type { Executor } from '../db/types.js'
import { resolveAt } from '../derive/build.js'
import { diffTimelines } from '../derive/diff.js'
import type { Derive } from '../derive/load.js'
import type { EmployeeTimeline } from '../derive/types.js'
import type { Clock } from '../lib/clock.js'
import { inRange, maxDate, type IsoDate } from '../lib/dates.js'
import { uuidv7 } from '../lib/uuid.js'
import { jobFrom } from './changed-from.js'
import {
  attributesOf,
  normalizeHireAttributes,
  planOffboard,
  planVersionWrite,
  timelineAfter,
  type Attributes,
  type VersionRow,
} from './employee-plan.js'
import { toEmployeeVersion } from './employee-read.service.js'
import { fingerprint, type FingerprintRow } from './fingerprint.js'
import { empJob, type JobRequest } from './jobs.js'
import type { RecordChange } from './record-change.js'
import type { DateRange, SpliceResult } from './splice.js'

export type EmployeeWriteDeps = {
  db: Db
  clock: Clock
  derive: Derive
  recordChange: RecordChange
  employeeQueries: {
    getEmployeeById: typeof getEmployeeById
    insertEmployee: typeof insertEmployee
  }
  employeeVersionQueries: {
    listCurrentVersionsForEmployee: typeof listCurrentVersionsForEmployee
    insertEmployeeVersion: typeof insertEmployeeVersion
    supersedeEmployeeVersions: typeof supersedeEmployeeVersions
  }
  membershipQueries: {
    listCurrentMembershipsForEmployee: typeof listCurrentMembershipsForEmployee
  }
  overrideQueries: {
    listCurrentOverridesForEmployee: typeof listCurrentOverridesForEmployee
  }
  ruleVersionQueries: {
    listCurrentRuleVersionsWithNames: typeof listCurrentRuleVersionsWithNames
  }
  categoryDefaultQueries: {
    listCurrentDefaults: typeof listCurrentDefaults
  }
  departmentQueries: {
    getDepartmentById: typeof getDepartmentById
  }
  workLocationQueries: {
    getWorkLocationById: typeof getWorkLocationById
  }
}

/** Who gets the credit for a write in the audit trail. */
export type EmployeeActor = { id: string }

/** The ids a request body names that have to be rows of the caller's company. */
export type AttributeReferences = {
  departmentId?: string | null
  workLocationId?: string | null
  managerId?: string | null
}

type InsertVersionSpec = {
  employeeId: string
  attributes: Attributes
  range: DateRange
  actor: EmployeeActor
  now: Date
}

// A preview resolves a hire nobody has stored yet under a fixed placeholder id; only a manager_id
// rule could compare it, and a fresh id never matches an existing manager.
const NEW_EMPLOYEE_ID = '01938a5c-0000-7000-8000-000000000000'

const signedBody = (body: object): Record<string, unknown> => ({ ...body })

const rowsOf = (
  table: string,
  rows: readonly { id: string; recordedAt: Date; supersededAt: Date | null }[],
): FingerprintRow[] =>
  rows.map((row) => ({
    table,
    id: row.id,
    recordedAt: row.recordedAt,
    supersededAt: row.supersededAt,
  }))

const versionRowOf = (row: EmployeeVersion): VersionRow => ({
  ...attributesOf(row),
  id: row.id,
  employeeId: row.employeeId,
  validFrom: row.validFrom,
  validTo: row.validTo,
})

// The audit keeps the rows as they were stored, so `knownAt` reads can still explain them.
const supersededRowsOf = (
  stored: readonly EmployeeVersion[],
  splice: SpliceResult<VersionRow>,
): EmployeeVersion[] => {
  const superseded = new Set(splice.supersede.map((row) => row.id))

  return stored.filter((row) => superseded.has(row.id))
}

// Nobody hired yet: one version, no memberships, no overrides, no reports.
const hireTimeline = (attributes: Attributes, validFrom: IsoDate): EmployeeTimeline => ({
  employeeId: NEW_EMPLOYEE_ID,
  versions: [
    { employeeId: NEW_EMPLOYEE_ID, ...attributes, versionId: 'new', validFrom, validTo: null },
  ],
  memberships: [],
  overrides: [],
  reportRanges: [],
})

const firstJobOf = (jobIds: readonly string[]): string => {
  const [jobId] = jobIds
  if (jobId === undefined) throw new Error('an employee write queued no job')

  return jobId
}

const managerCycleError = (): AppError =>
  unprocessable('manager_cycle', 'The manager chain loops back to this employee', [
    { path: 'body.attributes.managerId', message: 'The manager chain loops back to this employee' },
  ])

const stalePreviewError = (): AppError =>
  conflict(
    'stale_preview',
    'an input changed since the preview: preview again and send its fingerprint',
  )

/**
 * Employee writes: the hire, a version changed or corrected, and offboarding. Every write supersedes
 * the rows it replaces instead of editing them, recomputes the preview's fingerprint inside its
 * transaction (a mismatch is a 409, never a silent overwrite) and queues `emp:` recomputes for the
 * employee and for every manager whose `manages_anyone` can flip.
 */
export const createEmployeeWriteService = (deps: EmployeeWriteDeps) => {
  const { db, clock } = deps

  const getEmployee = (companyId: string, id: string): Promise<Employee | undefined> =>
    deps.employeeQueries.getEmployeeById(db, companyId, id)

  const currentRows = async (
    ex: Executor,
    companyId: string,
    employeeId: string,
  ): Promise<VersionRow[]> => (await storedRows(ex, companyId, employeeId)).map(versionRowOf)

  const storedRows = (ex: Executor, companyId: string, employeeId: string) =>
    deps.employeeVersionQueries.listCurrentVersionsForEmployee(ex, companyId, employeeId)

  // The hire preview signs every current rule version and category default: those are the inputs
  // that can change what a new hire would get before the hire is saved.
  const hireInputRows = async (ex: Executor, companyId: string): Promise<FingerprintRow[]> => {
    const [ruleVersions, defaults] = await Promise.all([
      deps.ruleVersionQueries.listCurrentRuleVersionsWithNames(ex, companyId),
      deps.categoryDefaultQueries.listCurrentDefaults(ex, companyId),
    ])

    return [...rowsOf('rule_versions', ruleVersions), ...rowsOf('category_defaults', defaults)]
  }

  // A version write signs the employee's own inputs: their versions, memberships and overrides.
  const employeeInputRows = async (
    ex: Executor,
    companyId: string,
    employeeId: string,
  ): Promise<FingerprintRow[]> => {
    const [versions, memberships, overrides] = await Promise.all([
      deps.employeeVersionQueries.listCurrentVersionsForEmployee(ex, companyId, employeeId),
      deps.membershipQueries.listCurrentMembershipsForEmployee(ex, companyId, employeeId),
      deps.overrideQueries.listCurrentOverridesForEmployee(ex, companyId, employeeId),
    ])

    return [
      ...rowsOf('employee_versions', versions),
      ...rowsOf('group_memberships', memberships),
      ...rowsOf('overrides', overrides),
    ]
  }

  const hireFingerprint = async (
    ex: Executor,
    companyId: string,
    attributes: Attributes,
    validFrom: IsoDate,
  ): Promise<string> =>
    fingerprint(signedBody({ attributes, validFrom }), await hireInputRows(ex, companyId))

  const employeeFingerprint = async (
    ex: Executor,
    companyId: string,
    employeeId: string,
    body: object,
  ): Promise<string> =>
    fingerprint(signedBody(body), await employeeInputRows(ex, companyId, employeeId))

  const insertVersion = (
    ex: Executor,
    companyId: string,
    spec: InsertVersionSpec,
  ): Promise<EmployeeVersion> =>
    deps.employeeVersionQueries.insertEmployeeVersion(ex, companyId, {
      id: uuidv7(),
      employeeId: spec.employeeId,
      validFrom: spec.range.validFrom,
      validTo: spec.range.validTo,
      ...spec.attributes,
      recordedAt: spec.now,
      supersededAt: null,
      recordedBy: spec.actor.id,
      createdAt: spec.now,
      updatedAt: spec.now,
    })

  // The days outside a new range stay as fresh head and tail rows that copy the old content.
  const replaceSpliced = async (
    tx: Executor,
    input: {
      companyId: string
      actor: EmployeeActor
      splice: SpliceResult<VersionRow>
      now: Date
    },
  ): Promise<EmployeeVersion[]> => {
    await deps.employeeVersionQueries.supersedeEmployeeVersions(
      tx,
      input.companyId,
      input.splice.supersede.map((row) => row.id),
      input.now,
    )

    const pieces: EmployeeVersion[] = []
    for (const piece of input.splice.pieces) {
      pieces.push(
        await insertVersion(tx, input.companyId, {
          employeeId: piece.source.employeeId,
          attributes: attributesOf(piece.source),
          range: { validFrom: piece.validFrom, validTo: piece.validTo },
          actor: input.actor,
          now: input.now,
        }),
      )
    }

    return pieces
  }

  const referenceErrors = async (
    companyId: string,
    attributes: AttributeReferences,
  ): Promise<FieldError[]> => {
    const errors: FieldError[] = []

    if (attributes.departmentId !== undefined && attributes.departmentId !== null) {
      const department = await deps.departmentQueries.getDepartmentById(
        db,
        companyId,
        attributes.departmentId,
      )
      if (department === undefined) {
        errors.push({
          path: 'body.attributes.departmentId',
          message: 'No department with that id in your company',
        })
      }
    }

    if (attributes.workLocationId !== undefined && attributes.workLocationId !== null) {
      const workLocation = await deps.workLocationQueries.getWorkLocationById(
        db,
        companyId,
        attributes.workLocationId,
      )
      if (workLocation === undefined) {
        errors.push({
          path: 'body.attributes.workLocationId',
          message: 'No work location with that id in your company',
        })
      }
    }

    if (attributes.managerId !== undefined && attributes.managerId !== null) {
      const manager = await deps.employeeQueries.getEmployeeById(
        db,
        companyId,
        attributes.managerId,
      )
      if (manager === undefined) {
        errors.push({
          path: 'body.attributes.managerId',
          message: 'No employee with that id in your company',
        })
      }
    }

    return errors
  }

  const previewHire = async (input: {
    companyId: string
    body: EmployeePreviewBody
  }): Promise<EmployeePreviewResponse> => {
    const { companyId, body } = input
    const attributes = normalizeHireAttributes(body.attributes, body.validFrom)

    const [context, rows] = await Promise.all([
      deps.derive.loadCompanyContext(db, companyId),
      hireInputRows(db, companyId),
    ])

    return {
      date: body.validFrom,
      categories: resolveAt(context, hireTimeline(attributes, body.validFrom), body.validFrom),
      fingerprint: fingerprint(signedBody({ attributes, validFrom: body.validFrom }), rows),
    }
  }

  const createEmployee = async (input: {
    companyId: string
    actor: EmployeeActor
    body: CreateEmployeeBody
  }): Promise<CreateEmployeeResponse> => {
    const { companyId, actor, body } = input
    const attributes = normalizeHireAttributes(body.attributes, body.validFrom)

    return withDbErrors(() =>
      inTransaction(db, async (tx) => {
        const now = clock.now()
        const today = clock.today()

        const expected = await hireFingerprint(tx, companyId, attributes, body.validFrom)
        if (expected !== body.fingerprint) throw stalePreviewError()

        const employee = await deps.employeeQueries.insertEmployee(tx, companyId, {
          id: uuidv7(),
          userId: null,
          fullName: body.fullName,
          email: body.email,
          createdAt: now,
          updatedAt: now,
        })

        const version = await insertVersion(tx, companyId, {
          employeeId: employee.id,
          attributes,
          range: { validFrom: body.validFrom, validTo: null },
          actor,
          now,
        })

        const from = jobFrom([body.validFrom], today)
        const jobs: JobRequest[] = [empJob(employee.id, from)]
        if (attributes.managerId !== null) jobs.push(empJob(attributes.managerId, from))

        // The employee's own job is queued first, so it is the first id recordChange hands back.
        const { jobIds } = await deps.recordChange(tx, companyId, {
          actor,
          entityType: 'employee',
          entityId: employee.id,
          action: 'employee.created',
          before: null,
          after: {
            employee: { id: employee.id, fullName: employee.fullName, email: employee.email },
            version: toEmployeeVersion(version),
          },
          jobs,
          now,
        })

        return {
          employee: { id: employee.id, fullName: employee.fullName, email: employee.email },
          version: toEmployeeVersion(version),
          jobId: firstJobOf(jobIds),
        }
      }),
    )
  }

  const previewVersion = async (input: {
    companyId: string
    employee: Employee
    body: VersionPreviewBody
  }): Promise<VersionPreviewResponse> => {
    const { companyId, employee, body } = input
    const plan = planVersionWrite(await currentRows(db, companyId, employee.id), body)

    const [context, before, rows] = await Promise.all([
      deps.derive.loadCompanyContext(db, companyId),
      deps.derive.loadEmployeeTimeline(db, companyId, employee.id),
      employeeInputRows(db, companyId, employee.id),
    ])
    const after = timelineAfter(before, plan.splice, {
      range: plan.range,
      attributes: plan.attributes,
    })

    return {
      changes: diffTimelines(
        context,
        before,
        after,
        plan.changedFrom,
        maxDate(clock.today(), body.validFrom),
      ),
      fingerprint: fingerprint(signedBody(body), rows),
    }
  }

  const writeVersion = async (input: {
    companyId: string
    actor: EmployeeActor
    employee: Employee
    body: VersionWriteBody
  }): Promise<VersionWriteResponse> => {
    const { companyId, actor, employee, body } = input

    return withDbErrors(() =>
      inTransaction(db, async (tx) => {
        const now = clock.now()
        const today = clock.today()

        const expected = await employeeFingerprint(tx, companyId, employee.id, body)
        if (expected !== body.fingerprint) throw stalePreviewError()

        const stored = await storedRows(tx, companyId, employee.id)
        const plan = planVersionWrite(stored.map(versionRowOf), body)
        const pieces = await replaceSpliced(tx, {
          companyId,
          actor,
          splice: plan.splice,
          now,
        })
        const version = await insertVersion(tx, companyId, {
          employeeId: employee.id,
          attributes: plan.attributes,
          range: plan.range,
          actor,
          now,
        })

        const from = jobFrom([plan.changedFrom], today)
        const jobs: JobRequest[] = [
          empJob(employee.id, from),
          ...plan.managerIds.map((managerId) => empJob(managerId, from)),
        ]

        const { jobIds } = await deps.recordChange(tx, companyId, {
          actor,
          entityType: 'employee',
          entityId: employee.id,
          action:
            body.mode === 'correction' ? 'employee.version_corrected' : 'employee.version_changed',
          before: { versions: supersededRowsOf(stored, plan.splice).map(toEmployeeVersion) },
          after: { versions: [...pieces, version].map(toEmployeeVersion) },
          jobs,
          now,
        })

        return { version: toEmployeeVersion(version), jobId: firstJobOf(jobIds) }
      }),
    )
  }

  const previewOffboard = async (input: {
    companyId: string
    employee: Employee
    body: OffboardPreviewBody
  }): Promise<OffboardPreviewResponse> => {
    const { companyId, employee, body } = input
    const plan = planOffboard(await currentRows(db, companyId, employee.id), body.lastDay)

    const [context, before, rows] = await Promise.all([
      deps.derive.loadCompanyContext(db, companyId),
      deps.derive.loadEmployeeTimeline(db, companyId, employee.id),
      employeeInputRows(db, companyId, employee.id),
    ])
    const after = timelineAfter(before, plan.splice, null)

    return {
      changes: diffTimelines(
        context,
        before,
        after,
        plan.changedFrom,
        maxDate(clock.today(), plan.end),
      ),
      fingerprint: fingerprint(signedBody(body), rows),
    }
  }

  const offboard = async (input: {
    companyId: string
    actor: EmployeeActor
    employee: Employee
    body: OffboardBody
  }): Promise<OffboardResponse> => {
    const { companyId, actor, employee, body } = input

    return withDbErrors(() =>
      inTransaction(db, async (tx) => {
        const now = clock.now()
        const today = clock.today()

        const expected = await employeeFingerprint(tx, companyId, employee.id, body)
        if (expected !== body.fingerprint) throw stalePreviewError()

        const stored = await storedRows(tx, companyId, employee.id)
        const plan = planOffboard(stored.map(versionRowOf), body.lastDay)
        const pieces = await replaceSpliced(tx, { companyId, actor, splice: plan.splice, now })

        const from = jobFrom([plan.changedFrom], today)
        const jobs: JobRequest[] = [
          empJob(employee.id, from),
          ...plan.managerIds.map((managerId) => empJob(managerId, from)),
        ]

        const { jobIds } = await deps.recordChange(tx, companyId, {
          actor,
          entityType: 'employee',
          entityId: employee.id,
          action: 'employee.offboarded',
          before: { versions: supersededRowsOf(stored, plan.splice).map(toEmployeeVersion) },
          after: { versions: pieces.map(toEmployeeVersion) },
          jobs,
          now,
        })

        return { jobId: firstJobOf(jobIds) }
      }),
    )
  }

  /**
   * An id in the body must name a row of the caller's company: the foreign key alone would accept
   * another company's row. Archived reference rows still exist, so archiving is not checked here.
   */
  const assertKnownReferences = async (
    companyId: string,
    attributes: AttributeReferences,
  ): Promise<void> => {
    const errors = await referenceErrors(companyId, attributes)
    if (errors.length > 0) {
      throw unprocessable(
        'unknown_reference',
        'An id in the body is not a row of your company',
        errors,
      )
    }
  }

  /**
   * Nobody may manage themselves, directly or up the chain on `date`. The walk stops at a manager
   * with no version that day and at any id it has already seen, so existing corrupt data cannot
   * make it loop.
   */
  const assertNoManagerCycle = async (input: {
    companyId: string
    employeeId: string | null
    managerId: string | null
    date: IsoDate
  }): Promise<void> => {
    const { companyId, employeeId, managerId, date } = input
    if (managerId === null) return
    if (managerId === employeeId) throw managerCycleError()

    const visited = new Set<string>()
    let current: string | null = managerId

    while (current !== null && !visited.has(current)) {
      visited.add(current)
      const versions = await deps.employeeVersionQueries.listCurrentVersionsForEmployee(
        db,
        companyId,
        current,
      )
      const version = versions.find((row) => inRange(date, row.validFrom, row.validTo))
      if (version === undefined) return
      if (employeeId !== null && version.managerId === employeeId) throw managerCycleError()
      current = version.managerId
    }
  }

  /** Offboarding a last day no version covers is a 422 before the controller builds anything. */
  const assertOffboardable = async (
    companyId: string,
    employeeId: string,
    lastDay: IsoDate,
  ): Promise<void> => {
    const rows = await currentRows(db, companyId, employeeId)
    planOffboard(rows, lastDay)
  }

  return {
    getEmployee,
    previewHire,
    createEmployee,
    previewVersion,
    writeVersion,
    previewOffboard,
    offboard,
    assertKnownReferences,
    assertNoManagerCycle,
    assertOffboardable,
  }
}

export type EmployeeWriteService = ReturnType<typeof createEmployeeWriteService>
