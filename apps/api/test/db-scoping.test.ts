import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DbHandle } from '../src/db/client.js'
import { getDepartmentById } from '../src/db/queries/departments.queries.js'
import { getEmployeeById } from '../src/db/queries/employees.queries.js'
import { getOverrideById } from '../src/db/queries/overrides.queries.js'
import { createTestDb } from './helpers/db.js'
import {
  insertCategoryRow,
  insertCompanyRow,
  insertDepartmentRow,
  insertEmployeeRow,
  insertOverrideRow,
  insertPolicyRow,
} from './helpers/rows.js'

describe('query modules scope reads by company', () => {
  let handle: DbHandle

  beforeAll(async () => {
    handle = await createTestDb()
  })

  afterAll(async () => {
    await handle.close()
  })

  it('reads a department only in its own company', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const otherCompanyId = await insertCompanyRow(handle.db)
    const department = await insertDepartmentRow(handle.db, companyId)

    const found = await getDepartmentById(handle.db, companyId, department.id)
    expect(found?.id).toBe(department.id)
    expect(await getDepartmentById(handle.db, otherCompanyId, department.id)).toBeUndefined()
  })

  it('reads an employee only in its own company', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const otherCompanyId = await insertCompanyRow(handle.db)
    const employee = await insertEmployeeRow(handle.db, companyId)

    const found = await getEmployeeById(handle.db, companyId, employee.id)
    expect(found?.id).toBe(employee.id)
    expect(await getEmployeeById(handle.db, otherCompanyId, employee.id)).toBeUndefined()
  })

  it('reads an override only in its own company', async () => {
    const companyId = await insertCompanyRow(handle.db)
    const otherCompanyId = await insertCompanyRow(handle.db)
    const category = await insertCategoryRow(handle.db, companyId)
    const policy = await insertPolicyRow(handle.db, companyId, category.id)
    const employee = await insertEmployeeRow(handle.db, companyId)
    const override = await insertOverrideRow(handle.db, companyId, {
      employeeId: employee.id,
      policyId: policy.id,
      categoryId: category.id,
      single: true,
    })

    const found = await getOverrideById(handle.db, companyId, override.id)
    expect(found?.id).toBe(override.id)
    expect(await getOverrideById(handle.db, otherCompanyId, override.id)).toBeUndefined()
  })
})
