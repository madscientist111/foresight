import { z } from 'zod'
import { IdSchema, IsoDateSchema } from './common.js'
import { CategoryDecisionSchema } from './decisions.js'
import { SortOrderSchema, listQuerySchema, pageSchema } from './list.js'

// Read and audit API (Step 7). Every route here only reads: policies on a date, the explanation
// of one category, the assignment history, the change feed and its notices, the event log, the
// job list and the attention report. Nothing in this file writes.

export const AssignmentSourceSchema = z.enum(['rule', 'override', 'default'])
export const CardinalitySchema = z.enum(['one', 'many'])
// stored = read from policy_assignments (date <= today); resolved = derive + Resolver (date > today)
export const ComputedSchema = z.enum(['stored', 'resolved'])

export const CategoryViewPolicySchema = z.strictObject({
  policyId: z.string(),
  name: z.string(),
  source: AssignmentSourceSchema,
  validFrom: IsoDateSchema.optional(), // only on the stored path
  validTo: IsoDateSchema.nullable().optional(), // only on the stored path
})

export const CategoryViewSchema = z.strictObject({
  categoryId: z.string(),
  key: z.string(),
  name: z.string(),
  cardinality: CardinalitySchema,
  outcome: CategoryDecisionSchema.shape.outcome,
  policies: z.array(CategoryViewPolicySchema),
  reason: CategoryDecisionSchema,
})

export const PoliciesOnDateSchema = z.strictObject({
  date: IsoDateSchema,
  employeeId: z.string(),
  employed: z.boolean(),
  computed: ComputedSchema,
  categories: z.array(CategoryViewSchema),
  // every policy id named anywhere in `categories` (held, picked, candidates, blocked) -> name,
  // archived policies included; rule names already travel on each candidate as `ruleName`
  policyNames: z.record(z.string(), z.string()),
})

// GET /employees/{id}/policies, GET /me/policies, GET /reports/attention: ?date= (default today)
export const DateQuerySchema = z.strictObject({ date: IsoDateSchema.optional() })

// GET /employees/{id}/policies/{categoryId}/explain
export const EmployeeCategoryParamsSchema = z.strictObject({ id: IdSchema, categoryId: IdSchema })

// POST /resolve
export const ResolveRequestSchema = z.strictObject({
  date: IsoDateSchema,
  employeeIds: z.array(IdSchema).min(1).max(500).optional(),
  categoryIds: z.array(IdSchema).min(1).max(100).optional(),
  cursor: z.string().min(1).max(1000).optional(),
  limit: z.number().int().min(1).max(500).default(100),
})

export const ResolveResponseSchema = pageSchema(PoliciesOnDateSchema)

export const ExplainRuleSchema = z.strictObject({
  ruleVersionId: z.string(),
  ruleId: z.string(),
  ruleName: z.string(),
  version: z.number().int(),
})

export const ExplainResponseSchema = z.strictObject({
  date: IsoDateSchema,
  employeeId: z.string(),
  computed: ComputedSchema,
  category: CategoryViewSchema,
  // every rule version named in the reason, sorted by ruleId then version
  rules: z.array(ExplainRuleSchema),
  // every policy id named in the category view or the reason -> name
  policyNames: z.record(z.string(), z.string()),
})

// GET /employees/{id}/assignment-history?categoryId=
export const AssignmentHistoryQuerySchema = z.strictObject({ categoryId: IdSchema.optional() })

export const HistoryAssignmentSchema = z.strictObject({
  id: z.string(),
  categoryId: z.string(),
  policyId: z.string(),
  policyName: z.string(),
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable(),
  source: AssignmentSourceSchema,
  jobId: z.string().nullable(),
})

export const HistoryChangeSchema = z.strictObject({
  seq: z.number().int(),
  categoryId: z.string(),
  effectiveDate: IsoDateSchema,
  before: z.array(z.string()),
  after: z.array(z.string()),
  createdAt: z.string(),
})

export const AssignmentHistorySchema = z.strictObject({
  employeeId: z.string(),
  assignments: z.array(HistoryAssignmentSchema), // newest first: validFrom desc, id desc
  changes: z.array(HistoryChangeSchema), // newest first: seq desc
})

// GET /assignment-changes (the change feed)
const SeqCursorSchema = z.string().regex(/^\d{1,15}$/)

export const ChangeFeedQuerySchema = z.strictObject({
  cursor: SeqCursorSchema.optional(), // the last seq the consumer has seen (exclusive)
  limit: z.coerce.number().int().min(1).max(500).default(100),
  employeeId: IdSchema.optional(),
  categoryId: IdSchema.optional(),
})

export const ChangeFeedItemSchema = z.strictObject({
  seq: z.number().int(),
  employeeId: z.string(),
  categoryId: z.string(),
  effectiveDate: IsoDateSchema,
  before: z.array(z.string()),
  after: z.array(z.string()),
  createdAt: z.string(),
})

export const ChangeFeedPageSchema = z.strictObject({
  items: z.array(ChangeFeedItemSchema),
  // the last returned seq; the request cursor (or "0") when nothing new is visible
  nextCursor: z.string(),
})

// GET /notices?date=
export const NoticesQuerySchema = z.strictObject({
  date: IsoDateSchema.optional(),
  cursor: SeqCursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
})

export const NamedPolicySchema = z.strictObject({ policyId: z.string(), name: z.string() })

export const NoticeSchema = z.strictObject({
  seq: z.number().int(),
  employeeId: z.string(),
  fullName: z.string(),
  categoryId: z.string(),
  categoryName: z.string(),
  effectiveDate: IsoDateSchema,
  before: z.array(NamedPolicySchema),
  after: z.array(NamedPolicySchema),
  createdAt: z.string(),
})

export const NoticePageSchema = z.strictObject({
  date: IsoDateSchema,
  items: z.array(NoticeSchema),
  nextCursor: z.string().nullable(),
})

// GET /events
export const EventListQuerySchema = z.strictObject({
  query: z.string().trim().min(1).max(200).optional(), // case-insensitive substring over action and entity_type
  entityType: z.string().trim().min(1).max(100).optional(),
  entityId: IdSchema.optional(),
  actorId: z.string().trim().min(1).max(200).optional(),
  sortBy: z.enum(['createdAt']).default('createdAt'),
  sortOrder: SortOrderSchema.default('desc'), // newest first by default
  cursor: z.string().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
})

export const EventSchema = z.strictObject({
  id: z.string(),
  actorType: z.string(),
  actorId: z.string().nullable(),
  entityType: z.string(),
  entityId: z.string(),
  action: z.string(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
})

export const EventPageSchema = pageSchema(EventSchema)

// GET /jobs, GET /jobs/{id}
export const JobStatusSchema = z.enum(['queued', 'running', 'done', 'failed', 'merged'])

export const JobListQuerySchema = z.strictObject({
  status: JobStatusSchema.optional(), // filters on the REPORTED status (see the design note)
  cursor: z.string().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
})

export const JobBatchCountsSchema = z.strictObject({
  queued: z.number().int(),
  running: z.number().int(),
  done: z.number().int(),
  failed: z.number().int(),
})

export const JobSchema = z.strictObject({
  id: z.string(),
  status: JobStatusSchema,
  scope: z.record(z.string(), z.unknown()),
  attempts: z.number().int(),
  error: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  batches: JobBatchCountsSchema,
})

export const JobPageSchema = pageSchema(JobSchema)

// GET /reports/attention?date=
export const AttentionEntrySchema = z.strictObject({
  employeeId: z.string(),
  fullName: z.string(),
  categoryId: z.string(),
  categoryName: z.string(),
})

export const AttentionPolicyEntrySchema = z.strictObject({
  employeeId: z.string(),
  fullName: z.string(),
  categoryId: z.string(),
  categoryName: z.string(),
  policyId: z.string(),
  policyName: z.string(),
})

export const StalePinSchema = z.strictObject({
  overrideId: z.string(),
  employeeId: z.string(),
  fullName: z.string(),
  categoryId: z.string(),
  categoryName: z.string(),
  policyId: z.string(),
  policyName: z.string(),
})

export const FailedJobSchema = z.strictObject({
  id: z.string(),
  error: z.string().nullable(),
  finishedAt: z.string().nullable(),
})

export const AttentionReportSchema = z.strictObject({
  date: IsoDateSchema,
  gaps: z.array(AttentionEntrySchema),
  onDefault: z.array(AttentionPolicyEntrySchema),
  arbitraryWinners: z.array(AttentionPolicyEntrySchema),
  stalePins: z.array(StalePinSchema),
  failedJobs: z.array(FailedJobSchema),
  counts: z.strictObject({
    gaps: z.number().int(),
    onDefault: z.number().int(),
    arbitraryWinners: z.number().int(),
    stalePins: z.number().int(),
    failedJobs: z.number().int(),
  }),
})

// GET /policies/{id}/assignments?date=  ("who is paid semi-monthly")
export const PolicyHoldersQuerySchema = listQuerySchema({
  sortBy: ['fullName', 'email'] as const,
  defaultSortBy: 'fullName',
  filters: { date: IsoDateSchema.optional() },
}) // `query`: case-insensitive substring over full name and email

export const PolicyHolderSchema = z.strictObject({
  employeeId: z.string(),
  fullName: z.string(),
  email: z.string(),
  source: AssignmentSourceSchema,
  validFrom: IsoDateSchema.optional(), // stored path only
  validTo: IsoDateSchema.nullable().optional(), // stored path only
})

export const PolicyHolderPageSchema = pageSchema(PolicyHolderSchema)

export type AssignmentSource = z.infer<typeof AssignmentSourceSchema>
export type Cardinality = z.infer<typeof CardinalitySchema>
export type Computed = z.infer<typeof ComputedSchema>
export type CategoryViewPolicy = z.infer<typeof CategoryViewPolicySchema>
export type CategoryView = z.infer<typeof CategoryViewSchema>
export type PoliciesOnDate = z.infer<typeof PoliciesOnDateSchema>
export type DateQuery = z.infer<typeof DateQuerySchema>
export type EmployeeCategoryParams = z.infer<typeof EmployeeCategoryParamsSchema>
export type ResolveRequest = z.infer<typeof ResolveRequestSchema>
export type ResolveRequestInput = z.input<typeof ResolveRequestSchema>
export type ResolveResponse = z.infer<typeof ResolveResponseSchema>
export type ExplainRule = z.infer<typeof ExplainRuleSchema>
export type ExplainResponse = z.infer<typeof ExplainResponseSchema>
export type AssignmentHistoryQuery = z.infer<typeof AssignmentHistoryQuerySchema>
export type HistoryAssignment = z.infer<typeof HistoryAssignmentSchema>
export type HistoryChange = z.infer<typeof HistoryChangeSchema>
export type AssignmentHistory = z.infer<typeof AssignmentHistorySchema>
export type ChangeFeedQuery = z.infer<typeof ChangeFeedQuerySchema>
export type ChangeFeedItem = z.infer<typeof ChangeFeedItemSchema>
export type ChangeFeedPage = z.infer<typeof ChangeFeedPageSchema>
export type NoticesQuery = z.infer<typeof NoticesQuerySchema>
export type NamedPolicy = z.infer<typeof NamedPolicySchema>
export type Notice = z.infer<typeof NoticeSchema>
export type NoticePage = z.infer<typeof NoticePageSchema>
export type EventListQuery = z.infer<typeof EventListQuerySchema>
export type Event = z.infer<typeof EventSchema>
export type EventPage = z.infer<typeof EventPageSchema>
export type JobStatus = z.infer<typeof JobStatusSchema>
export type JobListQuery = z.infer<typeof JobListQuerySchema>
export type JobBatchCounts = z.infer<typeof JobBatchCountsSchema>
export type Job = z.infer<typeof JobSchema>
export type JobPage = z.infer<typeof JobPageSchema>
export type AttentionEntry = z.infer<typeof AttentionEntrySchema>
export type AttentionPolicyEntry = z.infer<typeof AttentionPolicyEntrySchema>
export type StalePin = z.infer<typeof StalePinSchema>
export type FailedJob = z.infer<typeof FailedJobSchema>
export type AttentionReport = z.infer<typeof AttentionReportSchema>
export type PolicyHoldersQuery = z.infer<typeof PolicyHoldersQuerySchema>
export type PolicyHolder = z.infer<typeof PolicyHolderSchema>
export type PolicyHolderPage = z.infer<typeof PolicyHolderPageSchema>
