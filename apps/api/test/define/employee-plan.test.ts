import { describe, expect, it } from 'vitest'
import { AppError } from '../../src/api/errors.js'
import type { EmployeeTimeline } from '../../src/derive/types.js'
import {
  ATTRIBUTE_KEYS,
  attributesOf,
  normalizeHireAttributes,
  planOffboard,
  planVersionWrite,
  timelineAfter,
  type Attributes,
  type VersionRow,
} from '../../src/define/employee-plan.js'

const ENGINEERING = '0190a0b0-0000-7000-8000-00000000e001'
const SALES = '0190a0b0-0000-7000-8000-00000000e002'
const CARLOS = '0190a0b0-0000-7000-8000-00000000c001'
const RAJ = '0190a0b0-0000-7000-8000-00000000c002'
const PRIYA = '0190a0b0-0000-7000-8000-0000000000a1'

const base: Attributes = {
  employmentType: 'full_time',
  payType: 'salaried',
  country: 'US',
  state: 'CA',
  departmentId: ENGINEERING,
  workLocationId: null,
  positionType: 'ic',
  positionLevel: 60,
  workMode: 'hybrid',
  managerId: RAJ,
  hireDate: '2023-03-01',
}

// Priya-like history: Sales under Carlos, then Engineering under Raj, open-ended.
const rowA: VersionRow = {
  ...base,
  id: 'version-a',
  employeeId: PRIYA,
  validFrom: '2023-03-01',
  validTo: '2024-06-01',
  departmentId: SALES,
  managerId: CARLOS,
}

const rowB: VersionRow = {
  ...base,
  id: 'version-b',
  employeeId: PRIYA,
  validFrom: '2024-06-01',
  validTo: null,
  departmentId: ENGINEERING,
  managerId: RAJ,
}

const history = [rowA, rowB]

// The error a pure planner throws, so a test can read its code and field errors.
const errorFrom = (plan: () => unknown): AppError => {
  try {
    plan()
  } catch (err) {
    if (err instanceof AppError) return err
    throw err
  }

  throw new Error('the plan did not throw')
}

const snapshotOf = (row: VersionRow, versionId: string): EmployeeTimeline['versions'][number] => ({
  employeeId: row.employeeId,
  ...attributesOf(row),
  versionId,
  validFrom: row.validFrom,
  validTo: row.validTo,
})

// The timeline a preview starts from: the two stored versions plus a group, an override-free record
// and the report range that says this employee manages somebody.
const timeline = (): EmployeeTimeline => ({
  employeeId: PRIYA,
  versions: [snapshotOf(rowA, 'version-a'), snapshotOf(rowB, 'version-b')],
  memberships: [{ groupId: 'figma-beta', validFrom: '2024-12-07', validTo: null }],
  overrides: [],
  reportRanges: [{ validFrom: '2024-12-07', validTo: null }],
})

describe('attributesOf and normalizeHireAttributes', () => {
  it('picks exactly the attribute keys off a version row', () => {
    expect(Object.keys(attributesOf(rowB)).toSorted()).toEqual([...ATTRIBUTE_KEYS].toSorted())
    expect(attributesOf(rowB)).toEqual({
      employmentType: 'full_time',
      payType: 'salaried',
      country: 'US',
      state: 'CA',
      departmentId: ENGINEERING,
      workLocationId: null,
      positionType: 'ic',
      positionLevel: 60,
      workMode: 'hybrid',
      managerId: RAJ,
      hireDate: '2023-03-01',
    })
  })

  it('fills the optional attributes of a hire and dates it from validFrom', () => {
    expect(
      normalizeHireAttributes(
        {
          employmentType: 'part_time',
          payType: 'hourly',
          country: 'GB',
          departmentId: SALES,
          positionType: 'ic',
          positionLevel: 20,
          workMode: 'remote',
        },
        '2027-01-05',
      ),
    ).toEqual({
      employmentType: 'part_time',
      payType: 'hourly',
      country: 'GB',
      state: null,
      departmentId: SALES,
      workLocationId: null,
      positionType: 'ic',
      positionLevel: 20,
      workMode: 'remote',
      managerId: null,
      hireDate: '2027-01-05',
    })
  })

  it('keeps a hire date the caller stated', () => {
    const attributes = normalizeHireAttributes(
      {
        employmentType: 'full_time',
        payType: 'salaried',
        country: 'US',
        departmentId: ENGINEERING,
        positionType: 'ic',
        positionLevel: 50,
        workMode: 'office',
        hireDate: '2027-01-02',
      },
      '2027-01-05',
    )

    expect(attributes.hireDate).toBe('2027-01-02')
  })
})

describe('planVersionWrite', () => {
  it('changes an open version, keeping the days before it as a head row', () => {
    const plan = planVersionWrite(history, {
      attributes: { state: 'TX' },
      validFrom: '2026-07-01',
      mode: 'change',
    })

    expect(plan.range).toEqual({ validFrom: '2026-07-01', validTo: null })
    expect(plan.attributes).toEqual({ ...attributesOf(rowB), state: 'TX' })
    expect(plan.splice.supersede.map((row) => row.id)).toEqual([rowB.id])
    expect(plan.splice.pieces).toEqual([
      { source: rowB, part: 'head', validFrom: '2024-06-01', validTo: '2026-07-01' },
    ])
    expect(plan.changedFrom).toBe('2026-07-01')
    expect(plan.managerIds).toEqual([RAJ])
  })

  it('stops a change where the next version already starts', () => {
    const plan = planVersionWrite(history, {
      attributes: { departmentId: ENGINEERING },
      validFrom: '2024-01-01',
      mode: 'change',
    })

    expect(plan.range).toEqual({ validFrom: '2024-01-01', validTo: '2024-06-01' })
    expect(plan.attributes).toEqual({ ...attributesOf(rowA), departmentId: ENGINEERING })
    expect(plan.splice.supersede.map((row) => row.id)).toEqual([rowA.id])
    expect(plan.splice.pieces).toEqual([
      { source: rowA, part: 'head', validFrom: '2023-03-01', validTo: '2024-01-01' },
    ])
    expect(plan.changedFrom).toBe('2024-01-01')
  })

  it('replaces everything from validFrom on in a correction', () => {
    const plan = planVersionWrite(history, {
      attributes: { state: 'CA' },
      validFrom: '2024-01-01',
      mode: 'correction',
    })

    expect(plan.range).toEqual({ validFrom: '2024-01-01', validTo: null })
    expect(plan.splice.supersede.map((row) => row.id)).toEqual([rowA.id, rowB.id])
    expect(plan.splice.pieces).toEqual([
      { source: rowA, part: 'head', validFrom: '2023-03-01', validTo: '2024-01-01' },
    ])
    expect(plan.changedFrom).toBe('2024-01-01')
  })

  it('takes an explicit validTo and cuts a tail row behind it', () => {
    const plan = planVersionWrite(history, {
      attributes: { workMode: 'remote' },
      validFrom: '2026-07-01',
      validTo: '2026-10-01',
      mode: 'change',
    })

    expect(plan.range).toEqual({ validFrom: '2026-07-01', validTo: '2026-10-01' })
    expect(plan.splice.pieces.map((piece) => [piece.part, piece.validFrom, piece.validTo])).toEqual(
      [
        ['head', '2024-06-01', '2026-07-01'],
        ['tail', '2026-10-01', null],
      ],
    )
    // The change must still return to the old content after the tail starts.
    expect(plan.changedFrom).toBe('2026-07-01')
  })

  it('refuses a version outside every current row unless every attribute is given', () => {
    const error = errorFrom(() =>
      planVersionWrite(history, {
        attributes: {},
        validFrom: '2022-06-01',
        mode: 'change',
      }),
    )

    expect(error.status).toBe(422)
    expect(error.code).toBe('validation_error')
    expect(error.errors?.map((field) => field.path).toSorted()).toEqual(
      ATTRIBUTE_KEYS.filter((key) => key !== 'hireDate')
        .map((key) => `body.attributes.${key}`)
        .toSorted(),
    )
    expect(error.errors?.every((field) => field.message === 'Required')).toBe(true)
  })

  it('accepts a version outside every current row when every attribute is given', () => {
    const plan = planVersionWrite(history, {
      attributes: {
        employmentType: 'full_time',
        payType: 'salaried',
        country: 'US',
        state: null,
        departmentId: SALES,
        workLocationId: null,
        positionType: 'ic',
        positionLevel: 50,
        workMode: 'office',
        managerId: null,
      },
      validFrom: '2022-01-01',
      mode: 'change',
    })

    expect(plan.range).toEqual({ validFrom: '2022-01-01', validTo: '2023-03-01' })
    expect(plan.attributes).toEqual({
      ...base,
      state: null,
      departmentId: SALES,
      positionLevel: 50,
      workMode: 'office',
      managerId: null,
      hireDate: '2022-01-01',
    })
    expect(plan.splice.supersede).toEqual([])
    expect(plan.changedFrom).toBe('2022-01-01')
  })

  it('queues the managers of the old and the new rows', () => {
    const plan = planVersionWrite(history, {
      attributes: { managerId: CARLOS },
      validFrom: '2026-07-01',
      mode: 'change',
    })

    expect(plan.managerIds).toEqual([CARLOS, RAJ])
  })
})

describe('planOffboard', () => {
  it('ends the covering version the day after the last day', () => {
    const plan = planOffboard(history, '2026-12-31')

    expect(plan.end).toBe('2027-01-01')
    expect(plan.splice.supersede.map((row) => row.id)).toEqual([rowB.id])
    expect(plan.splice.pieces).toEqual([
      { source: rowB, part: 'head', validFrom: '2024-06-01', validTo: '2027-01-01' },
    ])
    expect(plan.changedFrom).toBe('2027-01-01')
    expect(plan.managerIds).toEqual([RAJ])
  })

  it('refuses a last day no version covers', () => {
    const error = errorFrom(() => planOffboard(history, '2023-01-01'))

    expect(error.status).toBe(422)
    expect(error.code).toBe('not_employed')
  })

  it('supersedes versions that start after the last day too', () => {
    const first: VersionRow = { ...rowB, id: 'version-b', validTo: '2026-01-01' }
    const later: VersionRow = {
      ...rowB,
      id: 'version-c',
      validFrom: '2026-01-01',
      managerId: CARLOS,
    }

    const plan = planOffboard([rowA, first, later], '2025-06-30')

    expect(plan.end).toBe('2025-07-01')
    expect(plan.splice.supersede.map((row) => row.id)).toEqual([first.id, later.id])
    expect(plan.splice.pieces).toEqual([
      { source: first, part: 'head', validFrom: '2024-06-01', validTo: '2025-07-01' },
    ])
    expect(plan.changedFrom).toBe('2025-07-01')
    expect(plan.managerIds).toEqual([CARLOS, RAJ])
  })

  it('reports the end date when the version already ends there', () => {
    const closed: VersionRow = { ...rowB, validTo: '2027-01-01' }

    const plan = planOffboard([closed], '2026-12-31')

    expect(plan.splice.supersede).toEqual([])
    expect(plan.splice.pieces).toEqual([])
    expect(plan.changedFrom).toBe('2027-01-01')
  })
})

describe('timelineAfter', () => {
  it('drops the superseded rows and adds the pieces and the new row', () => {
    const plan = planVersionWrite(history, {
      attributes: { state: 'TX' },
      validFrom: '2026-07-01',
      mode: 'change',
    })

    const after = timelineAfter(timeline(), plan.splice, {
      range: plan.range,
      attributes: plan.attributes,
    })

    expect(after.versions.map((v) => [v.versionId, v.validFrom, v.validTo, v.state])).toEqual([
      ['version-a', '2023-03-01', '2024-06-01', 'CA'],
      ['version-b:head', '2024-06-01', '2026-07-01', 'CA'],
      ['new', '2026-07-01', null, 'TX'],
    ])
    expect(after.versions.map((v) => v.employeeId)).toEqual([PRIYA, PRIYA, PRIYA])
  })

  it('leaves memberships, overrides and report ranges as they were', () => {
    const before = timeline()
    const plan = planOffboard(history, '2026-12-31')

    const after = timelineAfter(before, plan.splice, null)

    expect(after.employeeId).toBe(before.employeeId)
    expect(after.memberships).toEqual(before.memberships)
    expect(after.overrides).toEqual(before.overrides)
    expect(after.reportRanges).toEqual(before.reportRanges)
    expect(after.versions.map((v) => [v.versionId, v.validTo])).toEqual([
      ['version-a', '2024-06-01'],
      ['version-b:head', '2027-01-01'],
    ])
  })
})
