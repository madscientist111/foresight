import { pgEnum } from 'drizzle-orm/pg-core'

export const cardinalityEnum = pgEnum('cardinality', ['one', 'many'])

export const conditionGroupKindEnum = pgEnum('condition_group_kind', ['include', 'exclude'])

export const overrideKindEnum = pgEnum('override_kind', ['pin', 'block'])

export const assignmentSourceEnum = pgEnum('assignment_source', ['rule', 'override', 'default'])

export const jobStatusEnum = pgEnum('job_status', ['queued', 'running', 'done', 'failed', 'merged'])

export const memberRoleEnum = pgEnum('member_role', ['owner', 'hr_admin', 'employee'])

export const employmentTypeEnum = pgEnum('employment_type', [
  'full_time',
  'part_time',
  'contractor',
  'intern',
])

export const positionTypeEnum = pgEnum('position_type', ['ic', 'manager'])

export const payTypeEnum = pgEnum('pay_type', ['salaried', 'hourly'])

export const workModeEnum = pgEnum('work_mode', ['remote', 'office', 'hybrid'])

export const actorTypeEnum = pgEnum('actor_type', ['user', 'system'])
