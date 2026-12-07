import type { Clock } from '../lib/clock.js'
import type { Logger } from '../lib/logger.js'
import {
  createBuilders,
  type ConditionSpec,
  type ConditionValue,
  type EmployeeVersionSpec,
  type PolicyRef,
  type RuleVersionSpec,
} from './builders.js'
import type { Db } from './client.js'
import { countCategories, getCategoryByKey } from './queries/categories.queries.js'
import { countDepartments } from './queries/departments.queries.js'
import { countEmployees } from './queries/employees.queries.js'
import { countGroups } from './queries/groups.queries.js'
import { countOverrides } from './queries/overrides.queries.js'
import { countPolicies } from './queries/policies.queries.js'
import { countRules } from './queries/rules.queries.js'
import { countWorkLocations } from './queries/work_locations.queries.js'
import {
  SEED_CATEGORIES,
  SEED_COMPANY_ID,
  SEED_DEFAULT_VALID_FROM,
  SEED_DEPARTMENTS,
  SEED_EMPLOYEES,
  SEED_GROUPS,
  SEED_MEMBERSHIPS,
  SEED_OVERRIDES,
  SEED_RULES,
  SEED_TIMEZONE,
  SEED_WORK_LOCATIONS,
  type SeedCondition,
  type SeedConditionValue,
  type SeedEmployeeVersion,
  type SeedRuleVersion,
} from './seed-data.js'
import { inTransaction } from './tx.js'
import type { Executor } from './types.js'

export type SeedCounts = {
  departments: number
  workLocations: number
  groups: number
  categories: number
  policies: number
  rules: number
  employees: number
  overrides: number
}

export type SeedResult = { created: boolean; companyId: string; counts: SeedCounts }

const required = <T>(map: Map<string, T>, name: string, kind: string): T => {
  const value = map.get(name)
  if (value === undefined) throw new Error(`seed: unknown ${kind} "${name}"`)
  return value
}

/** undefined means "not given" (inherit or default), null means "explicitly empty". */
const optionalId = <T>(
  map: Map<string, T>,
  name: string | null | undefined,
  kind: string,
): T | null | undefined => {
  if (name === undefined) return undefined
  if (name === null) return null
  return required(map, name, kind)
}

const readCounts = async (ex: Executor, companyId: string): Promise<SeedCounts> => ({
  departments: await countDepartments(ex, companyId),
  workLocations: await countWorkLocations(ex, companyId),
  groups: await countGroups(ex, companyId),
  categories: await countCategories(ex, companyId),
  policies: await countPolicies(ex, companyId),
  rules: await countRules(ex, companyId),
  employees: await countEmployees(ex, companyId),
  overrides: await countOverrides(ex, companyId),
})

/**
 * Seeds the Acme Inc demo: reference data and inputs only, never resolver outputs, changes,
 * events or jobs. Must be idempotent: it runs on every start (and against every fresh test
 * database), so re-running it must not duplicate rows or overwrite later edits.
 */
export const seed = async (deps: { db: Db; clock: Clock; logger: Logger }): Promise<SeedResult> => {
  const { db, clock, logger } = deps
  const existing = await getCategoryByKey(db, SEED_COMPANY_ID, 'pay_schedule')
  const created = existing === undefined

  if (created) {
    await inTransaction(db, async (tx) => {
      const builders = createBuilders(tx, { now: clock.now() })
      const co = await builders.company({ companyId: SEED_COMPANY_ID, timezone: SEED_TIMEZONE })

      const departmentIds = new Map<string, string>()
      for (const name of SEED_DEPARTMENTS) {
        departmentIds.set(name, await builders.department(co, name))
      }

      const workLocationIds = new Map<string, string>()
      for (const spec of SEED_WORK_LOCATIONS) {
        workLocationIds.set(spec.name, await builders.workLocation(co, spec))
      }

      const groupIds = new Map<string, string>()
      for (const name of SEED_GROUPS) {
        groupIds.set(name, await builders.group(co, name))
      }

      const policyRefs = new Map<string, PolicyRef>()
      for (const categorySpec of SEED_CATEGORIES) {
        const category = await builders.category(co, {
          key: categorySpec.key,
          name: categorySpec.name,
          cardinality: categorySpec.cardinality,
        })

        for (const policySpec of categorySpec.policies) {
          const policy = await builders.policy(co, category, policySpec.name, policySpec.config)
          policyRefs.set(`${categorySpec.key}/${policySpec.name}`, policy)
        }

        if (categorySpec.defaultPolicy !== null) {
          await builders.categoryDefault(
            co,
            category,
            required(policyRefs, `${categorySpec.key}/${categorySpec.defaultPolicy}`, 'policy'),
            { validFrom: SEED_DEFAULT_VALID_FROM },
          )
        }
      }

      const policyByRef = (ref: string): PolicyRef => required(policyRefs, ref, 'policy')

      const resolveConditionValue = (
        condition: SeedCondition,
        value: SeedConditionValue,
      ): ConditionValue => {
        if (condition.field === 'department_id') {
          return required(departmentIds, String(value), 'department')
        }
        if (condition.field === 'group') {
          return required(groupIds, String(value), 'group')
        }
        return value
      }

      const resolveCondition = (condition: SeedCondition): ConditionSpec => {
        const value = Array.isArray(condition.value)
          ? condition.value.map((item) => resolveConditionValue(condition, item))
          : resolveConditionValue(condition, condition.value)
        return [condition.field, condition.operator, value]
      }

      const toRuleVersion = (spec: SeedRuleVersion): RuleVersionSpec => ({
        validFrom: spec.validFrom,
        validTo: spec.validTo ?? null,
        priority: spec.priority,
        policies: spec.policies.map(policyByRef),
        include: spec.include.map((group) => group.map(resolveCondition)),
        exclude: (spec.exclude ?? []).map((group) => group.map(resolveCondition)),
      })

      for (const ruleSpec of SEED_RULES) {
        const [first, ...rest] = ruleSpec.versions
        if (!first) throw new Error(`seed: rule "${ruleSpec.name}" has no versions`)
        if (first.version !== 1) {
          throw new Error(`seed: rule "${ruleSpec.name}" must start at version 1`)
        }

        const { ruleId } = await builders.rule(co, {
          name: ruleSpec.name,
          ...toRuleVersion(first),
        })

        for (const version of rest) {
          await builders.ruleVersion(co, ruleId, {
            ...toRuleVersion(version),
            version: version.version,
          })
        }
      }

      const employeeIds = new Map<string, string>()
      const toEmployeeVersion = (version: SeedEmployeeVersion): EmployeeVersionSpec => ({
        validFrom: version.validFrom,
        validTo: version.validTo,
        employmentType: version.employmentType,
        payType: version.payType,
        country: version.country,
        state: version.state,
        departmentId:
          version.department === undefined
            ? undefined
            : required(departmentIds, version.department, 'department'),
        workLocationId: optionalId(workLocationIds, version.workLocation, 'work location'),
        positionType: version.positionType,
        positionLevel: version.positionLevel,
        workMode: version.workMode,
        managerId: optionalId(employeeIds, version.manager, 'employee'),
        hireDate: version.hireDate,
      })

      // Table order matters: every manager is inserted before the reports that reference them.
      for (const employeeSpec of SEED_EMPLOYEES) {
        const employee = await builders.employee(co, {
          fullName: employeeSpec.fullName,
          email: employeeSpec.email,
          versions: employeeSpec.versions.map(toEmployeeVersion),
        })
        employeeIds.set(employeeSpec.fullName, employee.id)
      }

      for (const membershipSpec of SEED_MEMBERSHIPS) {
        await builders.membership(co, {
          groupId: required(groupIds, membershipSpec.group, 'group'),
          employeeId: required(employeeIds, membershipSpec.employee, 'employee'),
          validFrom: membershipSpec.validFrom,
          validTo: membershipSpec.validTo ?? null,
        })
      }

      for (const overrideSpec of SEED_OVERRIDES) {
        await builders.override(co, {
          employeeId: required(employeeIds, overrideSpec.employee, 'employee'),
          policyId: policyByRef(overrideSpec.policy).id,
          kind: overrideSpec.kind,
          validFrom: overrideSpec.validFrom,
          validTo: overrideSpec.validTo ?? null,
          reason: overrideSpec.reason,
        })
      }
    })
  }

  const counts = await readCounts(db, SEED_COMPANY_ID)
  logger.info('seed', { created, companyId: SEED_COMPANY_ID, ...counts })
  return { created, companyId: SEED_COMPANY_ID, counts }
}
