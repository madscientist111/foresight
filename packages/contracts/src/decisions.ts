import { z } from 'zod'
import { IsoDateSchema, NUL_BYTE_MESSAGE, hasNoNulByte } from './common.js'

// Mirrors apps/api/src/resolver/types.ts field for field, so a value returned by the Resolver
// parses unchanged. The web app renders these; it never recomputes them.

// A string value is stored in a rule's jsonb, which refuses a NUL byte.
export const ConditionValueSchema = z.union([
  z.string().refine(hasNoNulByte, { message: NUL_BYTE_MESSAGE }),
  z.number(),
  z.boolean(),
])

export const ConditionCheckSchema = z.strictObject({
  groupIndex: z.number().int(),
  groupKind: z.enum(['include', 'exclude']),
  field: z.string(),
  operator: z.string(),
  values: z.array(ConditionValueSchema),
  actual: z.union([ConditionValueSchema, z.array(ConditionValueSchema)]).nullable(),
  passed: z.boolean(),
})

// Every tie-break the Resolver can stop at; a candidate that lost on a pin carries 'pin'.
export const StepSchema = z.enum(['specificity', 'priority', 'effective_date', 'rule_id'])

export const CandidateSchema = z.strictObject({
  ruleId: z.string(),
  ruleName: z.string(),
  ruleVersionId: z.string(),
  policyId: z.string(),
  specificity: z.number(),
  priority: z.number().nullable(),
  validFrom: IsoDateSchema,
  checks: z.array(ConditionCheckSchema),
  lostAt: z.union([StepSchema, z.literal('pin')]).optional(),
})

export const CategoryDecisionPolicySchema = z.strictObject({
  policyId: z.string(),
  source: z.enum(['rule', 'override', 'default']),
  ruleVersionIds: z.array(z.string()),
})

export const CategoryDecisionSchema = z.strictObject({
  categoryId: z.string(),
  outcome: z.enum(['picked', 'pinned', 'default', 'gap', 'all_matches', 'none']),
  policies: z.array(CategoryDecisionPolicySchema),
  decidedAt: StepSchema.optional(),
  winnerIsArbitrary: z.boolean(),
  candidates: z.array(CandidateSchema),
  blocked: z.array(z.string()),
})

export type ConditionValue = z.infer<typeof ConditionValueSchema>
export type ConditionCheck = z.infer<typeof ConditionCheckSchema>
export type Step = z.infer<typeof StepSchema>
export type Candidate = z.infer<typeof CandidateSchema>
export type CategoryDecisionPolicy = z.infer<typeof CategoryDecisionPolicySchema>
export type CategoryDecision = z.infer<typeof CategoryDecisionSchema>
