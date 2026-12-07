import { z } from 'zod'
import {
  BooleanQuerySchema,
  FingerprintSchema,
  IdSchema,
  IsoDateSchema,
  JobIdSchema,
  NameSchema,
} from './common.js'
import { ConditionValueSchema } from './decisions.js'
import { listQuerySchema, pageSchema } from './list.js'

// Rules: a dated, versioned "who gets which policy". Field and operator are plain strings here on
// purpose: an unknown field or a wrong operator is a business error (422 `invalid_rule` with the
// field catalogue's message), not a schema error.

export const RuleConditionSchema = z.strictObject({
  field: z.string().min(1).max(64),
  operator: z.string().min(1).max(32),
  values: z.array(ConditionValueSchema).max(500),
})

export const RuleConditionGroupSchema = z.strictObject({
  kind: z.enum(['include', 'exclude']),
  conditions: z.array(RuleConditionSchema).max(50),
})

// A range that ends before it starts covers no days at all; refuse it as a field error.
const endsAfterItStarts = (
  body: { validFrom: string; validTo?: string | null },
  ctx: z.RefinementCtx,
): void => {
  if (body.validTo != null && body.validTo <= body.validFrom) {
    ctx.addIssue({
      code: 'custom',
      message: 'validTo must be after validFrom',
      path: ['validTo'],
    })
  }
}

/** What HR edits: one version of a rule. `priority` null ranks after every number. */
export const RuleDraftSchema = z
  .strictObject({
    name: NameSchema,
    policyIds: z.array(IdSchema).max(100),
    validFrom: IsoDateSchema,
    validTo: IsoDateSchema.nullable().optional(),
    priority: z.number().int().min(0).max(1_000_000).nullable().optional(),
    groups: z.array(RuleConditionGroupSchema).max(50),
  })
  .superRefine(endsAfterItStarts)

export const RuleEndSchema = z.strictObject({ validTo: IsoDateSchema })

/** Preview a new rule (`draft`), a new version of `ruleId` (`ruleId` + `draft`) or ending it. */
export const RulePreviewBodySchema = z.union([
  z.strictObject({ ruleId: IdSchema.optional(), draft: RuleDraftSchema }),
  z.strictObject({ ruleId: IdSchema, end: RuleEndSchema }),
])

export const RulePreviewChangeSchema = z.strictObject({
  employeeId: z.string(),
  categoryId: z.string(),
  fromPolicyIds: z.array(z.string()),
  toPolicyIds: z.array(z.string()),
})

// `wins` / `loses`: how the draft ranks against that rule for `count` employees in a `one`
// category; `tie`: only the rule-id tie-break separates them and they give different policies.
export const RuleOverlapSchema = z.strictObject({
  ruleId: z.string(),
  ruleName: z.string(),
  outcome: z.enum(['wins', 'loses', 'tie']),
  count: z.number().int(),
})

export const RulePreviewResponseSchema = z.strictObject({
  evaluatedOn: IsoDateSchema,
  matchCount: z.number().int(),
  changes: z.array(RulePreviewChangeSchema),
  overlaps: z.array(RuleOverlapSchema),
  warnings: z.array(z.string()),
  fingerprint: FingerprintSchema,
})

export const CreateRuleBodySchema = z.strictObject({
  draft: RuleDraftSchema,
  fingerprint: FingerprintSchema,
})

// `expectedVersion` is the rule's `latestVersion` the client saw; anything else is 409.
export const RuleVersionWriteBodySchema = z.strictObject({
  draft: RuleDraftSchema,
  fingerprint: FingerprintSchema,
  expectedVersion: z.number().int().min(1),
})

export const RuleWriteResponseSchema = z.strictObject({
  ruleId: z.string(),
  versionId: z.string(),
  jobId: JobIdSchema,
})

export const EndRuleBodySchema = z.strictObject({
  validTo: IsoDateSchema,
  fingerprint: FingerprintSchema,
})

export const EndRuleResponseSchema = z.strictObject({
  versionId: z.string(),
  jobId: JobIdSchema,
})

// Reads.

export const RuleStatusSchema = z.enum(['live', 'ended', 'scheduled'])

export const RuleVersionSchema = z.strictObject({
  id: z.string(),
  ruleId: z.string(),
  version: z.number().int(),
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable(),
  priority: z.number().int().nullable(),
  policyIds: z.array(z.string()),
  groups: z.array(RuleConditionGroupSchema),
  recordedAt: z.string(),
  supersededAt: z.string().nullable(),
})

// `latestVersion` is the highest version number the rule has ever had (superseded rows included):
// the value a new version must send as `expectedVersion`.
export const RuleSummarySchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  latestVersion: z.number().int(),
  status: RuleStatusSchema,
  policyIds: z.array(z.string()),
})

export const RuleDetailSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  latestVersion: z.number().int(),
  status: RuleStatusSchema,
  versions: z.array(RuleVersionSchema),
})

export const RuleListQuerySchema = listQuerySchema({
  sortBy: ['name'],
  defaultSortBy: 'name',
  filters: {
    categoryId: IdSchema.optional(),
    policyId: IdSchema.optional(),
    status: RuleStatusSchema.optional(),
  },
})

export const RulePageSchema = pageSchema(RuleSummarySchema)

export const RuleVersionsQuerySchema = z.strictObject({
  includeSuperseded: BooleanQuerySchema.optional(),
})

export const RuleVersionListSchema = z.strictObject({ items: z.array(RuleVersionSchema) })

export type RuleCondition = z.infer<typeof RuleConditionSchema>
export type RuleConditionGroup = z.infer<typeof RuleConditionGroupSchema>
export type RuleDraft = z.infer<typeof RuleDraftSchema>
export type RuleEnd = z.infer<typeof RuleEndSchema>
export type RulePreviewBody = z.infer<typeof RulePreviewBodySchema>
export type RulePreviewChange = z.infer<typeof RulePreviewChangeSchema>
export type RuleOverlap = z.infer<typeof RuleOverlapSchema>
export type RulePreviewResponse = z.infer<typeof RulePreviewResponseSchema>
export type CreateRuleBody = z.infer<typeof CreateRuleBodySchema>
export type RuleVersionWriteBody = z.infer<typeof RuleVersionWriteBodySchema>
export type RuleWriteResponse = z.infer<typeof RuleWriteResponseSchema>
export type EndRuleBody = z.infer<typeof EndRuleBodySchema>
export type EndRuleResponse = z.infer<typeof EndRuleResponseSchema>
export type RuleStatus = z.infer<typeof RuleStatusSchema>
export type RuleVersionView = z.infer<typeof RuleVersionSchema>
export type RuleSummary = z.infer<typeof RuleSummarySchema>
export type RuleDetail = z.infer<typeof RuleDetailSchema>
export type RuleListQuery = z.infer<typeof RuleListQuerySchema>
export type RulePage = z.infer<typeof RulePageSchema>
export type RuleVersionsQuery = z.infer<typeof RuleVersionsQuerySchema>
export type RuleVersionList = z.infer<typeof RuleVersionListSchema>

// Overrides: HR's per-person exception, a pin (always give this policy) or a block (never give it,
// `many` categories only). `categoryId` is copied from the policy on the server.

export const OverrideKindSchema = z.enum(['pin', 'block'])

export const OverrideSchema = z.strictObject({
  id: z.string(),
  employeeId: z.string(),
  policyId: z.string(),
  categoryId: z.string(),
  kind: OverrideKindSchema,
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable(),
  reason: z.string(),
  recordedAt: z.string(),
  supersededAt: z.string().nullable(),
})

export const CreateOverrideBodySchema = z
  .strictObject({
    employeeId: IdSchema,
    policyId: IdSchema,
    kind: OverrideKindSchema,
    validFrom: IsoDateSchema,
    validTo: IsoDateSchema.nullable().optional(),
    reason: z.string().trim().min(1).max(1000),
  })
  .superRefine(endsAfterItStarts)

export const CreateOverrideResponseSchema = z.strictObject({
  override: OverrideSchema,
  jobId: JobIdSchema,
})

// Moving an override's end; `jobId` is null when the end would not change.
export const PatchOverrideBodySchema = z.strictObject({ validTo: IsoDateSchema.nullable() })

export const PatchOverrideResponseSchema = z.strictObject({
  override: OverrideSchema,
  jobId: JobIdSchema.nullable(),
})

export const EmployeeOverridesQuerySchema = z.strictObject({
  includeEnded: BooleanQuerySchema.optional(),
})

export const OverrideListSchema = z.strictObject({ items: z.array(OverrideSchema) })

export type OverrideKind = z.infer<typeof OverrideKindSchema>
export type OverrideView = z.infer<typeof OverrideSchema>
export type CreateOverrideBody = z.infer<typeof CreateOverrideBodySchema>
export type CreateOverrideResponse = z.infer<typeof CreateOverrideResponseSchema>
export type PatchOverrideBody = z.infer<typeof PatchOverrideBodySchema>
export type PatchOverrideResponse = z.infer<typeof PatchOverrideResponseSchema>
export type EmployeeOverridesQuery = z.infer<typeof EmployeeOverridesQuerySchema>
export type OverrideList = z.infer<typeof OverrideListSchema>

// Category defaults: the policy a `one` category falls back to when no rule gives one. A new range
// is spliced over the current defaults ("the default changes from 1 Mar").

export const CategoryDefaultSchema = z.strictObject({
  id: z.string(),
  categoryId: z.string(),
  policyId: z.string(),
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable(),
  recordedAt: z.string(),
  supersededAt: z.string().nullable(),
})

export const CreateCategoryDefaultBodySchema = z
  .strictObject({
    policyId: IdSchema,
    validFrom: IsoDateSchema,
    validTo: IsoDateSchema.nullable().optional(),
  })
  .superRefine(endsAfterItStarts)

export const CreateCategoryDefaultResponseSchema = z.strictObject({
  default: CategoryDefaultSchema,
  jobId: JobIdSchema,
})

export const CategoryDefaultListSchema = z.strictObject({ items: z.array(CategoryDefaultSchema) })

export type CategoryDefaultView = z.infer<typeof CategoryDefaultSchema>
export type CreateCategoryDefaultBody = z.infer<typeof CreateCategoryDefaultBodySchema>
export type CreateCategoryDefaultResponse = z.infer<typeof CreateCategoryDefaultResponseSchema>
export type CategoryDefaultList = z.infer<typeof CategoryDefaultListSchema>
