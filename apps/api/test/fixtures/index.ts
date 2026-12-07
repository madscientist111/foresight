import type { Auth } from '../../src/auth/auth.js'
import { createBuilders } from '../../src/db/builders.js'
import type { Executor } from '../../src/db/types.js'

export type {
  Builders,
  CategoryRef,
  CompanyRef,
  ConditionSpec,
  ConditionValue,
  EmployeeAttrs,
  EmployeeVersionSpec,
  PolicyRef,
  RuleVersionSpec,
} from '../../src/db/builders.js'

/** The pinned demo clock, so fixture rows never depend on the wall clock. */
const DEFAULT_NOW = new Date('2026-12-06T12:00:00Z')

/** Builders for one test file: fresh ids, a fixed `recorded_at`, writes through the query modules. */
export const createFixtures = (ex: Executor, opts: { now?: Date; auth?: Auth } = {}) =>
  createBuilders(ex, { now: opts.now ?? DEFAULT_NOW, auth: opts.auth })
