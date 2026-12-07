import { z } from 'zod'

// GET /api/health: liveness plus the calendar day the app currently treats as "today".
export const HealthResponseSchema = z.strictObject({
  status: z.literal('ok'),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  db: z.enum(['pglite', 'postgres']),
})

export type HealthResponse = z.infer<typeof HealthResponseSchema>
