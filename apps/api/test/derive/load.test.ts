import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DbHandle } from '../../src/db/client.js'
import { supersedeCategoryDefaults } from '../../src/db/queries/category_defaults.queries.js'
import {
  insertEmployeeVersion,
  supersedeEmployeeVersions,
} from '../../src/db/queries/employee_versions.queries.js'
import { supersedeGroupMemberships } from '../../src/db/queries/group_memberships.queries.js'
import { supersedeOverrides } from '../../src/db/queries/overrides.queries.js'
import { insertRuleConditionGroup } from '../../src/db/queries/rule_condition_groups.queries.js'
import { insertRuleCondition } from '../../src/db/queries/rule_conditions.queries.js'
import { supersedeRuleVersions } from '../../src/db/queries/rule_versions.queries.js'
import { buildInput } from '../../src/derive/build.js'
import { createDerive, deriveQueries, type DeriveQueries } from '../../src/derive/load.js'
import type { CompanyContext, EmployeeTimeline } from '../../src/derive/types.js'
import { uuidv7 } from '../../src/lib/uuid.js'
import type { RuleVersion } from '../../src/resolver/types.js'
import {
  createFixtures,
  type Builders,
  type CompanyRef,
  type ConditionSpec,
} from '../fixtures/index.js'
import { createTestDb } from '../helpers/db.js'

const compare = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)

// The contract fixes the contents of a rule version, not the order of the company's rule versions,
// so the test sorts both sides by the id columns the query orders on.
const byRuleAndDate = (a: RuleVersion, b: RuleVersion): number =>
  compare(a.ruleId, b.ruleId) || compare(a.validFrom, b.validFrom)

const sortRuleVersions = (versions: readonly RuleVersion[]): RuleVersion[] =>
  versions.toSorted(byRuleAndDate)

const byPolicyId = (a: { policyId: string }, b: { policyId: string }): number =>
  compare(a.policyId, b.policyId)

const emptyTimeline = (employeeId: string): EmployeeTimeline => ({
  employeeId,
  versions: [],
  memberships: [],
  overrides: [],
  reportRanges: [],
})

// Wraps every query so a loader that loops over employees instead of batching is visible as a count.
const countingQueries = (queries: DeriveQueries) => {
  let calls = 0
  const count =
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      calls += 1
      return fn(...args)
    }

  return {
    queries: {
      listCategories: count(queries.listCategories),
      listCurrentDefaults: count(queries.listCurrentDefaults),
      listCurrentRuleVersionsWithNames: count(queries.listCurrentRuleVersionsWithNames),
      listPoliciesForCurrentRuleVersions: count(queries.listPoliciesForCurrentRuleVersions),
      listGroupsForCurrentRuleVersions: count(queries.listGroupsForCurrentRuleVersions),
      listConditionsForCurrentRuleVersions: count(queries.listConditionsForCurrentRuleVersions),
      listCurrentVersionsForEmployees: count(queries.listCurrentVersionsForEmployees),
      listCurrentReportRangesForManagers: count(queries.listCurrentReportRangesForManagers),
      listCurrentMembershipsForEmployees: count(queries.listCurrentMembershipsForEmployees),
      listCurrentOverridesForEmployees: count(queries.listCurrentOverridesForEmployees),
    } satisfies DeriveQueries,
    calls: () => calls,
    reset: () => {
      calls = 0
    },
  }
}

describe('derive loaders', () => {
  let handle: DbHandle
  let fx: Builders
  const derive = createDerive({ queries: deriveQueries })

  // The builders number include and exclude groups independently, both starting at position 0.
  // The contract does not say how the loader interleaves the two kinds, so tests that need both
  // write the exclude group with its own position instead of relying on that tie-break.
  const addGroup = async (
    company: CompanyRef,
    ruleVersionId: string,
    spec: { kind: 'include' | 'exclude'; position: number; conditions: ConditionSpec[] },
  ): Promise<void> => {
    const group = await insertRuleConditionGroup(handle.db, company.companyId, {
      id: uuidv7(),
      ruleVersionId,
      kind: spec.kind,
      position: spec.position,
    })

    for (const [position, [field, operator, value]] of spec.conditions.entries()) {
      await insertRuleCondition(handle.db, company.companyId, {
        id: uuidv7(),
        groupId: group.id,
        ruleVersionId,
        field,
        operator,
        values: Array.isArray(value) ? value : [value],
        position,
      })
    }
  }

  beforeAll(async () => {
    handle = await createTestDb()
    fx = createFixtures(handle.db)
  })

  afterAll(async () => {
    await handle.close()
  })

  describe('loadCompanyContext', () => {
    it('returns categories, defaults, rule versions, policies, groups and conditions as stored', async () => {
      const co = await fx.company()
      const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
      const apps = await fx.category(co, { key: 'app_access', cardinality: 'many' })
      const monthly = await fx.policy(co, pay, 'Monthly')
      const biweekly = await fx.policy(co, pay, 'Bi-weekly')
      const slack = await fx.policy(co, apps, 'Slack')
      const figma = await fx.policy(co, apps, 'Figma')
      await fx.categoryDefault(co, pay, monthly, { validFrom: '2020-01-01' })

      const biweeklyRule = await fx.rule(co, {
        name: 'US bi-weekly',
        validFrom: '2020-01-01',
        validTo: '2024-01-01',
        priority: null,
        policies: [biweekly],
        include: [[['country', 'is', 'US']]],
      })
      const biweeklyV2 = await fx.ruleVersion(co, biweeklyRule.ruleId, {
        version: 2,
        validFrom: '2024-01-01',
        priority: 10,
        policies: [biweekly],
        include: [[['country', 'is', 'US']]],
      })

      const engineering = await fx.department(co, 'Engineering')
      const figmaBeta = await fx.group(co, 'Figma beta')
      const designCrew = await fx.group(co, 'Design crew')
      const designRule = await fx.rule(co, {
        name: 'Design tools',
        validFrom: '2021-01-01',
        priority: 3,
        policies: [figma, slack],
        include: [
          [
            ['department_id', 'is', engineering],
            ['position_level', 'gte', 60],
          ],
          [['group', 'any_of', [figmaBeta, designCrew]]],
        ],
      })
      await addGroup(co, designRule.versionId, {
        kind: 'exclude',
        position: 2,
        conditions: [['employment_type', 'is', 'contractor']],
      })

      const tenureRule = await fx.rule(co, {
        name: 'Two-year vacation',
        validFrom: '2020-01-01',
        priority: 5,
        policies: [monthly],
        include: [[['tenure_months', 'gte', 24]]],
      })

      const context = await derive.loadCompanyContext(handle.db, co.companyId)

      expect({
        ...context,
        ruleVersions: sortRuleVersions(context.ruleVersions),
      }).toEqual({
        categories: [
          { id: apps.id, key: 'app_access', cardinality: 'many' },
          { id: pay.id, key: 'pay_schedule', cardinality: 'one' },
        ],
        defaults: [
          { categoryId: pay.id, policyId: monthly.id, validFrom: '2020-01-01', validTo: null },
        ],
        ruleVersions: sortRuleVersions([
          {
            ruleId: biweeklyRule.ruleId,
            ruleVersionId: biweeklyRule.versionId,
            ruleName: 'US bi-weekly',
            version: 1,
            validFrom: '2020-01-01',
            validTo: '2024-01-01',
            priority: null,
            policies: [{ policyId: biweekly.id, categoryId: pay.id }],
            groups: [
              {
                kind: 'include',
                conditions: [{ field: 'country', operator: 'is', values: ['US'] }],
              },
            ],
          },
          {
            ruleId: biweeklyRule.ruleId,
            ruleVersionId: biweeklyV2,
            ruleName: 'US bi-weekly',
            version: 2,
            validFrom: '2024-01-01',
            validTo: null,
            priority: 10,
            policies: [{ policyId: biweekly.id, categoryId: pay.id }],
            groups: [
              {
                kind: 'include',
                conditions: [{ field: 'country', operator: 'is', values: ['US'] }],
              },
            ],
          },
          {
            ruleId: designRule.ruleId,
            ruleVersionId: designRule.versionId,
            ruleName: 'Design tools',
            version: 1,
            validFrom: '2021-01-01',
            validTo: null,
            priority: 3,
            policies: [
              { policyId: figma.id, categoryId: apps.id },
              { policyId: slack.id, categoryId: apps.id },
            ].toSorted(byPolicyId),
            groups: [
              {
                kind: 'include',
                conditions: [
                  { field: 'department_id', operator: 'is', values: [engineering] },
                  { field: 'position_level', operator: 'gte', values: [60] },
                ],
              },
              {
                kind: 'include',
                conditions: [
                  {
                    field: 'group',
                    operator: 'any_of',
                    values: [figmaBeta, designCrew],
                  },
                ],
              },
              {
                kind: 'exclude',
                conditions: [{ field: 'employment_type', operator: 'is', values: ['contractor'] }],
              },
            ],
          },
          {
            ruleId: tenureRule.ruleId,
            ruleVersionId: tenureRule.versionId,
            ruleName: 'Two-year vacation',
            version: 1,
            validFrom: '2020-01-01',
            validTo: null,
            priority: 5,
            policies: [{ policyId: monthly.id, categoryId: pay.id }],
            groups: [
              {
                kind: 'include',
                conditions: [{ field: 'tenure_months', operator: 'gte', values: [24] }],
              },
            ],
          },
        ]),
      })
    })

    it('refuses a condition whose field is not in the catalogue, naming the rule version', async () => {
      const co = await fx.company()
      const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
      const monthly = await fx.policy(co, pay, 'Monthly')
      const broken = await fx.rule(co, {
        name: 'Broken rule',
        validFrom: '2020-01-01',
        priority: null,
        policies: [monthly],
        include: [[['shoe_size', 'is', 'XL']]],
      })

      await expect(derive.loadCompanyContext(handle.db, co.companyId)).rejects.toThrow(
        broken.versionId,
      )
    })
  })

  describe('loadEmployeeTimeline', () => {
    it('returns versions sorted by validFrom with memberships, overrides and report ranges', async () => {
      const co = await fx.company()
      const sales = await fx.department(co, 'Sales')
      const engineering = await fx.department(co, 'Engineering')
      const beta = await fx.group(co, 'Figma beta')
      const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
      const apps = await fx.category(co, { key: 'app_access', cardinality: 'many' })
      const monthly = await fx.policy(co, pay, 'Monthly')
      const slack = await fx.policy(co, apps, 'Slack')

      const lead = await fx.employee(co, {
        fullName: 'Lea Lead',
        versions: [
          { validFrom: '2023-01-01', departmentId: sales },
          { validFrom: '2024-06-01', departmentId: engineering },
        ],
      })
      await fx.employee(co, {
        fullName: 'Ravi Report',
        versions: [
          { validFrom: '2023-01-01', validTo: '2024-01-01', managerId: lead.id },
          { validFrom: '2024-01-01', managerId: lead.id },
        ],
      })
      await fx.membership(co, {
        groupId: beta,
        employeeId: lead.id,
        validFrom: '2024-01-01',
        validTo: '2024-06-01',
      })
      const pin = await fx.override(co, {
        employeeId: lead.id,
        policyId: monthly.id,
        kind: 'pin',
        validFrom: '2024-03-01',
        reason: 'contract says monthly',
      })
      const block = await fx.override(co, {
        employeeId: lead.id,
        policyId: slack.id,
        kind: 'block',
        validFrom: '2024-04-01',
        validTo: '2025-01-01',
        reason: 'licence review',
      })

      const timeline = await derive.loadEmployeeTimeline(handle.db, co.companyId, lead.id)

      expect(timeline).toEqual({
        employeeId: lead.id,
        versions: [
          {
            employeeId: lead.id,
            versionId: lead.versionIds[0]!,
            validFrom: '2023-01-01',
            validTo: '2024-06-01',
            employmentType: 'full_time',
            payType: 'salaried',
            country: 'US',
            state: 'CA',
            departmentId: sales,
            workLocationId: null,
            positionType: 'ic',
            positionLevel: 50,
            workMode: 'office',
            managerId: null,
            hireDate: '2023-01-01',
          },
          {
            employeeId: lead.id,
            versionId: lead.versionIds[1]!,
            validFrom: '2024-06-01',
            validTo: null,
            employmentType: 'full_time',
            payType: 'salaried',
            country: 'US',
            state: 'CA',
            departmentId: engineering,
            workLocationId: null,
            positionType: 'ic',
            positionLevel: 50,
            workMode: 'office',
            managerId: null,
            hireDate: '2023-01-01',
          },
        ],
        memberships: [{ groupId: beta, validFrom: '2024-01-01', validTo: '2024-06-01' }],
        overrides: [
          {
            overrideId: pin,
            kind: 'pin',
            policyId: monthly.id,
            categoryId: pay.id,
            validFrom: '2024-03-01',
            validTo: null,
          },
          {
            overrideId: block,
            kind: 'block',
            policyId: slack.id,
            categoryId: apps.id,
            validFrom: '2024-04-01',
            validTo: '2025-01-01',
          },
        ],
        reportRanges: [
          { validFrom: '2023-01-01', validTo: '2024-01-01' },
          { validFrom: '2024-01-01', validTo: null },
        ],
      })
    })

    it('ignores superseded versions, memberships, overrides, rule versions and defaults', async () => {
      const co = await fx.company()
      const sales = await fx.department(co, 'Sales')
      const beta = await fx.group(co, 'Figma beta')
      const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
      const apps = await fx.category(co, { key: 'app_access', cardinality: 'many' })
      const monthly = await fx.policy(co, pay, 'Monthly')

      const defaultId = await fx.categoryDefault(co, pay, monthly, { validFrom: '2020-01-01' })
      const employee = await fx.employee(co, {
        fullName: 'Sam Superseded',
        versions: [
          { validFrom: '2023-01-01', validTo: '2024-01-01', departmentId: sales },
          { validFrom: '2024-01-01' },
        ],
      })
      const membershipId = await fx.membership(co, {
        groupId: beta,
        employeeId: employee.id,
        validFrom: '2023-01-01',
      })
      const overrideId = await fx.override(co, {
        employeeId: employee.id,
        policyId: monthly.id,
        kind: 'pin',
        validFrom: '2023-01-01',
        reason: 'contract says monthly',
      })
      const rule = await fx.rule(co, {
        name: 'US bi-weekly',
        validFrom: '2020-01-01',
        validTo: '2024-01-01',
        priority: null,
        policies: [monthly],
        include: [[['country', 'is', 'US']]],
      })
      const secondVersionId = await fx.ruleVersion(co, rule.ruleId, {
        version: 2,
        validFrom: '2024-01-01',
        priority: 10,
        policies: [monthly],
        include: [[['country', 'is', 'US']]],
      })

      const now = new Date('2026-12-06T12:00:00Z')
      await supersedeEmployeeVersions(handle.db, co.companyId, [employee.versionIds[0]!], now)
      await supersedeGroupMemberships(handle.db, co.companyId, [membershipId], now)
      await supersedeOverrides(handle.db, co.companyId, [overrideId], now)
      await supersedeCategoryDefaults(handle.db, co.companyId, [defaultId], now)
      await supersedeRuleVersions(handle.db, co.companyId, [secondVersionId], now)

      const timeline = await derive.loadEmployeeTimeline(handle.db, co.companyId, employee.id)
      expect(timeline).toEqual({
        employeeId: employee.id,
        versions: [
          {
            employeeId: employee.id,
            versionId: employee.versionIds[1]!,
            validFrom: '2024-01-01',
            validTo: null,
            employmentType: 'full_time',
            payType: 'salaried',
            country: 'US',
            state: 'CA',
            departmentId: sales,
            workLocationId: null,
            positionType: 'ic',
            positionLevel: 50,
            workMode: 'office',
            managerId: null,
            hireDate: '2023-01-01',
          },
        ],
        memberships: [],
        overrides: [],
        reportRanges: [],
      })

      const context = await derive.loadCompanyContext(handle.db, co.companyId)
      expect(context.defaults).toEqual([])
      expect(context.ruleVersions.map((version) => version.ruleVersionId)).toEqual([rule.versionId])
      expect(context.categories.map((category) => category.id)).toEqual([apps.id, pay.id])
    })

    it('batches: three employees equal three single loads and unknown or duplicate ids are safe', async () => {
      const co = await fx.company()
      const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
      const monthly = await fx.policy(co, pay, 'Monthly')
      const beta = await fx.group(co, 'Figma beta')
      const first = await fx.employee(co, {
        fullName: 'A One',
        versions: [{ validFrom: '2023-01-01' }],
      })
      const second = await fx.employee(co, {
        fullName: 'B Two',
        versions: [{ validFrom: '2023-01-01' }],
      })
      const third = await fx.employee(co, {
        fullName: 'C Three',
        versions: [{ validFrom: '2023-01-01' }],
      })
      await fx.membership(co, {
        groupId: beta,
        employeeId: first.id,
        validFrom: '2023-01-01',
      })
      await fx.override(co, {
        employeeId: second.id,
        policyId: monthly.id,
        kind: 'pin',
        validFrom: '2023-01-01',
        reason: 'contract says monthly',
      })

      const unknown = uuidv7()
      const batched = await derive.loadEmployeeTimelines(handle.db, co.companyId, [
        first.id,
        second.id,
        third.id,
        unknown,
        first.id,
      ])

      expect([...batched.keys()].toSorted()).toEqual(
        [first.id, second.id, third.id, unknown].toSorted(),
      )
      for (const employee of [first, second, third]) {
        const single = await derive.loadEmployeeTimeline(handle.db, co.companyId, employee.id)
        expect(batched.get(employee.id)).toEqual(single)
      }
      expect(batched.get(unknown)).toEqual(emptyTimeline(unknown))

      const duplicated = await derive.loadEmployeeTimelines(handle.db, co.companyId, [
        first.id,
        second.id,
        first.id,
        second.id,
      ])
      expect(duplicated.size).toBe(2)
      expect(duplicated.get(first.id)).toEqual(batched.get(first.id))
      expect(duplicated.get(second.id)).toEqual(batched.get(second.id))
    })
  })

  describe('query counts', () => {
    it('runs 4 queries for any number of timelines and 6 for the company context', async () => {
      const counter = countingQueries(deriveQueries)
      const counting = createDerive({ queries: counter.queries })
      const co = await fx.company()
      const ids = [uuidv7(), uuidv7(), uuidv7()]

      await counting.loadEmployeeTimelines(handle.db, co.companyId, [ids[0]!])
      expect(counter.calls()).toBe(4)

      counter.reset()
      await counting.loadEmployeeTimelines(handle.db, co.companyId, ids)
      expect(counter.calls()).toBe(4)

      counter.reset()
      await counting.loadCompanyContext(handle.db, co.companyId)
      expect(counter.calls()).toBe(6)
    })
  })

  describe('company isolation', () => {
    it('keeps companies apart and never credits a manager with another company’s reports', async () => {
      const setUp = async (co: CompanyRef, name: string) => {
        const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
        const apps = await fx.category(co, { key: 'app_access', cardinality: 'many' })
        const department = await fx.department(co, `${name} department`)
        const monthly = await fx.policy(co, pay, 'Monthly')
        await fx.policy(co, apps, 'Slack')
        await fx.categoryDefault(co, pay, monthly, { validFrom: '2020-01-01' })
        const rule = await fx.rule(co, {
          name: 'US bi-weekly',
          validFrom: '2020-01-01',
          priority: null,
          policies: [monthly],
          include: [[['country', 'is', 'US']]],
        })
        const group = await fx.group(co, `${name} beta`)
        const employee = await fx.employee(co, {
          fullName: `${name} Person`,
          versions: [{ validFrom: '2023-01-01', departmentId: department }],
        })
        await fx.membership(co, {
          groupId: group,
          employeeId: employee.id,
          validFrom: '2023-01-01',
        })
        const override = await fx.override(co, {
          employeeId: employee.id,
          policyId: monthly.id,
          kind: 'pin',
          validFrom: '2023-01-01',
          reason: 'contract says monthly',
        })

        return { pay, apps, department, monthly, rule, group, employee, override }
      }

      const coA = await fx.company()
      const coB = await fx.company()
      const a = await setUp(coA, 'Alpha')
      const b = await setUp(coB, 'Bravo')

      const leadA = await fx.employee(coA, {
        fullName: 'Alpha Lead',
        versions: [{ validFrom: '2023-01-01', departmentId: a.department }],
      })
      // A report in company B pointing at a manager id from company A.
      await fx.employee(coB, {
        fullName: 'Bravo Report',
        versions: [{ validFrom: '2023-01-01', managerId: leadA.id }],
      })

      const contextA = await derive.loadCompanyContext(handle.db, coA.companyId)
      expect(contextA).toEqual({
        categories: [
          { id: a.apps.id, key: 'app_access', cardinality: 'many' },
          { id: a.pay.id, key: 'pay_schedule', cardinality: 'one' },
        ],
        defaults: [
          { categoryId: a.pay.id, policyId: a.monthly.id, validFrom: '2020-01-01', validTo: null },
        ],
        ruleVersions: [
          {
            ruleId: a.rule.ruleId,
            ruleVersionId: a.rule.versionId,
            ruleName: 'US bi-weekly',
            version: 1,
            validFrom: '2020-01-01',
            validTo: null,
            priority: null,
            policies: [{ policyId: a.monthly.id, categoryId: a.pay.id }],
            groups: [
              {
                kind: 'include',
                conditions: [{ field: 'country', operator: 'is', values: ['US'] }],
              },
            ],
          },
        ],
      })

      const timelineA = await derive.loadEmployeeTimeline(handle.db, coA.companyId, a.employee.id)
      expect(timelineA).toEqual({
        employeeId: a.employee.id,
        versions: [
          {
            employeeId: a.employee.id,
            versionId: a.employee.versionIds[0]!,
            validFrom: '2023-01-01',
            validTo: null,
            employmentType: 'full_time',
            payType: 'salaried',
            country: 'US',
            state: 'CA',
            departmentId: a.department,
            workLocationId: null,
            positionType: 'ic',
            positionLevel: 50,
            workMode: 'office',
            managerId: null,
            hireDate: '2023-01-01',
          },
        ],
        memberships: [{ groupId: a.group, validFrom: '2023-01-01', validTo: null }],
        overrides: [
          {
            overrideId: a.override,
            kind: 'pin',
            policyId: a.monthly.id,
            categoryId: a.pay.id,
            validFrom: '2023-01-01',
            validTo: null,
          },
        ],
        reportRanges: [],
      })

      const contextB = await derive.loadCompanyContext(handle.db, coB.companyId)
      expect(contextB).toEqual({
        categories: [
          { id: b.apps.id, key: 'app_access', cardinality: 'many' },
          { id: b.pay.id, key: 'pay_schedule', cardinality: 'one' },
        ],
        defaults: [
          { categoryId: b.pay.id, policyId: b.monthly.id, validFrom: '2020-01-01', validTo: null },
        ],
        ruleVersions: [
          {
            ruleId: b.rule.ruleId,
            ruleVersionId: b.rule.versionId,
            ruleName: 'US bi-weekly',
            version: 1,
            validFrom: '2020-01-01',
            validTo: null,
            priority: null,
            policies: [{ policyId: b.monthly.id, categoryId: b.pay.id }],
            groups: [
              {
                kind: 'include',
                conditions: [{ field: 'country', operator: 'is', values: ['US'] }],
              },
            ],
          },
        ],
      })

      expect(await derive.loadEmployeeTimeline(handle.db, coA.companyId, b.employee.id)).toEqual(
        emptyTimeline(b.employee.id),
      )
      expect(await derive.loadEmployeeTimeline(handle.db, coB.companyId, a.employee.id)).toEqual(
        emptyTimeline(a.employee.id),
      )
      const leadTimeline = await derive.loadEmployeeTimeline(handle.db, coA.companyId, leadA.id)
      expect(leadTimeline.reportRanges).toEqual([])
    })
  })

  describe('edge cases', () => {
    it('orders include groups before exclude groups when the builders number both kinds from 0', async () => {
      const co = await fx.company()
      const apps = await fx.category(co, { key: 'app_access', cardinality: 'many' })
      const figma = await fx.policy(co, apps, 'Figma')
      const { versionId } = await fx.rule(co, {
        name: 'Design tools',
        validFrom: '2020-01-01',
        priority: null,
        policies: [figma],
        include: [[['department_id', 'is', 'dep-design']], [['group', 'is', 'g-figma-beta']]],
        exclude: [[['employment_type', 'is', 'contractor']]],
      })

      const context = await derive.loadCompanyContext(handle.db, co.companyId)
      const version = context.ruleVersions.find((entry) => entry.ruleVersionId === versionId)

      expect(version?.groups.map((group) => [group.kind, group.conditions[0]?.field])).toEqual([
        ['include', 'department_id'],
        ['include', 'group'],
        ['exclude', 'employment_type'],
      ])
    })

    it('does not count an employee as their own report when a version names them as manager', async () => {
      const co = await fx.company()
      const engineering = await fx.department(co, 'Engineering')
      const self = await fx.employee(co, {
        fullName: 'Sol Self',
        versions: [{ validFrom: '2023-01-01', validTo: '2024-01-01', departmentId: engineering }],
      })
      await insertEmployeeVersion(handle.db, co.companyId, {
        id: uuidv7(),
        employeeId: self.id,
        validFrom: '2024-01-01',
        validTo: null,
        employmentType: 'full_time',
        payType: 'salaried',
        country: 'US',
        state: 'CA',
        departmentId: engineering,
        workLocationId: null,
        positionType: 'manager',
        positionLevel: 60,
        workMode: 'office',
        managerId: self.id,
        hireDate: '2023-01-01',
        recordedAt: new Date('2026-12-06T12:00:00Z'),
      })

      const timeline = await derive.loadEmployeeTimeline(handle.db, co.companyId, self.id)

      expect(timeline.versions.map((version) => version.managerId)).toEqual([null, self.id])
      expect(timeline.reportRanges).toEqual([])
    })
  })

  describe('derive', () => {
    it('equals buildInput over the same company context and timeline', async () => {
      const co = await fx.company()
      const engineering = await fx.department(co, 'Engineering')
      const pay = await fx.category(co, { key: 'pay_schedule', cardinality: 'one' })
      const monthly = await fx.policy(co, pay, 'Monthly')
      const employee = await fx.employee(co, {
        fullName: 'Dee Derive',
        versions: [{ validFrom: '2023-01-01', departmentId: engineering }],
      })
      await fx.categoryDefault(co, pay, monthly, { validFrom: '2020-01-01' })
      await fx.rule(co, {
        name: 'US bi-weekly',
        validFrom: '2020-01-01',
        priority: null,
        policies: [monthly],
        include: [[['country', 'is', 'US']]],
      })

      const date = '2026-12-06'
      const actual = await derive.derive(handle.db, co.companyId, employee.id, date)
      const context: CompanyContext = await derive.loadCompanyContext(handle.db, co.companyId)
      const timeline = await derive.loadEmployeeTimeline(handle.db, co.companyId, employee.id)

      expect(actual).toEqual(buildInput(context, timeline, date))
      expect(actual.date).toBe(date)
      expect(actual.employee?.employeeId).toBe(employee.id)
    })
  })
})
