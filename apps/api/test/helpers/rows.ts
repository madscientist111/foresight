import { organization } from '../../src/db/schema/auth.js'
import type { Executor } from '../../src/db/types.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import {
  type Employee,
  type EmployeeVersion,
  type GroupMembership,
  type NewEmployee,
  type NewEmployeeVersion,
  type NewGroupMembership,
  type NewOverride,
  type NewRule,
  type NewRuleVersion,
  type Override,
  type Rule,
  type RuleVersion,
  employeeVersions,
  employees,
  groupMemberships,
  overrides,
  ruleVersions,
  rules,
} from '../../src/db/schema/inputs.js'
import {
  type NewPolicyAssignment,
  type PolicyAssignment,
  policyAssignments,
} from '../../src/db/schema/outputs.js'
import {
  type Category,
  type CategoryDefault,
  type Department,
  type Group,
  type NewCategory,
  type NewCategoryDefault,
  type NewDepartment,
  type NewGroup,
  type NewPolicy,
  type NewWorkLocation,
  type Policy,
  type WorkLocation,
  categories,
  categoryDefaults,
  departments,
  groups,
  policies,
  workLocations,
} from '../../src/db/schema/reference.js'
import {
  type NewRecomputeJob,
  type RecomputeJob,
  recomputeJobs,
} from '../../src/db/schema/system.js'

/** Fixed clock value for rows that need `recorded_at`; tests never read the wall clock. */
export const TEST_RECORDED_AT = new Date('2026-12-06T12:00:00Z')

/**
 * Every `company_id` column has a foreign key to `organization.id`, so each test company needs an
 * organization row before any of its rows go in. Returns the id it wrote under.
 */
export const insertCompanyRow = async (
  ex: Executor,
  companyId: string = uuidv7(),
): Promise<string> =>
  (
    await ex
      .insert(organization)
      .values({
        id: companyId,
        name: `Company ${companyId.slice(-6)}`,
        slug: `co-${companyId.replaceAll('-', '')}`,
        timezone: 'America/Los_Angeles',
        createdAt: TEST_RECORDED_AT,
        updatedAt: TEST_RECORDED_AT,
      })
      .returning()
  )[0]!.id

export const insertDepartmentRow = async (
  ex: Executor,
  companyId: string,
  over: Partial<NewDepartment> = {},
): Promise<Department> =>
  (
    await ex
      .insert(departments)
      .values({ id: uuidv7(), companyId, name: `Dept ${uuidv7()}`, ...over })
      .returning()
  )[0]!

export const insertWorkLocationRow = async (
  ex: Executor,
  companyId: string,
  over: Partial<NewWorkLocation> = {},
): Promise<WorkLocation> =>
  (
    await ex
      .insert(workLocations)
      .values({ id: uuidv7(), companyId, name: `Office ${uuidv7()}`, country: 'US', ...over })
      .returning()
  )[0]!

export const insertGroupRow = async (
  ex: Executor,
  companyId: string,
  over: Partial<NewGroup> = {},
): Promise<Group> =>
  (
    await ex
      .insert(groups)
      .values({ id: uuidv7(), companyId, name: `Group ${uuidv7()}`, ...over })
      .returning()
  )[0]!

export const insertCategoryRow = async (
  ex: Executor,
  companyId: string,
  over: Partial<NewCategory> = {},
): Promise<Category> =>
  (
    await ex
      .insert(categories)
      .values({
        id: uuidv7(),
        companyId,
        key: `key_${uuidv7()}`,
        name: `Category ${uuidv7()}`,
        cardinality: 'one',
        ...over,
      })
      .returning()
  )[0]!

export const insertPolicyRow = async (
  ex: Executor,
  companyId: string,
  categoryId: string,
  over: Partial<NewPolicy> = {},
): Promise<Policy> =>
  (
    await ex
      .insert(policies)
      .values({ id: uuidv7(), companyId, categoryId, name: `Policy ${uuidv7()}`, ...over })
      .returning()
  )[0]!

export const insertCategoryDefaultRow = async (
  ex: Executor,
  companyId: string,
  keys: { categoryId: string; policyId: string },
  over: Partial<NewCategoryDefault> = {},
): Promise<CategoryDefault> =>
  (
    await ex
      .insert(categoryDefaults)
      .values({
        id: uuidv7(),
        companyId,
        categoryId: keys.categoryId,
        policyId: keys.policyId,
        validFrom: '2020-01-01',
        recordedAt: TEST_RECORDED_AT,
        ...over,
      })
      .returning()
  )[0]!

export const insertEmployeeRow = async (
  ex: Executor,
  companyId: string,
  over: Partial<NewEmployee> = {},
): Promise<Employee> => {
  const key = uuidv7()
  return (
    await ex
      .insert(employees)
      .values({
        id: key,
        companyId,
        fullName: `Employee ${key}`,
        email: `employee-${key}@example.com`,
        ...over,
      })
      .returning()
  )[0]!
}

export const insertEmployeeVersionRow = async (
  ex: Executor,
  companyId: string,
  keys: { employeeId: string; departmentId: string },
  over: Partial<NewEmployeeVersion> = {},
): Promise<EmployeeVersion> =>
  (
    await ex
      .insert(employeeVersions)
      .values({
        id: uuidv7(),
        companyId,
        employeeId: keys.employeeId,
        departmentId: keys.departmentId,
        employmentType: 'full_time',
        payType: 'salaried',
        country: 'US',
        state: 'CA',
        positionType: 'ic',
        positionLevel: 50,
        workMode: 'office',
        hireDate: '2024-01-01',
        validFrom: '2024-01-01',
        validTo: null,
        recordedAt: TEST_RECORDED_AT,
        ...over,
      })
      .returning()
  )[0]!

export const insertGroupMembershipRow = async (
  ex: Executor,
  companyId: string,
  keys: { groupId: string; employeeId: string },
  over: Partial<NewGroupMembership> = {},
): Promise<GroupMembership> =>
  (
    await ex
      .insert(groupMemberships)
      .values({
        id: uuidv7(),
        companyId,
        groupId: keys.groupId,
        employeeId: keys.employeeId,
        validFrom: '2024-01-01',
        validTo: null,
        recordedAt: TEST_RECORDED_AT,
        ...over,
      })
      .returning()
  )[0]!

export const insertRuleRow = async (
  ex: Executor,
  companyId: string,
  over: Partial<NewRule> = {},
): Promise<Rule> =>
  (
    await ex
      .insert(rules)
      .values({ id: uuidv7(), companyId, name: `Rule ${uuidv7()}`, ...over })
      .returning()
  )[0]!

export const insertRuleVersionRow = async (
  ex: Executor,
  companyId: string,
  ruleId: string,
  over: Partial<NewRuleVersion> = {},
): Promise<RuleVersion> =>
  (
    await ex
      .insert(ruleVersions)
      .values({
        id: uuidv7(),
        companyId,
        ruleId,
        version: 1,
        validFrom: '2020-01-01',
        validTo: null,
        recordedAt: TEST_RECORDED_AT,
        ...over,
      })
      .returning()
  )[0]!

export const insertOverrideRow = async (
  ex: Executor,
  companyId: string,
  keys: { employeeId: string; policyId: string; categoryId: string; single: boolean },
  over: Partial<NewOverride> = {},
): Promise<Override> =>
  (
    await ex
      .insert(overrides)
      .values({
        id: uuidv7(),
        companyId,
        employeeId: keys.employeeId,
        policyId: keys.policyId,
        categoryId: keys.categoryId,
        single: keys.single,
        kind: 'pin',
        reason: 'test',
        validFrom: '2024-01-01',
        validTo: null,
        recordedAt: TEST_RECORDED_AT,
        ...over,
      })
      .returning()
  )[0]!

export const insertPolicyAssignmentRow = async (
  ex: Executor,
  companyId: string,
  keys: { employeeId: string; policyId: string; categoryId: string; single: boolean },
  over: Partial<NewPolicyAssignment> = {},
): Promise<PolicyAssignment> =>
  (
    await ex
      .insert(policyAssignments)
      .values({
        id: uuidv7(),
        companyId,
        employeeId: keys.employeeId,
        policyId: keys.policyId,
        categoryId: keys.categoryId,
        single: keys.single,
        validFrom: '2024-01-01',
        validTo: null,
        source: 'rule',
        reason: {},
        ...over,
      })
      .returning()
  )[0]!

export const insertRecomputeJobRow = async (
  ex: Executor,
  companyId: string,
  over: Partial<NewRecomputeJob> = {},
): Promise<RecomputeJob> =>
  (
    await ex
      .insert(recomputeJobs)
      .values({
        id: uuidv7(),
        companyId,
        scope: {},
        status: 'queued',
        runAfter: TEST_RECORDED_AT,
        ...over,
      })
      .returning()
  )[0]!
