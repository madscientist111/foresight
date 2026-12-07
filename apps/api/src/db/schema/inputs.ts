import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { organization, user } from './auth.js'
import { timestamps } from './columns.js'
import {
  conditionGroupKindEnum,
  employmentTypeEnum,
  overrideKindEnum,
  payTypeEnum,
  positionTypeEnum,
  workModeEnum,
} from './enums.js'
import { categories, departments, groups, policies, workLocations } from './reference.js'

export const employees = pgTable(
  'employees',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    userId: text('user_id').references(() => user.id),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('employees_company_email_uq').on(t.companyId, t.email),
    uniqueIndex('employees_company_user_uq')
      .on(t.companyId, t.userId)
      .where(sql`${t.userId} is not null`),
  ],
)

// EXCLUDE employee_versions_no_overlap (company_id =, employee_id =, daterange &&)
// WHERE superseded_at IS NULL: added by a raw SQL migration.
export const employeeVersions = pgTable(
  'employee_versions',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references((): AnyPgColumn => employees.id),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    employmentType: employmentTypeEnum('employment_type').notNull(),
    payType: payTypeEnum('pay_type').notNull(),
    country: char('country', { length: 2 }).notNull(),
    state: text('state'),
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id),
    workLocationId: uuid('work_location_id').references(() => workLocations.id),
    positionType: positionTypeEnum('position_type').notNull(),
    positionLevel: integer('position_level').notNull(),
    workMode: workModeEnum('work_mode').notNull(),
    managerId: uuid('manager_id').references((): AnyPgColumn => employees.id),
    hireDate: date('hire_date', { mode: 'string' }).notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    recordedBy: text('recorded_by').references(() => user.id),
    ...timestamps(),
  },
  (t) => [
    index('employee_versions_employee_from_idx').on(t.companyId, t.employeeId, t.validFrom),
    index('employee_versions_manager_idx').on(t.companyId, t.managerId),
    index('employee_versions_hire_date_idx').on(t.companyId, t.hireDate),
    index('employee_versions_current_valid_to_idx')
      .on(t.companyId, t.validTo)
      .where(sql`${t.supersededAt} is null`),
    check(
      'employee_versions_valid_range_ck',
      sql`${t.validTo} is null or ${t.validTo} > ${t.validFrom}`,
    ),
  ],
)

// EXCLUDE group_memberships_no_overlap (company_id =, group_id =, employee_id =, daterange &&)
// WHERE superseded_at IS NULL: added by a raw SQL migration.
export const groupMemberships = pgTable(
  'group_memberships',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    index('group_memberships_employee_from_idx').on(t.companyId, t.employeeId, t.validFrom),
    index('group_memberships_current_valid_to_idx')
      .on(t.companyId, t.validTo)
      .where(sql`${t.supersededAt} is null`),
    check(
      'group_memberships_valid_range_ck',
      sql`${t.validTo} is null or ${t.validTo} > ${t.validFrom}`,
    ),
  ],
)

export const rules = pgTable('rules', {
  id: uuid('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => organization.id),
  name: text('name').notNull(),
  ...timestamps(),
})

// EXCLUDE rule_versions_no_overlap (company_id =, rule_id =, daterange &&)
// WHERE superseded_at IS NULL: added by a raw SQL migration.
export const ruleVersions = pgTable(
  'rule_versions',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => rules.id),
    version: integer('version').notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    priority: integer('priority'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    createdBy: text('created_by').references(() => user.id),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('rule_versions_rule_version_uq').on(t.companyId, t.ruleId, t.version),
    index('rule_versions_current_valid_to_idx')
      .on(t.companyId, t.validTo)
      .where(sql`${t.supersededAt} is null`),
    check(
      'rule_versions_valid_range_ck',
      sql`${t.validTo} is null or ${t.validTo} > ${t.validFrom}`,
    ),
  ],
)

export const ruleVersionPolicies = pgTable(
  'rule_version_policies',
  {
    ruleVersionId: uuid('rule_version_id')
      .notNull()
      .references(() => ruleVersions.id),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => policies.id),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    ...timestamps(),
  },
  (t) => [
    primaryKey({
      columns: [t.ruleVersionId, t.policyId],
      name: 'rule_version_policies_pkey',
    }),
  ],
)

export const ruleConditionGroups = pgTable('rule_condition_groups', {
  id: uuid('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => organization.id),
  ruleVersionId: uuid('rule_version_id')
    .notNull()
    .references(() => ruleVersions.id),
  kind: conditionGroupKindEnum('kind').notNull(),
  position: integer('position').notNull(),
  ...timestamps(),
})

export const ruleConditions = pgTable(
  'rule_conditions',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    groupId: uuid('group_id')
      .notNull()
      .references(() => ruleConditionGroups.id),
    ruleVersionId: uuid('rule_version_id')
      .notNull()
      .references(() => ruleVersions.id),
    field: text('field').notNull(),
    operator: text('operator').notNull(),
    values: jsonb('values').$type<unknown[]>().notNull(),
    position: integer('position').notNull(),
    ...timestamps(),
  },
  (t) => [index('rule_conditions_field_idx').on(t.companyId, t.field)],
)

// EXCLUDE overrides_no_overlap_per_policy (company_id =, employee_id =, policy_id =, daterange &&)
// WHERE superseded_at IS NULL, and
// EXCLUDE overrides_one_pin_per_category (company_id =, employee_id =, category_id =, daterange &&)
// WHERE superseded_at IS NULL AND kind = 'pin' AND single: added by a raw SQL migration.
export const overrides = pgTable(
  'overrides',
  {
    id: uuid('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => policies.id),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    single: boolean('single').notNull(),
    kind: overrideKindEnum('kind').notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    reason: text('reason').notNull(),
    createdBy: text('created_by').references(() => user.id),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    index('overrides_employee_from_idx').on(t.companyId, t.employeeId, t.validFrom),
    index('overrides_current_valid_to_idx')
      .on(t.companyId, t.validTo)
      .where(sql`${t.supersededAt} is null`),
    check('overrides_valid_range_ck', sql`${t.validTo} is null or ${t.validTo} > ${t.validFrom}`),
    check('overrides_block_not_single_ck', sql`not (${t.kind} = 'block' and ${t.single})`),
  ],
)

export type Employee = typeof employees.$inferSelect
export type NewEmployee = typeof employees.$inferInsert
export type EmployeeVersion = typeof employeeVersions.$inferSelect
export type NewEmployeeVersion = typeof employeeVersions.$inferInsert
export type GroupMembership = typeof groupMemberships.$inferSelect
export type NewGroupMembership = typeof groupMemberships.$inferInsert
export type Rule = typeof rules.$inferSelect
export type NewRule = typeof rules.$inferInsert
export type RuleVersion = typeof ruleVersions.$inferSelect
export type NewRuleVersion = typeof ruleVersions.$inferInsert
export type RuleVersionPolicy = typeof ruleVersionPolicies.$inferSelect
export type NewRuleVersionPolicy = typeof ruleVersionPolicies.$inferInsert
export type RuleConditionGroup = typeof ruleConditionGroups.$inferSelect
export type NewRuleConditionGroup = typeof ruleConditionGroups.$inferInsert
export type RuleCondition = typeof ruleConditions.$inferSelect
export type NewRuleCondition = typeof ruleConditions.$inferInsert
export type Override = typeof overrides.$inferSelect
export type NewOverride = typeof overrides.$inferInsert
