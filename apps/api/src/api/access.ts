import { requireRole } from './pipeline.js'

/**
 * Route access rule (LLD): owner and hr_admin call everything; employee only `/api/me/*`.
 * Route-specific exceptions are written at the route, not by widening these two.
 */
export const hrOnly = requireRole('owner', 'hr_admin')

export const anyMember = requireRole('owner', 'hr_admin', 'employee')
