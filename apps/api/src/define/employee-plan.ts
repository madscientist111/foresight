import type {
  EmployeeAttributes,
  EmploymentType,
  PayType,
  PositionType,
  WorkMode,
} from '@foresight/contracts'
import { unprocessable } from '../api/errors.js'
import type { EmployeeSnapshot } from '../resolver/types.js'
import type { EmployeeTimeline, TimelineVersion } from '../derive/types.js'
import { addDays, inRange, type IsoDate } from '../lib/dates.js'
import {
  nextStartAfter,
  spliceRange,
  splicedChangedFrom,
  type DateRange,
  type SpliceResult,
} from './splice.js'

/**
 * The pure half of an employee write: what a version change or an offboarding does to the current
 * rows, expressed as a splice plus the row that goes in. Nothing here reads or writes; the write
 * service turns a plan into rows inside its transaction.
 */

// Every attribute a version pins. The enums are the contract's, so a stored row and a request body
// describe an employee the same way.
export type Attributes = {
  employmentType: EmploymentType
  payType: PayType
  country: string
  state: string | null
  departmentId: string
  workLocationId: string | null
  positionType: PositionType
  positionLevel: number
  workMode: WorkMode
  managerId: string | null
  hireDate: IsoDate
}

/** One current version row as the planner sees it: its attributes plus the range it is live for. */
export type VersionRow = Attributes & {
  id: string
  employeeId: string
  validFrom: IsoDate
  validTo: IsoDate | null
}

/** The version that goes in, with the range it covers. */
export type InsertedVersion = { range: DateRange; attributes: Attributes }

export const ATTRIBUTE_KEYS: readonly (keyof Attributes)[] = [
  'employmentType',
  'payType',
  'country',
  'state',
  'departmentId',
  'workLocationId',
  'positionType',
  'positionLevel',
  'workMode',
  'managerId',
  'hireDate',
]

// The hire date is the one attribute a caller may leave out: the server dates a hire from validFrom.
const REQUIRED_KEYS: readonly (keyof Attributes)[] = ATTRIBUTE_KEYS.filter(
  (key) => key !== 'hireDate',
)

// Code-unit order (never localeCompare) keeps every plan reproducible on any machine.
const compareStrings = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

const distinctSorted = (values: readonly string[]): string[] =>
  [...new Set(values)].toSorted(compareStrings)

const managersIn = (rows: readonly { managerId: string | null }[]): string[] =>
  distinctSorted(rows.flatMap((row) => (row.managerId === null ? [] : [row.managerId])))

export const attributesOf = (row: VersionRow): Attributes => ({
  employmentType: row.employmentType,
  payType: row.payType,
  country: row.country,
  state: row.state,
  departmentId: row.departmentId,
  workLocationId: row.workLocationId,
  positionType: row.positionType,
  positionLevel: row.positionLevel,
  workMode: row.workMode,
  managerId: row.managerId,
  hireDate: row.hireDate,
})

/** A hire sends a full set; the optional attributes default to empty and the date to validFrom. */
export const normalizeHireAttributes = (
  input: EmployeeAttributes,
  validFrom: IsoDate,
): Attributes => ({
  employmentType: input.employmentType,
  payType: input.payType,
  country: input.country,
  state: input.state ?? null,
  departmentId: input.departmentId,
  workLocationId: input.workLocationId ?? null,
  positionType: input.positionType,
  positionLevel: input.positionLevel,
  workMode: input.workMode,
  managerId: input.managerId ?? null,
  hireDate: input.hireDate ?? validFrom,
})

// A key that is present (even as null) wins; an absent one keeps what the previous version had.
const overlaid = (base: Attributes, patch: Partial<Attributes>): Attributes => ({
  employmentType: patch.employmentType ?? base.employmentType,
  payType: patch.payType ?? base.payType,
  country: patch.country ?? base.country,
  state: patch.state === undefined ? base.state : patch.state,
  departmentId: patch.departmentId ?? base.departmentId,
  workLocationId: patch.workLocationId === undefined ? base.workLocationId : patch.workLocationId,
  positionType: patch.positionType ?? base.positionType,
  positionLevel: patch.positionLevel ?? base.positionLevel,
  workMode: patch.workMode ?? base.workMode,
  managerId: patch.managerId === undefined ? base.managerId : patch.managerId,
  hireDate: patch.hireDate ?? base.hireDate,
})

const requiredAttribute = <K extends keyof Attributes>(
  patch: Partial<Attributes>,
  key: K,
): Attributes[K] => {
  const value = patch[key]
  if (value === undefined) throw new Error(`planVersionWrite: ${key} was not checked`)

  return value
}

// With no row to inherit from there is nothing to fill the rest from, so every attribute the caller
// left out is one field error, in the same shape the request validator uses.
const completeAttributesOf = (patch: Partial<Attributes>, validFrom: IsoDate): Attributes => {
  const missing = REQUIRED_KEYS.filter((key) => patch[key] === undefined)
  if (missing.length > 0) {
    throw unprocessable(
      'validation_error',
      'No version covers validFrom, so every attribute is required',
      missing.map((key) => ({
        path: `body.attributes.${key}`,
        message: 'Required',
      })),
    )
  }

  return {
    employmentType: requiredAttribute(patch, 'employmentType'),
    payType: requiredAttribute(patch, 'payType'),
    country: requiredAttribute(patch, 'country'),
    state: patch.state ?? null,
    departmentId: requiredAttribute(patch, 'departmentId'),
    workLocationId: patch.workLocationId ?? null,
    positionType: requiredAttribute(patch, 'positionType'),
    positionLevel: requiredAttribute(patch, 'positionLevel'),
    workMode: requiredAttribute(patch, 'workMode'),
    managerId: patch.managerId ?? null,
    hireDate: patch.hireDate ?? validFrom,
  }
}

const coveringRow = (rows: readonly VersionRow[], date: IsoDate): VersionRow | null =>
  rows.find((row) => inRange(date, row.validFrom, row.validTo)) ?? null

export type VersionPlan = {
  range: DateRange
  attributes: Attributes
  splice: SpliceResult<VersionRow>
  changedFrom: IsoDate
  managerIds: string[]
}

/**
 * A changed or corrected version. `change` starts on validFrom and runs until the next version
 * starts (or for ever); `correction` replaces everything from validFrom on, which is how a wrong
 * row is fixed without leaving a day of it behind.
 */
export const planVersionWrite = (
  current: readonly VersionRow[],
  input: {
    attributes: Partial<Attributes>
    validFrom: IsoDate
    validTo?: IsoDate | null
    mode: 'change' | 'correction'
  },
): VersionPlan => {
  const base = coveringRow(current, input.validFrom)
  const attributes =
    base === null
      ? completeAttributesOf(input.attributes, input.validFrom)
      : overlaid(attributesOf(base), input.attributes)

  const validTo =
    input.validTo !== undefined
      ? input.validTo
      : input.mode === 'correction'
        ? null
        : nextStartAfter(current, input.validFrom)

  const range = { validFrom: input.validFrom, validTo }
  const splice = spliceRange(current, range)
  const changed = splicedChangedFrom(splice, { ...range, content: attributes }, attributesOf)

  // The new row is always inserted, so the splice always reports a date to start from.
  if (changed === null) throw new Error('planVersionWrite produced no start date')

  return {
    range,
    attributes,
    splice,
    changedFrom: changed,
    managerIds: managersIn([...splice.supersede, attributes]),
  }
}

export type OffboardPlan = {
  end: IsoDate
  splice: SpliceResult<VersionRow>
  changedFrom: IsoDate
  managerIds: string[]
}

/**
 * An offboarding ends employment the day after `lastDay`: the covering version keeps the days up to
 * it, and any version that starts later is superseded. A last day no version covers is refused,
 * because there is nothing to end.
 */
export const planOffboard = (current: readonly VersionRow[], lastDay: IsoDate): OffboardPlan => {
  if (coveringRow(current, lastDay) === null) {
    throw unprocessable('not_employed', 'No version covers lastDay')
  }

  const end = addDays(lastDay, 1)
  const splice = spliceRange(current, { validFrom: end, validTo: null })
  const changed = splicedChangedFrom(splice, null, attributesOf)

  return {
    end,
    splice,
    // Nothing overlaps `end` when the version already ends there, and the person is still gone that
    // day, so that is where Recompute has to start.
    changedFrom: changed ?? end,
    managerIds: managersIn(splice.supersede),
  }
}

const versionOf = (
  snapshot: EmployeeSnapshot,
  versionId: string,
  range: DateRange,
): TimelineVersion => ({
  ...snapshot,
  versionId,
  validFrom: range.validFrom,
  validTo: range.validTo,
})

const byVersionStart = (a: TimelineVersion, b: TimelineVersion): number =>
  compareStrings(a.validFrom, b.validFrom) || compareStrings(a.versionId, b.versionId)

/**
 * The timeline a preview resolves against: the current one with the superseded rows taken out, the
 * head and tail pieces put in their place and, when there is one, the row the write would insert.
 * Memberships, overrides and reports are untouched by a version write.
 */
export const timelineAfter = (
  tl: EmployeeTimeline,
  splice: SpliceResult<VersionRow>,
  inserted: InsertedVersion | null,
): EmployeeTimeline => {
  const superseded = new Set(splice.supersede.map((row) => row.id))

  const pieces = splice.pieces.map((piece) =>
    versionOf(
      { employeeId: piece.source.employeeId, ...attributesOf(piece.source) },
      `${piece.source.id}:${piece.part}`,
      { validFrom: piece.validFrom, validTo: piece.validTo },
    ),
  )

  const created =
    inserted === null
      ? []
      : [versionOf({ employeeId: tl.employeeId, ...inserted.attributes }, 'new', inserted.range)]

  return {
    ...tl,
    versions: [
      ...tl.versions.filter((version) => !superseded.has(version.versionId)),
      ...pieces,
      ...created,
    ].toSorted(byVersionStart),
  }
}
