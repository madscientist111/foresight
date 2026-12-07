import { z } from 'zod'

// Field-level validation error, as returned in Problem Details `errors`.
export const FieldErrorSchema = z.strictObject({
  path: z.string(),
  message: z.string(),
})

// RFC 9457 Problem Details, extended with a stable machine-readable `code` and the request id.
export const ProblemDetailsSchema = z.strictObject({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  code: z.string(),
  errors: z.array(FieldErrorSchema).optional(),
  requestId: z.string(),
})

export type FieldError = z.infer<typeof FieldErrorSchema>
export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>

export const PROBLEM_TYPE_BASE = 'https://errors.foresight.dev/'
