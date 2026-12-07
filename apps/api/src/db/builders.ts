import type { Role } from '../api/context.js'
import type { Auth } from '../auth/auth.js'
import { createAuthUser } from '../auth/users.js'
import { uuidv7 } from '../lib/uuid.js'
import { insertCategory, getCategoryById } from './queries/categories.queries.js'
import { insertCategoryDefault } from './queries/category_defaults.queries.js'
import { insertDepartment, listLiveDepartments } from './queries/departments.queries.js'
import { insertEmployeeVersion } from './queries/employee_versions.queries.js'
import { insertEmployee, setEmployeeUser } from './queries/employees.queries.js'
import { insertGroupMembership } from './queries/group_memberships.queries.js'
import { insertGroup } from './queries/groups.queries.js'
import { insertMember } from './queries/member.queries.js'
import { insertOrganization } from './queries/organization.queries.js'
import { insertOverride } from './queries/overrides.queries.js'
import { getPolicyById, insertPolicy } from './queries/policies.queries.js'
import { insertRuleConditionGroup } from './queries/rule_condition_groups.queries.js'
import { insertRuleCondition } from './queries/rule_conditions.queries.js'
import { insertRuleVersionPolicy } from './queries/rule_version_policies.queries.js'
import { insertRuleVersion } from './queries/rule_versions.queries.js'
import { insertRule } from './queries/rules.queries.js'
import { getUserByEmail } from './queries/user.queries.js'
import { insertWorkLocation } from './queries/work_locations.queries.js'
import type { Executor } from './types.js'

export type CompanyRef = { companyId: string; timezone: string }
export type CategoryRef = { id: string; key: string; cardinality: 'one' | 'many' }
export type PolicyRef = { id: string; categoryId: string; single: boolean } // single = category cardinality is 'one'
export type ConditionValue = string | number | boolean
/** [field, operator, value]; a scalar value is stored as a one-element array, an array as is. */
export type ConditionSpec = [
  field: string,
  operator: string,
  value: ConditionValue | ConditionValue[],
]
export type RuleVersionSpec = {
  validFrom: string
  validTo?: string | null
  priority: number | null
  policies: PolicyRef[]
  include: ConditionSpec[][] // each inner array is one include group (AND); groups are ORed; [[]] = one empty group (everyone)
  exclude?: ConditionSpec[][] // default []
}
export type EmployeeAttrs = {
  employmentType: 'full_time' | 'part_time' | 'contractor' | 'intern'
  payType: 'salaried' | 'hourly'
  country: string
  state: string | null
  departmentId: string
  workLocationId: string | null
  positionType: 'ic' | 'manager'
  positionLevel: number
  workMode: 'remote' | 'office' | 'hybrid'
  managerId: string | null
  hireDate: string
}
export type EmployeeVersionSpec = Partial<EmployeeAttrs> & {
  validFrom: string
  validTo?: string | null
}

const GENERAL_DEPARTMENT = 'General'

/** Version attributes every employee starts from; a later version inherits whatever it omits. */
const EMPLOYEE_DEFAULTS: Omit<EmployeeAttrs, 'departmentId' | 'hireDate'> = {
  employmentType: 'full_time',
  payType: 'salaried',
  country: 'US',
  state: 'CA',
  workLocationId: null,
  positionType: 'ic',
  positionLevel: 50,
  workMode: 'office',
  managerId: null,
}

/** undefined means "not given", null means "explicitly empty". */
const pick = <T>(value: T | undefined, fallback: T): T => (value === undefined ? fallback : value)

/** `pay_schedule` -> `Pay schedule`. */
const categoryName = (key: string): string => {
  const spaced = key.replaceAll('_', ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

const firstNameOf = (fullName: string): string => {
  const first = fullName.trim().split(/\s+/)[0]
  return first ? first.toLowerCase() : 'employee'
}

const localPartOf = (email: string): string => {
  const [local] = email.toLowerCase().split('@')
  return local && local.length > 0 ? local : 'user'
}

/** Default password for fixture users; tests sign in with the value `builders.user` returns. */
const DEFAULT_USER_PASSWORD = 'foresight-test'

/** The value as stored in `rule_conditions.values`: always an array. */
const conditionValues = (value: ConditionValue | ConditionValue[]): ConditionValue[] =>
  Array.isArray(value) ? value : [value]

/**
 * Builds input rows for tests, the seed script and demos: writes only through the query modules,
 * makes ids with uuidv7 and returns them. Never writes resolver outputs, changes, events or jobs.
 *
 * With `auth`, it also makes logins. `createAuthUser` writes through better-auth's own database
 * handle, not through `ex`, so never call `user()` while a transaction on the same PGlite database
 * is open: the two writers deadlock.
 */
export const createBuilders = (ex: Executor, opts: { now: Date; auth?: Auth }) => {
  const { now, auth } = opts
  // One `General` department per company, however many employees land in it.
  const generalDepartmentByCompany = new Map<string, string>()
  // Passwords of the users this builder made, so a second membership returns the real one.
  const passwordByEmail = new Map<string, string>()

  const company = async (
    options: { companyId?: string; timezone?: string; name?: string; slug?: string } = {},
  ): Promise<CompanyRef> => {
    const companyId = options.companyId ?? uuidv7()
    const row = await insertOrganization(ex, companyId, {
      name: options.name ?? `Company ${companyId.slice(-6)}`,
      slug: options.slug ?? `co-${companyId.replaceAll('-', '')}`,
      timezone: options.timezone ?? 'America/Los_Angeles',
      now,
    })
    return { companyId: row.id, timezone: row.timezone }
  }

  /**
   * A login plus its membership; with `employeeId`, the employee row is linked to it too.
   * An existing email is reused, so the same person can hold memberships in two companies:
   * its password is not reset, and the one it was created with is returned.
   */
  const user = async (
    co: CompanyRef,
    spec: {
      email: string
      role: Role
      name?: string
      password?: string
      employeeId?: string
    },
  ): Promise<{ id: string; email: string; password: string }> => {
    if (!auth) throw new Error('builders.user needs auth')
    const email = spec.email.toLowerCase()
    const password = passwordByEmail.get(email) ?? spec.password ?? DEFAULT_USER_PASSWORD
    const existing = await getUserByEmail(ex, email)
    const row =
      existing ??
      (await createAuthUser(auth, {
        email,
        name: spec.name ?? localPartOf(email),
        password,
      }))
    passwordByEmail.set(email, password)
    await insertMember(ex, co.companyId, { userId: row.id, role: spec.role, now })
    if (spec.employeeId !== undefined) {
      await setEmployeeUser(ex, co.companyId, spec.employeeId, row.id, now)
    }
    return { id: row.id, email: row.email, password }
  }

  const department = async (
    co: CompanyRef,
    name: string,
    departmentOpts: { archivedAt?: Date } = {},
  ): Promise<string> =>
    (
      await insertDepartment(ex, co.companyId, {
        id: uuidv7(),
        name,
        archivedAt: departmentOpts.archivedAt ?? null,
      })
    ).id

  const workLocation = async (
    co: CompanyRef,
    spec: { name: string; country: string; state?: string | null },
  ): Promise<string> =>
    (
      await insertWorkLocation(ex, co.companyId, {
        id: uuidv7(),
        name: spec.name,
        country: spec.country,
        state: spec.state ?? null,
      })
    ).id

  const group = async (co: CompanyRef, name: string): Promise<string> =>
    (await insertGroup(ex, co.companyId, { id: uuidv7(), name })).id

  const category = async (
    co: CompanyRef,
    spec: { key: string; name?: string; cardinality: 'one' | 'many' },
  ): Promise<CategoryRef> => {
    const row = await insertCategory(ex, co.companyId, {
      id: uuidv7(),
      key: spec.key,
      name: spec.name ?? categoryName(spec.key),
      cardinality: spec.cardinality,
    })
    return { id: row.id, key: row.key, cardinality: row.cardinality }
  }

  const policy = async (
    co: CompanyRef,
    categoryRef: CategoryRef,
    name: string,
    config: Record<string, unknown> = {},
  ): Promise<PolicyRef> => {
    const row = await insertPolicy(ex, co.companyId, {
      id: uuidv7(),
      categoryId: categoryRef.id,
      name,
      config,
    })
    return { id: row.id, categoryId: row.categoryId, single: categoryRef.cardinality === 'one' }
  }

  const categoryDefault = async (
    co: CompanyRef,
    categoryRef: CategoryRef,
    policyRef: PolicyRef,
    spec: { validFrom: string; validTo?: string | null },
  ): Promise<string> => {
    if (policyRef.categoryId !== categoryRef.id) {
      throw new Error('policy does not belong to category')
    }
    return (
      await insertCategoryDefault(ex, co.companyId, {
        id: uuidv7(),
        categoryId: categoryRef.id,
        policyId: policyRef.id,
        validFrom: spec.validFrom,
        validTo: spec.validTo ?? null,
        recordedAt: now,
      })
    ).id
  }

  const ruleVersion = async (
    co: CompanyRef,
    ruleId: string,
    spec: RuleVersionSpec & { version: number },
  ): Promise<string> => {
    // At most one policy per `one` category, checked before anything is written.
    const singleCategories = new Set<string>()
    for (const policyRef of spec.policies) {
      if (!policyRef.single) continue
      if (singleCategories.has(policyRef.categoryId)) {
        throw new Error('two policies of one one-category in a rule version')
      }
      singleCategories.add(policyRef.categoryId)
    }

    const version = await insertRuleVersion(ex, co.companyId, {
      id: uuidv7(),
      ruleId,
      version: spec.version,
      validFrom: spec.validFrom,
      validTo: spec.validTo ?? null,
      priority: spec.priority,
      recordedAt: now,
    })

    for (const policyRef of spec.policies) {
      await insertRuleVersionPolicy(ex, co.companyId, {
        ruleVersionId: version.id,
        policyId: policyRef.id,
      })
    }

    const writeGroups = async (
      kind: 'include' | 'exclude',
      groups: ConditionSpec[][],
    ): Promise<void> => {
      for (const [position, conditions] of groups.entries()) {
        const groupRow = await insertRuleConditionGroup(ex, co.companyId, {
          id: uuidv7(),
          ruleVersionId: version.id,
          kind,
          position,
        })
        for (const [conditionPosition, condition] of conditions.entries()) {
          const [field, operator, value] = condition
          await insertRuleCondition(ex, co.companyId, {
            id: uuidv7(),
            groupId: groupRow.id,
            ruleVersionId: version.id,
            field,
            operator,
            values: conditionValues(value),
            position: conditionPosition,
          })
        }
      }
    }

    await writeGroups('include', spec.include)
    await writeGroups('exclude', spec.exclude ?? [])

    return version.id
  }

  const rule = async (
    co: CompanyRef,
    spec: { name: string } & RuleVersionSpec,
  ): Promise<{ ruleId: string; versionId: string }> => {
    const { name, ...versionSpec } = spec
    const ruleRow = await insertRule(ex, co.companyId, { id: uuidv7(), name })
    const versionId = await ruleVersion(co, ruleRow.id, { ...versionSpec, version: 1 })
    return { ruleId: ruleRow.id, versionId }
  }

  const generalDepartment = async (co: CompanyRef): Promise<string> => {
    const cached = generalDepartmentByCompany.get(co.companyId)
    if (cached !== undefined) return cached
    const existing = (await listLiveDepartments(ex, co.companyId)).find(
      (row) => row.name === GENERAL_DEPARTMENT,
    )
    const id =
      existing?.id ??
      (await insertDepartment(ex, co.companyId, { id: uuidv7(), name: GENERAL_DEPARTMENT })).id
    generalDepartmentByCompany.set(co.companyId, id)
    return id
  }

  const employee = async (
    co: CompanyRef,
    spec: {
      fullName: string
      email?: string
      userId?: string | null
      versions: EmployeeVersionSpec[]
    },
  ): Promise<{ id: string; versionIds: string[] }> => {
    const { versions } = spec
    if (versions.length === 0) throw new Error('an employee needs at least one version')
    for (const [index, version] of versions.entries()) {
      const previous = versions[index - 1]
      if (previous && previous.validFrom >= version.validFrom) {
        throw new Error('employee versions must be sorted by validFrom')
      }
    }

    const id = uuidv7()
    const email = spec.email ?? `${firstNameOf(spec.fullName)}.${id.slice(-12)}@example.test`
    await insertEmployee(ex, co.companyId, {
      id,
      fullName: spec.fullName,
      email,
      userId: spec.userId ?? null,
    })

    const versionIds: string[] = []
    let previousAttrs: EmployeeAttrs | undefined
    for (const [index, version] of versions.entries()) {
      const base: EmployeeAttrs = previousAttrs ?? {
        ...EMPLOYEE_DEFAULTS,
        departmentId: version.departmentId ?? (await generalDepartment(co)),
        hireDate: version.validFrom,
      }
      const attrs: EmployeeAttrs = {
        employmentType: pick(version.employmentType, base.employmentType),
        payType: pick(version.payType, base.payType),
        country: pick(version.country, base.country),
        state: pick(version.state, base.state),
        departmentId: pick(version.departmentId, base.departmentId),
        workLocationId: pick(version.workLocationId, base.workLocationId),
        positionType: pick(version.positionType, base.positionType),
        positionLevel: pick(version.positionLevel, base.positionLevel),
        workMode: pick(version.workMode, base.workMode),
        managerId: pick(version.managerId, base.managerId),
        hireDate: pick(version.hireDate, base.hireDate),
      }
      const next = versions[index + 1]
      const validTo = pick(version.validTo, next ? next.validFrom : null)
      const row = await insertEmployeeVersion(ex, co.companyId, {
        id: uuidv7(),
        employeeId: id,
        validFrom: version.validFrom,
        validTo,
        ...attrs,
        recordedAt: now,
      })
      versionIds.push(row.id)
      previousAttrs = attrs
    }

    return { id, versionIds }
  }

  const membership = async (
    co: CompanyRef,
    spec: { groupId: string; employeeId: string; validFrom: string; validTo?: string | null },
  ): Promise<string> =>
    (
      await insertGroupMembership(ex, co.companyId, {
        id: uuidv7(),
        groupId: spec.groupId,
        employeeId: spec.employeeId,
        validFrom: spec.validFrom,
        validTo: spec.validTo ?? null,
        recordedAt: now,
      })
    ).id

  const override = async (
    co: CompanyRef,
    spec: {
      employeeId: string
      policyId: string
      kind: 'pin' | 'block'
      validFrom: string
      validTo?: string | null
      reason: string
    },
  ): Promise<string> => {
    const policyRow = await getPolicyById(ex, co.companyId, spec.policyId)
    if (!policyRow) throw new Error('policy not found')
    const categoryRow = await getCategoryById(ex, co.companyId, policyRow.categoryId)
    if (!categoryRow) throw new Error('category not found')
    return (
      await insertOverride(ex, co.companyId, {
        id: uuidv7(),
        employeeId: spec.employeeId,
        policyId: policyRow.id,
        categoryId: categoryRow.id,
        single: categoryRow.cardinality === 'one',
        kind: spec.kind,
        validFrom: spec.validFrom,
        validTo: spec.validTo ?? null,
        reason: spec.reason,
        recordedAt: now,
      })
    ).id
  }

  return {
    company,
    user,
    department,
    workLocation,
    group,
    category,
    policy,
    categoryDefault,
    rule,
    ruleVersion,
    employee,
    membership,
    override,
  }
}

export type Builders = ReturnType<typeof createBuilders>
