import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  index,
  jsonb,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core'
import { organization } from './auth.js'
import { timestamps } from './columns.js'
import { assignmentSourceEnum } from './enums.js'
import { employees } from './inputs.js'
import { categories, policies } from './reference.js'
import { events, recomputeJobs } from './system.js'

// EXCLUDE policy_assignments_one_per_category (company_id =, employee_id =, category_id =, daterange &&)
// WHERE single, and
// EXCLUDE policy_assignments_no_overlap_per_policy (company_id =, employee_id =, policy_id =, daterange &&):
// added by a raw SQL migration.
export const policyAssignments = pgTable(
  'policy_assignments',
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
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    source: assignmentSourceEnum('source').notNull(),
    reason: jsonb('reason').$type<Record<string, unknown>>().notNull(),
    jobId: uuid('job_id').references(() => recomputeJobs.id),
    ...timestamps(),
  },
  (t) => [
    index('policy_assignments_employee_from_idx').on(t.companyId, t.employeeId, t.validFrom),
    index('policy_assignments_policy_from_idx').on(t.companyId, t.policyId, t.validFrom),
    check(
      'policy_assignments_valid_range_ck',
      sql`${t.validTo} is null or ${t.validTo} > ${t.validFrom}`,
    ),
  ],
)

export const assignmentChanges = pgTable(
  'assignment_changes',
  {
    seq: bigint('seq', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    companyId: text('company_id')
      .notNull()
      .references(() => organization.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    effectiveDate: date('effective_date', { mode: 'string' }).notNull(),
    before: jsonb('before').$type<string[]>().notNull(),
    after: jsonb('after').$type<string[]>().notNull(),
    jobId: uuid('job_id').references(() => recomputeJobs.id),
    causeEventId: uuid('cause_event_id').references(() => events.id),
    ...timestamps(),
  },
  (t) => [
    index('assignment_changes_seq_idx').on(t.companyId, t.seq),
    index('assignment_changes_effective_idx').on(t.companyId, t.effectiveDate),
    index('assignment_changes_employee_category_idx').on(t.companyId, t.employeeId, t.categoryId),
  ],
)

export type PolicyAssignment = typeof policyAssignments.$inferSelect
export type NewPolicyAssignment = typeof policyAssignments.$inferInsert
export type AssignmentChange = typeof assignmentChanges.$inferSelect
export type NewAssignmentChange = typeof assignmentChanges.$inferInsert
