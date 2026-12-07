/**
 * The composition root of the Step 7 read API. Each route factory builds every service from these
 * shared dependencies, exactly as the Define routes do.
 */
import type { ResolveSession } from '../api/context.js'
import type { Db } from '../db/client.js'
import {
  listChangeHistory,
  listChangesOnDatePage,
  listVisibleChangesAfter,
} from '../db/queries/assignment_changes.queries.js'
import {
  getCategoryById,
  listCategories,
  listExistingCategoryIds,
} from '../db/queries/categories.queries.js'
import { listEventsPage } from '../db/queries/events.queries.js'
import {
  getEmployeeById,
  getEmployeeByUserId,
  listEmployeeIdsPage,
  listEmployees,
  listEmployeesByIds,
  listExistingEmployeeIds,
} from '../db/queries/employees.queries.js'
import { getPolicyById, listPoliciesForCompany } from '../db/queries/policies.queries.js'
import {
  listAssignmentHistory,
  listAssignmentsCoveringDate,
  listPolicyHoldersPage,
} from '../db/queries/policy_assignments.queries.js'
import {
  getJobWithBatches,
  listFailedJobs,
  listTopLevelJobsPage,
} from '../db/queries/recompute_jobs.queries.js'
import { listRuleVersionsWithNamesByIds } from '../db/queries/rule_versions.queries.js'
import { createDerive, deriveQueries } from '../derive/load.js'
import type { Clock } from '../lib/clock.js'
import { createAttentionService } from './attention.service.js'
import { createAuditService } from './audit.service.js'
import { createFeedService } from './feed.service.js'
import { createPoliciesReadService } from './policies-read.service.js'

/** What every read route factory receives from `createApp`. */
export type ReadRouteDeps = { resolveSession: ResolveSession; db: Db; clock: Clock }

export const createReadServices = (deps: ReadRouteDeps) => {
  const { db, clock } = deps
  const derive = createDerive({ queries: deriveQueries })

  const policiesRead = createPoliciesReadService({
    db,
    clock,
    derive,
    queries: {
      employee: {
        getEmployeeById,
        getEmployeeByUserId,
        listEmployees,
        listEmployeeIdsPage,
        listExistingEmployeeIds,
      },
      category: { getCategoryById, listCategories, listExistingCategoryIds },
      policy: { getPolicyById, listPoliciesForCompany },
      assignment: {
        listAssignmentsCoveringDate,
        listAssignmentHistory,
        listPolicyHoldersPage,
      },
      change: { listChangeHistory },
      ruleVersion: { listRuleVersionsWithNamesByIds },
    },
  })

  const feed = createFeedService({
    db,
    clock,
    queries: {
      assignmentChange: { listVisibleChangesAfter, listChangesOnDatePage },
      employee: { listEmployeesByIds },
      category: { listCategories },
      policy: { listPoliciesForCompany },
    },
  })

  const audit = createAuditService({
    db,
    queries: { event: { listEventsPage }, job: { listTopLevelJobsPage, getJobWithBatches } },
  })

  const attention = createAttentionService({
    db,
    clock,
    policiesRead,
    queries: { employee: { listEmployees }, job: { listFailedJobs } },
  })

  return { policiesRead, feed, audit, attention }
}

export type ReadServices = ReturnType<typeof createReadServices>
