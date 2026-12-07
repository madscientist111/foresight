import { z } from 'zod'
import {
  BooleanQuerySchema,
  FingerprintSchema,
  IdSchema,
  InstantSchema,
  IsoDateSchema,
  JobIdSchema,
  NameSchema,
} from './common.js'
import { CategoryDecisionSchema } from './decisions.js'
import { listQuerySchema, pageSchema } from './list.js'

// GET /api/employees/{id}
export const EmployeeParamsSchema = z.strictObject({ id: z.uuid() })

// What a single employee looks like to HR: enough to identify a person, nothing more yet.
export const EmployeeSummarySchema = z.strictObject({
  id: z.string(),
  fullName: z.string(),
  email: z.string(),
})

export type EmployeeParams = z.infer<typeof EmployeeParamsSchema>
export type EmployeeSummary = z.infer<typeof EmployeeSummarySchema>

// ISO 3166-1 alpha-2, uppercase.
const CountrySchema = z.string().regex(/^[A-Z]{2}$/)

export const EmploymentTypeSchema = z.enum(['full_time', 'part_time', 'contractor', 'intern'])
export const PayTypeSchema = z.enum(['salaried', 'hourly'])
export const PositionTypeSchema = z.enum(['ic', 'manager'])
export const WorkModeSchema = z.enum(['remote', 'office', 'hybrid'])

// Every attribute a version pins. A full set is what a hire sends; `state`, the nullable
// reference ids and `hireDate` are optional, and the server dates a hire from `validFrom`.
export const EmployeeAttributesSchema = z.strictObject({
  employmentType: EmploymentTypeSchema,
  payType: PayTypeSchema,
  country: CountrySchema,
  state: z.string().trim().min(1).max(100).nullable().optional(),
  departmentId: IdSchema,
  workLocationId: IdSchema.nullable().optional(),
  positionType: PositionTypeSchema,
  positionLevel: z.number().int().min(0).max(1000),
  workMode: WorkModeSchema,
  managerId: IdSchema.nullable().optional(),
  hireDate: IsoDateSchema.optional(),
})

// A changed version sends only what changes; the server fills the rest from the previous version.
export const EmployeeAttributesPatchSchema = EmployeeAttributesSchema.partial()

export const EmployeeVersionSchema = z.strictObject({
  id: z.string(),
  employeeId: z.string(),
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable(),
  employmentType: EmploymentTypeSchema,
  payType: PayTypeSchema,
  country: CountrySchema,
  state: z.string().nullable(),
  departmentId: z.string(),
  workLocationId: z.string().nullable(),
  positionType: PositionTypeSchema,
  positionLevel: z.number(),
  workMode: WorkModeSchema,
  managerId: z.string().nullable(),
  hireDate: IsoDateSchema,
  recordedAt: z.string(),
  supersededAt: z.string().nullable(),
})

// `not_started`: hired for a later date. `ended`: offboarded.
export const EmploymentStatusSchema = z.enum(['employed', 'not_started', 'ended'])

export const EmployeeListItemSchema = z.strictObject({
  id: z.string(),
  fullName: z.string(),
  email: z.string(),
  status: EmploymentStatusSchema,
  version: EmployeeVersionSchema.nullable(),
})

export const EmployeeListQuerySchema = listQuerySchema({
  sortBy: ['fullName', 'email', 'hireDate'],
  defaultSortBy: 'fullName',
  filters: {
    departmentId: IdSchema.optional(),
    country: CountrySchema.optional(),
    employmentType: EmploymentTypeSchema.optional(),
    managerId: IdSchema.optional(),
    asOf: IsoDateSchema.optional(),
  },
})

export const EmployeePageSchema = pageSchema(EmployeeListItemSchema)

// `knownAt` asks the question as of a past instant: what did the app believe on that date.
export const EmployeeDetailQuerySchema = z.strictObject({
  asOf: IsoDateSchema.optional(),
  knownAt: InstantSchema.optional(),
})

export const EmployeeDetailSchema = z.strictObject({
  id: z.string(),
  fullName: z.string(),
  email: z.string(),
  asOf: IsoDateSchema,
  knownAt: z.string().nullable(),
  status: EmploymentStatusSchema,
  version: EmployeeVersionSchema.nullable(),
})

export const EmployeeVersionsQuerySchema = z.strictObject({
  includeSuperseded: BooleanQuerySchema.optional(),
})

export const EmployeeVersionListSchema = z.strictObject({ items: z.array(EmployeeVersionSchema) })

// A hire preview runs the Resolver against attributes nobody has stored yet.
export const EmployeePreviewBodySchema = z.strictObject({
  attributes: EmployeeAttributesSchema,
  validFrom: IsoDateSchema,
})

export const EmployeePreviewResponseSchema = z.strictObject({
  date: IsoDateSchema,
  categories: z.array(CategoryDecisionSchema),
  fingerprint: FingerprintSchema,
})

// The write must send back the fingerprint of the preview it read, so a changed input is a 409.
export const CreateEmployeeBodySchema = z.strictObject({
  fullName: NameSchema,
  email: z.email().max(320),
  attributes: EmployeeAttributesSchema,
  validFrom: IsoDateSchema,
  fingerprint: FingerprintSchema,
})

export const CreateEmployeeResponseSchema = z.strictObject({
  employee: EmployeeSummarySchema,
  version: EmployeeVersionSchema,
  jobId: JobIdSchema,
})

// `change`: the new version starts on validFrom and the old one is trimmed to end the day before.
// `correction`: a wrong version is replaced in place.
export const VersionModeSchema = z.enum(['change', 'correction'])

export const TimelineChangeSchema = z.strictObject({
  categoryId: z.string(),
  date: IsoDateSchema,
  fromPolicyIds: z.array(z.string()),
  toPolicyIds: z.array(z.string()),
})

// A version that ends before it starts covers no days at all; refuse it as a field error.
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

const versionBodyShape = {
  attributes: EmployeeAttributesPatchSchema,
  validFrom: IsoDateSchema,
  validTo: IsoDateSchema.nullable().optional(),
  mode: VersionModeSchema,
}

export const VersionPreviewBodySchema = z
  .strictObject(versionBodyShape)
  .superRefine(endsAfterItStarts)

export const VersionPreviewResponseSchema = z.strictObject({
  changes: z.array(TimelineChangeSchema),
  fingerprint: FingerprintSchema,
})

export const VersionWriteBodySchema = z
  .strictObject({ ...versionBodyShape, fingerprint: FingerprintSchema })
  .superRefine(endsAfterItStarts)

export const VersionWriteResponseSchema = z.strictObject({
  version: EmployeeVersionSchema,
  jobId: JobIdSchema,
})

// Offboarding closes the open version after `lastDay`.
export const OffboardPreviewBodySchema = z.strictObject({ lastDay: IsoDateSchema })

export const OffboardPreviewResponseSchema = z.strictObject({
  changes: z.array(TimelineChangeSchema),
  fingerprint: FingerprintSchema,
})

export const OffboardBodySchema = z.strictObject({
  lastDay: IsoDateSchema,
  fingerprint: FingerprintSchema,
})

export const OffboardResponseSchema = z.strictObject({ jobId: JobIdSchema })

export type EmploymentType = z.infer<typeof EmploymentTypeSchema>
export type PayType = z.infer<typeof PayTypeSchema>
export type PositionType = z.infer<typeof PositionTypeSchema>
export type WorkMode = z.infer<typeof WorkModeSchema>
export type EmployeeAttributes = z.infer<typeof EmployeeAttributesSchema>
export type EmployeeAttributesPatch = z.infer<typeof EmployeeAttributesPatchSchema>
export type EmployeeVersion = z.infer<typeof EmployeeVersionSchema>
export type EmploymentStatus = z.infer<typeof EmploymentStatusSchema>
export type EmployeeListItem = z.infer<typeof EmployeeListItemSchema>
export type EmployeeListQuery = z.infer<typeof EmployeeListQuerySchema>
export type EmployeePage = z.infer<typeof EmployeePageSchema>
export type EmployeeDetailQuery = z.infer<typeof EmployeeDetailQuerySchema>
export type EmployeeDetail = z.infer<typeof EmployeeDetailSchema>
export type EmployeeVersionsQuery = z.infer<typeof EmployeeVersionsQuerySchema>
export type EmployeeVersionList = z.infer<typeof EmployeeVersionListSchema>
export type EmployeePreviewBody = z.infer<typeof EmployeePreviewBodySchema>
export type EmployeePreviewResponse = z.infer<typeof EmployeePreviewResponseSchema>
export type CreateEmployeeBody = z.infer<typeof CreateEmployeeBodySchema>
export type CreateEmployeeResponse = z.infer<typeof CreateEmployeeResponseSchema>
export type VersionMode = z.infer<typeof VersionModeSchema>
export type TimelineChange = z.infer<typeof TimelineChangeSchema>
export type VersionPreviewBody = z.infer<typeof VersionPreviewBodySchema>
export type VersionPreviewResponse = z.infer<typeof VersionPreviewResponseSchema>
export type VersionWriteBody = z.infer<typeof VersionWriteBodySchema>
export type VersionWriteResponse = z.infer<typeof VersionWriteResponseSchema>
export type OffboardPreviewBody = z.infer<typeof OffboardPreviewBodySchema>
export type OffboardPreviewResponse = z.infer<typeof OffboardPreviewResponseSchema>
export type OffboardBody = z.infer<typeof OffboardBodySchema>
export type OffboardResponse = z.infer<typeof OffboardResponseSchema>
