import { z } from 'zod'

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
