import { z } from 'zod'
import { IdSchema, IsoDateSchema, JobIdSchema } from './common.js'
import { EmployeeSummarySchema } from './employees.js'

// A group membership is a date range, so a rule that includes a group keeps holding for as long
// as the person was in it. `validTo` null means the membership is still open.
export const GroupMembershipSchema = z.strictObject({
  id: z.string(),
  groupId: z.string(),
  employeeId: z.string(),
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable(),
  recordedAt: z.string(),
  supersededAt: z.string().nullable(),
})

// A membership that ends before it starts covers no days at all.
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

export const AddMemberBodySchema = z
  .strictObject({
    employeeId: IdSchema,
    validFrom: IsoDateSchema,
    validTo: IsoDateSchema.nullable().optional(),
  })
  .superRefine(endsAfterItStarts)

export const AddMemberResponseSchema = z.strictObject({
  membership: GroupMembershipSchema,
  jobId: JobIdSchema,
})

// Closing a membership early; `jobId` is null when the range would not change.
export const PatchMembershipBodySchema = z.strictObject({
  validTo: IsoDateSchema.nullable(),
})

export const PatchMembershipResponseSchema = z.strictObject({
  membership: GroupMembershipSchema,
  jobId: JobIdSchema.nullable(),
})

export const GroupMembersQuerySchema = z.strictObject({ asOf: IsoDateSchema.optional() })

export const GroupMemberItemSchema = z.strictObject({
  membership: GroupMembershipSchema,
  employee: EmployeeSummarySchema,
})

export const GroupMemberListSchema = z.strictObject({ items: z.array(GroupMemberItemSchema) })

export type GroupMembership = z.infer<typeof GroupMembershipSchema>
export type AddMemberBody = z.infer<typeof AddMemberBodySchema>
export type AddMemberResponse = z.infer<typeof AddMemberResponseSchema>
export type PatchMembershipBody = z.infer<typeof PatchMembershipBodySchema>
export type PatchMembershipResponse = z.infer<typeof PatchMembershipResponseSchema>
export type GroupMembersQuery = z.infer<typeof GroupMembersQuerySchema>
export type GroupMemberItem = z.infer<typeof GroupMemberItemSchema>
export type GroupMemberList = z.infer<typeof GroupMemberListSchema>
