import { z } from 'zod'

// GET /api/me: who the caller is, which company the session is in, and the employee record that
// belongs to this login in that company (null for HR-only logins).
export const MeResponseSchema = z.strictObject({
  user: z.strictObject({
    id: z.string(),
    email: z.string(),
    name: z.string(),
  }),
  company: z.strictObject({
    id: z.string(),
    name: z.string(),
    timezone: z.string(),
  }),
  role: z.enum(['owner', 'hr_admin', 'employee']),
  employeeId: z.string().nullable(),
})

export type MeResponse = z.infer<typeof MeResponseSchema>
