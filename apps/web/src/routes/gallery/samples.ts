import type { Candidate, CategoryDecision, CategoryView, Job } from '@foresight/contracts'
import { makeApiError } from '@/lib/api'
import type { Lookups, Person } from '@/lib/lookups'

// Realistic sample data for the design-system gallery (seed names, made-up ids). Nothing here
// is fetched; the gallery only shows how the shared components look.

const id = (n: number) => `0190f000-0000-7000-8000-${String(n).padStart(12, '0')}`

export const ids = {
  engineering: id(1),
  sales: id(2),
  sfHq: id(3),
  figmaBeta: id(4),
  ana: id(5),
  priya: id(10),
  sam: id(11),
  omar: id(12),
  lukas: id(13),
  maya: id(14),
  dana: id(15),
  grace: id(16),
  paySchedule: id(20),
  appAccess: id(21),
  holidays: id(22),
  vacation: id(23),
  weekly: id(30),
  biWeekly: id(31),
  semiMonthly: id(32),
  monthly: id(33),
  slack: id(34),
  github: id(35),
  figma: id(36),
  salesforce: id(37),
  vacation20: id(38),
  executive: id(39),
}

export const policyNames: Record<string, string> = {
  [ids.weekly]: 'Weekly',
  [ids.biWeekly]: 'Bi-weekly',
  [ids.semiMonthly]: 'Semi-monthly',
  [ids.monthly]: 'Monthly',
  [ids.slack]: 'Slack',
  [ids.github]: 'GitHub',
  [ids.figma]: 'Figma',
  [ids.salesforce]: 'Salesforce',
  [ids.vacation20]: '20 days',
  [ids.executive]: 'Executive flexible',
}

const category = (categoryId: string, key: string, name: string, cardinality: 'one' | 'many') => ({
  id: categoryId,
  key,
  name,
  cardinality,
})

export const lookups: Lookups = {
  departments: new Map([
    [ids.engineering, 'Engineering'],
    [ids.sales, 'Sales'],
  ]),
  workLocations: new Map([[ids.sfHq, 'SF HQ']]),
  groups: new Map([[ids.figmaBeta, 'Figma beta']]),
  employees: new Map([
    [ids.ana, 'Ana Garcia'],
    [ids.priya, 'Priya Sharma'],
    [ids.sam, 'Sam Lee'],
  ]),
  categories: new Map([
    [ids.paySchedule, category(ids.paySchedule, 'pay_schedule', 'Pay schedule', 'one')],
    [ids.appAccess, category(ids.appAccess, 'app_access', 'App access', 'many')],
  ]),
  policies: new Map(
    Object.entries(policyNames).map(([policyId, name]) => [
      policyId,
      { id: policyId, categoryId: ids.paySchedule, name, config: {}, archivedAt: null },
    ]),
  ),
}

const include = (
  field: string,
  operator: string,
  values: (string | number | boolean)[],
  actual: string | number | boolean,
) => ({
  groupIndex: 0,
  groupKind: 'include' as const,
  field,
  operator,
  values,
  actual,
  passed: true,
})

const candidate = (fields: Partial<Candidate> & Pick<Candidate, 'ruleName' | 'policyId'>) => ({
  ruleId: id(100 + fields.ruleName.length),
  ruleVersionId: id(200 + fields.ruleName.length),
  specificity: 1,
  priority: null,
  validFrom: '2020-01-01',
  checks: [],
  ...fields,
})

const californiaSemiMonthly = candidate({
  ruleName: 'California semi-monthly',
  ruleVersionId: id(201),
  policyId: ids.semiMonthly,
  specificity: 2,
  checks: [include('country', 'is', ['US'], 'US'), include('state', 'is', ['CA'], 'CA')],
})

const usBiWeekly = candidate({
  ruleName: 'US bi-weekly',
  ruleVersionId: id(202),
  policyId: ids.biWeekly,
  priority: 10,
  validFrom: '2024-01-01',
  checks: [include('country', 'is', ['US'], 'US')],
})

/** Priya, pay schedule: the more specific California rule wins. */
export const prioritySpecificity: CategoryDecision = {
  categoryId: ids.paySchedule,
  outcome: 'picked',
  policies: [{ policyId: ids.semiMonthly, source: 'rule', ruleVersionIds: [id(201)] }],
  decidedAt: 'specificity',
  winnerIsArbitrary: false,
  candidates: [californiaSemiMonthly, { ...usBiWeekly, lostAt: 'specificity' }],
  blocked: [],
}

export const priyaView: CategoryView = {
  categoryId: ids.paySchedule,
  key: 'pay_schedule',
  name: 'Pay schedule',
  cardinality: 'one',
  outcome: 'picked',
  policies: [{ policyId: ids.semiMonthly, name: 'Semi-monthly', source: 'rule' }],
  reason: prioritySpecificity,
}

/** Omar, pay schedule: HR pinned Monthly ("contract says monthly"). */
export const pinnedDecision: CategoryDecision = {
  categoryId: ids.paySchedule,
  outcome: 'pinned',
  policies: [{ policyId: ids.monthly, source: 'override', ruleVersionIds: [] }],
  winnerIsArbitrary: false,
  candidates: [{ ...usBiWeekly, lostAt: 'pin' }],
  blocked: [],
}

/** Lukas, holiday calendar: no rule for Germany and no company default. */
export const gapDecision: CategoryDecision = {
  categoryId: ids.holidays,
  outcome: 'gap',
  policies: [],
  winnerIsArbitrary: false,
  candidates: [],
  blocked: [],
}

/** Maya, pay schedule: no rule for the UK, so the company default applies. */
export const defaultDecision: CategoryDecision = {
  categoryId: ids.paySchedule,
  outcome: 'default',
  policies: [{ policyId: ids.monthly, source: 'default', ruleVersionIds: [] }],
  winnerIsArbitrary: false,
  candidates: [],
  blocked: [],
}

/** Two rules with the same conditions, no priority, same start: the older one wins by default. */
export const tieDecision: CategoryDecision = {
  categoryId: ids.paySchedule,
  outcome: 'picked',
  policies: [{ policyId: ids.weekly, source: 'rule', ruleVersionIds: [id(203)] }],
  decidedAt: 'rule_id',
  winnerIsArbitrary: true,
  candidates: [
    candidate({
      ruleName: 'US hourly weekly',
      ruleVersionId: id(203),
      policyId: ids.weekly,
      specificity: 2,
      checks: [
        include('country', 'is', ['US'], 'US'),
        include('pay_type', 'is', ['hourly'], 'hourly'),
      ],
    }),
    candidate({
      ruleName: 'Hourly bi-weekly',
      ruleVersionId: id(204),
      policyId: ids.biWeekly,
      specificity: 2,
      lostAt: 'rule_id',
      checks: [
        include('pay_type', 'is', ['hourly'], 'hourly'),
        include('department_id', 'is', [ids.engineering], ids.engineering),
      ],
    }),
  ],
  blocked: [],
}

/** Grace, vacation: the executive rule has the higher priority. */
export const priorityDecision: CategoryDecision = {
  categoryId: ids.vacation,
  outcome: 'picked',
  policies: [{ policyId: ids.executive, source: 'rule', ruleVersionIds: [id(205)] }],
  decidedAt: 'priority',
  winnerIsArbitrary: false,
  candidates: [
    candidate({
      ruleName: 'Executive vacation',
      ruleVersionId: id(205),
      policyId: ids.executive,
      priority: 1,
      checks: [include('position_level', 'gte', [80], 90)],
    }),
    candidate({
      ruleName: 'Two-year vacation',
      ruleVersionId: id(206),
      policyId: ids.vacation20,
      priority: 5,
      lostAt: 'priority',
      checks: [include('tenure_months', 'gte', [24], 95)],
    }),
  ],
  blocked: [],
}

/** Sam, app access (any number): three rules match, HR removed Figma. */
export const manyDecision: CategoryDecision = {
  categoryId: ids.appAccess,
  outcome: 'all_matches',
  policies: [
    { policyId: ids.slack, source: 'rule', ruleVersionIds: [id(207)] },
    { policyId: ids.salesforce, source: 'rule', ruleVersionIds: [id(208)] },
  ],
  winnerIsArbitrary: false,
  candidates: [
    candidate({ ruleName: 'Everyone basics', ruleVersionId: id(207), policyId: ids.slack }),
    candidate({
      ruleName: 'Sales tools',
      ruleVersionId: id(208),
      policyId: ids.salesforce,
      checks: [include('department_id', 'is', [ids.sales], ids.sales)],
    }),
    candidate({
      ruleName: 'Design tools',
      ruleVersionId: id(209),
      policyId: ids.figma,
      checks: [include('group', 'is', [ids.figmaBeta], ids.figmaBeta)],
    }),
  ],
  blocked: [ids.figma],
}

export const people: Person[] = [
  { id: ids.priya, name: 'Priya Sharma' },
  { id: ids.sam, name: 'Sam Lee' },
  { id: ids.omar, name: 'Omar Haddad' },
  { id: ids.lukas, name: 'Lukas Weber' },
  { id: ids.maya, name: 'Maya Patel' },
  { id: ids.dana, name: 'Dana Kim' },
  { id: ids.grace, name: 'Grace Chen' },
]

const job = (fields: Partial<Job>): Job => ({
  id: id(300),
  status: 'running',
  scope: { type: 'rule', ruleId: id(201), from: '2026-12-06' },
  attempts: 0,
  error: null,
  createdAt: '2026-12-06T22:05:00.000Z',
  finishedAt: null,
  batches: { queued: 0, running: 0, done: 0, failed: 0 },
  ...fields,
})

export const jobs: { label: string; job: Job }[] = [
  { label: 'Waiting', job: job({ status: 'queued' }) },
  {
    label: 'Running, 3 of 5 batches',
    job: job({ batches: { queued: 1, running: 1, done: 3, failed: 0 } }),
  },
  {
    label: 'Running, no batches',
    job: job({ scope: { type: 'employees', ids: [id(10)], from: '2026-12-06' } }),
  },
  { label: 'Done', job: job({ status: 'done', finishedAt: '2026-12-06T22:05:04.000Z' }) },
  {
    label: 'Failed',
    job: job({ id: id(301), status: 'failed', attempts: 5, error: 'boom' }),
  },
  { label: 'Merged', job: job({ status: 'merged' }) },
]

export const stalePreviewError = makeApiError({
  title: 'Stale preview',
  status: 409,
  code: 'stale_preview',
  requestId: '0190f3a2-7c41-7d1e-9b8a-5c1f2e3d4a5b',
})

export const priorityRequiredError = makeApiError({
  title: 'Priority required',
  status: 422,
  code: 'priority_required',
  requestId: 'req-demo-42',
  detail: 'This rule ties with "US bi-weekly" for 4 people.',
})

export const validationError = makeApiError({
  title: 'Validation failed',
  status: 422,
  code: 'validation_error',
  requestId: 'req-demo-43',
  errors: [
    { path: 'body.attributes.country', message: 'Pick a country' },
    { path: 'body.validFrom', message: 'Enter a start date' },
  ],
})

export const networkError = makeApiError({
  title: 'Network error',
  status: 0,
  code: 'network_error',
  requestId: null,
})
