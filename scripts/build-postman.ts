// Builds the Postman collection and environment for the Foresight API as data, then writes
// docs/postman/foresight.postman_collection.json and docs/postman/foresight.postman_environment.json.
//
//   node scripts/build-postman.ts                       write both files
//   node scripts/build-postman.ts --check-openapi <url>  list the routes of <url> the collection misses
//
// Run the collection against a fresh server (`npm start`):
//   pnpm dlx newman run docs/postman/foresight.postman_collection.json \
//     -e docs/postman/foresight.postman_environment.json
//
// Requests chain through collection variables set in test scripts. Seed ids are UUIDv7 made at
// start-up, so folder 0 looks every seed record up by name instead of hard-coding ids.

import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

type Method = 'GET' | 'POST' | 'PATCH'

type ReqSpec = {
  name: string
  method: Method
  path: string
  body?: unknown
  headers?: Record<string, string>
  pre?: string[]
  tests: string[]
  description?: string
}

type FolderSpec = { name: string; description?: string; items: ReqSpec[] }

type Header = { key: string; value: string }

type PostmanItem = {
  name: string
  event: { listen: 'prerequest' | 'test'; script: { type: string; exec: string[] } }[]
  request: {
    method: Method
    header: Header[]
    body?: { mode: 'raw'; raw: string; options: { raw: { language: 'json' } } }
    url: { raw: string; host: string[]; path: string[]; query?: Header[] }
    description?: string
  }
}

// Every route the API serves under /api (GET /api/openapi.json lists all but the last three).
const KNOWN_ROUTES = [
  'GET /api/health',
  'GET /api/me',
  'GET /api/departments',
  'POST /api/departments',
  'POST /api/departments/{id}/archive',
  'GET /api/work-locations',
  'POST /api/work-locations',
  'POST /api/work-locations/{id}/archive',
  'GET /api/groups',
  'POST /api/groups',
  'POST /api/groups/{id}/archive',
  'GET /api/categories',
  'POST /api/categories',
  'GET /api/policies',
  'POST /api/policies',
  'POST /api/policies/{id}/archive',
  'GET /api/rule-fields',
  'GET /api/employees',
  'POST /api/employees',
  'GET /api/employees/{id}',
  'GET /api/employees/{id}/versions',
  'POST /api/employees/{id}/versions',
  'POST /api/employees/preview',
  'POST /api/employees/{id}/versions/preview',
  'POST /api/employees/{id}/offboard/preview',
  'POST /api/employees/{id}/offboard',
  'POST /api/groups/{id}/members',
  'GET /api/groups/{id}/members',
  'PATCH /api/group-memberships/{id}',
  'POST /api/rules/preview',
  'POST /api/rules',
  'GET /api/rules',
  'POST /api/rules/{id}/versions',
  'GET /api/rules/{id}/versions',
  'POST /api/rules/{id}/end',
  'GET /api/rules/{id}',
  'POST /api/overrides',
  'PATCH /api/overrides/{id}',
  'GET /api/employees/{id}/overrides',
  'POST /api/categories/{id}/defaults',
  'GET /api/categories/{id}/defaults',
  'GET /api/employees/{id}/policies',
  'GET /api/employees/{id}/policies/{categoryId}/explain',
  'GET /api/employees/{id}/assignment-history',
  'POST /api/resolve',
  'GET /api/me/policies',
  'GET /api/policies/{id}/assignments',
  'GET /api/assignment-changes',
  'GET /api/notices',
  'GET /api/events',
  'GET /api/jobs',
  'GET /api/jobs/{id}',
  'GET /api/reports/attention',
  'POST /api/admin/nightly',
  'GET /api/openapi.json',
  'POST /api/auth/sign-in/email',
  'POST /api/auth/organization/set-active',
]

// Collection variables the requests set and read.
const VARIABLES = [
  'runTag',
  'acmeOrgId',
  'globexOrgId',
  'employeeId',
  'samId',
  'omarId',
  'kenjiId',
  'lukasId',
  'newHireId',
  'tempEmployeeId',
  'payCatId',
  'vacationCatId',
  'holidayCatId',
  'appCatId',
  'categoryId',
  'oneCategoryId',
  'semiMonthlyId',
  'biWeeklyId',
  'monthlyId',
  'weeklyId',
  'usHolidaysId',
  'twentyDaysId',
  'slackId',
  'policyId',
  'planAId',
  'tempPolicyId',
  'engineeringId',
  'salesId',
  'usBiWeeklyRuleId',
  'ruleId',
  'tempRuleId',
  'tempDepartmentId',
  'tempLocationId',
  'tempGroupId',
  'membershipId',
  'overrideId',
  'fingerprint',
  'expectedVersion',
  'jobId',
  'cursor',
  'knownAt',
  'pollCount',
]

// ---------------------------------------------------------------------------------------------
// The DSL: req(...) and folder(...), plus helpers that write test-script lines.

const req = (
  name: string,
  method: Method,
  path: string,
  tests: string[],
  extra: Partial<Pick<ReqSpec, 'body' | 'headers' | 'pre' | 'description'>> = {},
): ReqSpec => ({ name, method, path, tests, ...extra })

const folder = (name: string, items: ReqSpec[], description?: string): FolderSpec => ({
  name,
  items,
  description,
})

const q = (value: unknown): string => JSON.stringify(value)

// A body value written without quotes, for numbers held in a variable: num('expectedVersion').
const num = (variable: string): string => `__num:${variable}__`

const test = (label: string, body: string): string => `pm.test(${q(label)}, () => { ${body} });`

const status = (code: number): string =>
  test(`status ${code}`, `pm.response.to.have.status(${code});`)

const expectEq = (label: string, expr: string, value: unknown): string =>
  test(label, `pm.expect(${expr}).to.eql(${q(value)});`)

// Like expectEq, but the expected value is itself a script expression, e.g. v("employeeId").
const expectSame = (label: string, expr: string, valueExpr: string): string =>
  test(label, `pm.expect(${expr}).to.eql(${valueExpr});`)

const expectTrue = (label: string, expr: string): string =>
  test(label, `pm.expect(${expr}, ${q(label)}).to.equal(true);`)

const problem = (code: number, problemCode: string): string[] => [
  status(code),
  expectEq(`code is ${problemCode}`, 'b.code', problemCode),
  test('problem details carry the request id', 'pm.expect(b.requestId).to.be.a("string");'),
]

const save = (variable: string, expr: string): string =>
  `pm.collectionVariables.set(${q(variable)}, ${expr});`

const isPage = (): string =>
  test(
    'a page of items',
    'pm.expect(b.items).to.be.an("array"); pm.expect(b).to.have.property("nextCursor");',
  )

// Helpers every test script starts with: the parsed body, a variable getter and lookups.
const SCRIPT_HEADER = [
  'const b = (() => { try { return pm.response.json(); } catch (e) { return null; } })();',
  'const v = (name) => pm.variables.get(name);',
  'const named = (items, name) => (items || []).find((x) => x.name === name || x.fullName === name || x.email === name);',
  'const cat = (view, id) => (view.categories || []).find((c) => c.categoryId === id);',
]

// ---------------------------------------------------------------------------------------------
// Reusable request builders.

const signIn = (who: string, emailVar: string): ReqSpec =>
  req(
    `Sign in as ${who}`,
    'POST',
    '/api/auth/sign-in/email',
    [status(200), expectSame('signed in as the right user', 'b.user.email', `v(${q(emailVar)})`)],
    {
      body: { email: `{{${emailVar}}}`, password: '{{password}}' },
      description:
        'better-auth sets the session cookie; the cookie jar sends it on every later request. Signing in again replaces it.',
    },
  )

const pollJob = (name: string, then: string[] = []): ReqSpec =>
  req(
    name,
    'GET',
    '/api/jobs/{{jobId}}',
    [
      status(200),
      test('job status is known', 'pm.expect(["queued", "running", "done"]).to.include(b.status);'),
      'const n = Number(pm.collectionVariables.get("pollCount") || 0);',
      `if (b.status !== "done" && n < 40) { pm.collectionVariables.set("pollCount", n + 1); pm.execution.setNextRequest(${q(name)}); }`,
      'else { pm.collectionVariables.set("pollCount", 0); pm.test("job done", () => pm.expect(b.status).to.eql("done")); }',
      ...then,
    ],
    {
      pre: [
        'if (Number(pm.collectionVariables.get("pollCount") || 0) > 0) { setTimeout(() => {}, 300); }',
      ],
      description:
        'Repeats itself (pm.execution.setNextRequest) until the job reports done, at most 40 times.',
    },
  )

const hireAttributes = (validFrom: string) => ({
  attributes: {
    employmentType: 'full_time',
    payType: 'salaried',
    country: 'US',
    state: 'CA',
    departmentId: '{{engineeringId}}',
    positionType: 'ic',
    positionLevel: 40,
    workMode: 'office',
  },
  validFrom,
})

// The demo rule: a `many` category perk for Engineering. Preview and save send the same draft.
const demoDraft = {
  name: 'Engineering gym {{runTag}}',
  policyIds: ['{{policyId}}'],
  validFrom: '2026-12-01',
  groups: [
    {
      kind: 'include',
      conditions: [{ field: 'department_id', operator: 'is', values: ['{{engineeringId}}'] }],
    },
  ],
}

const demoDraftV2 = {
  ...demoDraft,
  validFrom: '2027-01-01',
  groups: [
    {
      kind: 'include',
      conditions: [
        {
          field: 'department_id',
          operator: 'any_of',
          values: ['{{engineeringId}}', '{{salesId}}'],
        },
      ],
    },
  ],
}

// Same specificity (1), priority (none) and start (2020-01-01) as "UK holidays", other policy.
const tieDraft = {
  name: 'GB on US holidays {{runTag}}',
  policyIds: ['{{usHolidaysId}}'],
  validFrom: '2020-01-01',
  priority: null,
  groups: [{ kind: 'include', conditions: [{ field: 'country', operator: 'is', values: ['GB'] }] }],
}

const throwawayDraft = {
  name: 'GB perk {{runTag}}',
  policyIds: ['{{policyId}}'],
  validFrom: '2026-12-01',
  groups: [{ kind: 'include', conditions: [{ field: 'country', operator: 'is', values: ['GB'] }] }],
}

const throwawayDraftV2 = {
  ...throwawayDraft,
  validFrom: '2027-02-01',
  groups: [
    {
      kind: 'include',
      conditions: [{ field: 'country', operator: 'any_of', values: ['GB', 'DE'] }],
    },
  ],
}

const saveFingerprint = [
  test('fingerprint is sha256 hex', 'pm.expect(b.fingerprint).to.match(/^[0-9a-f]{64}$/);'),
  save('fingerprint', 'b.fingerprint'),
]

const saveLatestVersion = (name: string, ruleVar: string): ReqSpec =>
  req(name, 'GET', `/api/rules/{{${ruleVar}}}`, [
    status(200),
    test('latestVersion is a number', 'pm.expect(b.latestVersion).to.be.a("number");'),
    save('expectedVersion', 'b.latestVersion'),
  ])

// ---------------------------------------------------------------------------------------------
// Folders.

const signInFolder = folder(
  '0 Sign in',
  [
    {
      ...signIn('HR (hr@acme.test)', 'hrEmail'),
      pre: ['pm.collectionVariables.set("runTag", String(Date.now()));'],
    },
    req('Who am I (HR)', 'GET', '/api/me', [
      status(200),
      expectEq('role is hr_admin', 'b.role', 'hr_admin'),
      expectEq('company is Acme', 'b.company.name', 'Acme Inc'),
      expectEq('HR has no employee record', 'b.employeeId', null),
      save('acmeOrgId', 'b.company.id'),
    ]),
    req('Look up seed employees', 'GET', '/api/employees?limit=100', [
      status(200),
      ...[
        ['employeeId', 'priya@acme.test'],
        ['samId', 'sam@acme.test'],
        ['omarId', 'omar@acme.test'],
        ['kenjiId', 'kenji@acme.test'],
        ['lukasId', 'lukas@acme.test'],
      ].flatMap(([variable, email]) => [
        expectTrue(`found ${email}`, `Boolean(named(b.items, ${q(email)}))`),
        save(variable as string, `named(b.items, ${q(email)}).id`),
      ]),
    ]),
    req('Look up categories', 'GET', '/api/categories', [
      status(200),
      ...[
        ['payCatId', 'pay_schedule'],
        ['vacationCatId', 'vacation'],
        ['holidayCatId', 'holiday_calendar'],
        ['appCatId', 'app_access'],
      ].flatMap(([variable, key]) => [
        expectTrue(`found ${key}`, `b.items.some((c) => c.key === ${q(key)})`),
        save(variable as string, `b.items.find((c) => c.key === ${q(key)}).id`),
      ]),
    ]),
    req('Look up policies', 'GET', '/api/policies?limit=100', [
      status(200),
      ...[
        ['semiMonthlyId', 'Semi-monthly'],
        ['biWeeklyId', 'Bi-weekly'],
        ['monthlyId', 'Monthly'],
        ['weeklyId', 'Weekly'],
        ['usHolidaysId', 'US holidays'],
        ['twentyDaysId', '20 days'],
        ['slackId', 'Slack'],
      ].flatMap(([variable, name]) => [
        expectTrue(`found ${name}`, `Boolean(named(b.items, ${q(name)}))`),
        save(variable as string, `named(b.items, ${q(name)}).id`),
      ]),
    ]),
    req('Look up departments', 'GET', '/api/departments', [
      status(200),
      expectTrue('found Engineering', 'Boolean(named(b.items, "Engineering"))'),
      save('engineeringId', 'named(b.items, "Engineering").id'),
      save('salesId', 'named(b.items, "Sales").id'),
    ]),
    req('Look up rules', 'GET', '/api/rules?query=US%20bi-weekly', [
      status(200),
      expectTrue('found US bi-weekly', 'Boolean(named(b.items, "US bi-weekly"))'),
      save('usBiWeeklyRuleId', 'named(b.items, "US bi-weekly").id'),
    ]),
  ],
  'Signs in as HR and looks up the seed records the later requests need.',
)

const storyFolder = folder(
  '1 Demo story',
  [
    req('Health', 'GET', '/api/health', [
      status(200),
      expectEq('status ok', 'b.status', 'ok'),
      test('today is a date', 'pm.expect(b.today).to.match(/^\\d{4}-\\d{2}-\\d{2}$/);'),
    ]),
    req("Priya's policies today", 'GET', '/api/employees/{{employeeId}}/policies', [
      status(200),
      expectEq('employed', 'b.employed', true),
      expectEq('read from stored assignments', 'b.computed', 'stored'),
      expectEq(
        'pay schedule is Semi-monthly',
        'cat(b, v("payCatId")).policies.map((p) => p.name)',
        ['Semi-monthly'],
      ),
    ]),
    req(
      'Explain Priya pay schedule',
      'GET',
      '/api/employees/{{employeeId}}/policies/{{payCatId}}/explain',
      [
        status(200),
        expectEq('winner Semi-monthly', 'b.category.policies[0].name', 'Semi-monthly'),
        expectEq('decided at specificity', 'b.category.reason.decidedAt', 'specificity'),
        expectTrue(
          'US bi-weekly lost at specificity',
          'b.category.reason.candidates.some((c) => c.ruleName === "US bi-weekly" && c.lostAt === "specificity")',
        ),
        expectTrue(
          'rules lists California semi-monthly',
          'b.rules.some((r) => r.ruleName === "California semi-monthly")',
        ),
      ],
      {
        description:
          'California semi-monthly (3 conditions) beats US bi-weekly (1) on specificity.',
      },
    ),
    req(
      'New hire preview',
      'POST',
      '/api/employees/preview',
      [
        status(200),
        expectEq('previewed on the start date', 'b.date', '2027-01-05'),
        expectSame(
          'pay schedule would be Semi-monthly',
          'b.categories.find((c) => c.categoryId === v("payCatId")).policies.map((p) => p.policyId)',
          '[v("semiMonthlyId")]',
        ),
        ...saveFingerprint,
      ],
      { body: hireAttributes('2027-01-05') },
    ),
    req(
      'Create new hire',
      'POST',
      '/api/employees',
      [
        status(201),
        test('employee created', 'pm.expect(b.employee.id).to.be.a("string");'),
        expectEq('version starts on 2027-01-05', 'b.version.validFrom', '2027-01-05'),
        save('newHireId', 'b.employee.id'),
        save('jobId', 'b.jobId'),
      ],
      {
        body: {
          fullName: 'Jordan Blake {{runTag}}',
          email: 'new.hire.{{runTag}}@acme.test',
          ...hireAttributes('2027-01-05'),
          fingerprint: '{{fingerprint}}',
        },
      },
    ),
    req(
      'New hire on 2026-12-20 (not employed yet)',
      'GET',
      '/api/employees/{{newHireId}}/policies?date=2026-12-20',
      [
        status(200),
        expectEq('not employed', 'b.employed', false),
        expectEq('no categories', 'b.categories', []),
      ],
    ),
    req('New hire on 2027-01-05', 'GET', '/api/employees/{{newHireId}}/policies?date=2027-01-05', [
      status(200),
      expectEq('employed', 'b.employed', true),
      expectEq('future date is resolved', 'b.computed', 'resolved'),
      expectEq('pay schedule Semi-monthly', 'cat(b, v("payCatId")).policies.map((p) => p.name)', [
        'Semi-monthly',
      ]),
    ]),
    req(
      'Create a many category',
      'POST',
      '/api/categories',
      [
        status(201),
        expectEq('cardinality many', 'b.cardinality', 'many'),
        save('categoryId', 'b.id'),
      ],
      { body: { key: 'perks_{{runTag}}', name: 'Perks {{runTag}}', cardinality: 'many' } },
    ),
    req(
      'Create a policy in it',
      'POST',
      '/api/policies',
      [
        status(201),
        expectSame('in the new category', 'b.categoryId', 'v("categoryId")'),
        save('policyId', 'b.id'),
      ],
      {
        body: {
          categoryId: '{{categoryId}}',
          name: 'Gym stipend {{runTag}}',
          config: { monthlyUsd: 50 },
        },
      },
    ),
    req(
      'Preview a rule giving it',
      'POST',
      '/api/rules/preview',
      [
        status(200),
        test('matches Engineering', 'pm.expect(b.matchCount).to.be.above(0);'),
        test('shows changes', 'pm.expect(b.changes.length).to.be.above(0);'),
        expectTrue(
          'Priya gets the stipend',
          'b.changes.some((c) => c.employeeId === v("employeeId") && c.toPolicyIds.includes(v("policyId")))',
        ),
        expectEq('no overlaps in a many category', 'b.overlaps', []),
        ...saveFingerprint,
      ],
      { body: { draft: demoDraft } },
    ),
    req(
      'Save the rule with the fingerprint',
      'POST',
      '/api/rules',
      [
        status(201),
        test(
          'rule and job ids',
          'pm.expect(b.ruleId).to.be.a("string"); pm.expect(b.jobId).to.be.a("string");',
        ),
        save('ruleId', 'b.ruleId'),
        save('jobId', 'b.jobId'),
      ],
      { body: { draft: demoDraft, fingerprint: '{{fingerprint}}' } },
    ),
    pollJob('Poll the rule job until done'),
    req("Priya's policies after the rule", 'GET', '/api/employees/{{employeeId}}/policies', [
      status(200),
      expectSame(
        'Priya holds the stipend',
        'cat(b, v("categoryId")).policies.map((p) => p.policyId)',
        '[v("policyId")]',
      ),
      expectEq('given by a rule', 'cat(b, v("categoryId")).policies[0].source', 'rule'),
    ]),
    req('Audit events for the rule', 'GET', '/api/events?entityType=rule&entityId={{ruleId}}', [
      status(200),
      expectEq('one event', 'b.items.length', 1),
      expectEq('rule.created', 'b.items[0].action', 'rule.created'),
    ]),
    req(
      'Preview a new rule version',
      'POST',
      '/api/rules/preview',
      [
        status(200),
        expectEq('evaluated on its start', 'b.evaluatedOn', '2027-01-01'),
        ...saveFingerprint,
      ],
      { body: { ruleId: '{{ruleId}}', draft: demoDraftV2 } },
    ),
    saveLatestVersion('Read latestVersion before saving', 'ruleId'),
    req(
      'Save the version',
      'POST',
      '/api/rules/{{ruleId}}/versions',
      [status(201), save('jobId', 'b.jobId')],
      {
        body: {
          draft: demoDraftV2,
          fingerprint: '{{fingerprint}}',
          expectedVersion: num('expectedVersion'),
        },
      },
    ),
    req(
      'Conflict: stale expectedVersion',
      'POST',
      '/api/rules/{{ruleId}}/versions',
      problem(409, 'version_conflict'),
      {
        body: {
          draft: demoDraftV2,
          fingerprint: '{{fingerprint}}',
          expectedVersion: num('expectedVersion'),
        },
        description:
          'The same save again: expectedVersion still names the version before the save.',
      },
    ),
    saveLatestVersion('Reload latestVersion after the conflict', 'ruleId'),
    req(
      'Conflict: retried write with the old fingerprint',
      'POST',
      '/api/rules/{{ruleId}}/versions',
      problem(409, 'stale_preview'),
      {
        body: {
          draft: demoDraftV2,
          fingerprint: '{{fingerprint}}',
          expectedVersion: num('expectedVersion'),
        },
        description: 'expectedVersion is current now, but the rule changed since the preview.',
      },
    ),
    req(
      'Preview a tying rule',
      'POST',
      '/api/rules/preview',
      [
        status(200),
        expectTrue(
          'ties with UK holidays',
          'b.overlaps.some((o) => o.ruleName === "UK holidays" && o.outcome === "tie")',
        ),
        ...saveFingerprint,
      ],
      { body: { draft: tieDraft } },
    ),
    req('Conflict: tie needs a priority', 'POST', '/api/rules', problem(422, 'priority_required'), {
      body: { draft: tieDraft, fingerprint: '{{fingerprint}}' },
    }),
    req(
      'Conflict: second pin on Omar pay schedule',
      'POST',
      '/api/overrides',
      problem(409, 'override_conflict'),
      {
        body: {
          employeeId: '{{omarId}}',
          policyId: '{{weeklyId}}',
          kind: 'pin',
          validFrom: '2026-06-01',
          reason: 'second pin',
        },
        description: 'Omar already has a Monthly pin from 2025-01-01.',
      },
    ),
    req(
      'Correction preview (Kenji level 45 for Jan-May 2026)',
      'POST',
      '/api/employees/{{kenjiId}}/versions/preview',
      [
        status(200),
        expectTrue(
          'Kenji loses Figma for the corrected range',
          'b.changes.some((c) => c.date === "2026-01-01" && c.categoryId === v("appCatId"))',
        ),
        ...saveFingerprint,
      ],
      {
        pre: ['pm.collectionVariables.set("knownAt", new Date(Date.now() - 1000).toISOString());'],
        body: {
          attributes: { positionLevel: 45 },
          validFrom: '2026-01-01',
          validTo: '2026-06-01',
          mode: 'correction',
        },
      },
    ),
    req(
      'Correction save',
      'POST',
      '/api/employees/{{kenjiId}}/versions',
      [
        status(201),
        expectEq('corrected level', 'b.version.positionLevel', 45),
        expectEq('corrected range ends 2026-06-01', 'b.version.validTo', '2026-06-01'),
      ],
      {
        body: {
          attributes: { positionLevel: 45 },
          validFrom: '2026-01-01',
          validTo: '2026-06-01',
          mode: 'correction',
          fingerprint: '{{fingerprint}}',
        },
      },
    ),
    req('Kenji on 2026-03-01 now', 'GET', '/api/employees/{{kenjiId}}?asOf=2026-03-01', [
      status(200),
      expectEq('level 45', 'b.version.positionLevel', 45),
    ]),
    req(
      'Kenji on 2026-03-01 as known before the correction',
      'GET',
      '/api/employees/{{kenjiId}}?asOf=2026-03-01&knownAt={{knownAt}}',
      [
        status(200),
        expectEq('level 65 as believed then', 'b.version.positionLevel', 65),
        test('knownAt echoed', 'pm.expect(b.knownAt).to.be.a("string");'),
      ],
    ),
    req(
      'Nightly 2026-12-07',
      'POST',
      '/api/admin/nightly',
      [
        status(200),
        expectEq('ran 2026-12-07', 'b.runDates', ['2026-12-07']),
        expectEq('today moved', 'b.today', '2026-12-07'),
      ],
      { body: { date: '2026-12-07' } },
    ),
    req(
      "Sam's vacation on 2026-12-07",
      'GET',
      '/api/employees/{{samId}}/policies?date=2026-12-07',
      [
        status(200),
        expectEq(
          'Sam has 20 days (24 months tenure)',
          'cat(b, v("vacationCatId")).policies.map((p) => p.name)',
          ['20 days'],
        ),
      ],
    ),
    req('Notices for 2026-12-07', 'GET', '/api/notices?date=2026-12-07', [
      status(200),
      expectEq('date', 'b.date', '2026-12-07'),
      expectTrue(
        'Sam vacation 15 -> 20 days',
        'b.items.some((n) => n.fullName === "Sam Lee" && n.categoryName === "Vacation" && n.after.some((p) => p.name === "20 days"))',
      ),
    ]),
    req(
      'Nightly 2026-12-07 again (nothing to do)',
      'POST',
      '/api/admin/nightly',
      [
        status(200),
        expectEq('no run dates', 'b.runDates', []),
        expectEq('no jobs', 'b.jobIds', []),
      ],
      { body: { date: '2026-12-07' } },
    ),
    req('Change feed', 'GET', '/api/assignment-changes?limit=5', [
      status(200),
      test(
        'items and a string cursor',
        'pm.expect(b.items).to.be.an("array"); pm.expect(b.nextCursor).to.be.a("string");',
      ),
      test('at most 5', 'pm.expect(b.items.length).to.be.at.most(5);'),
      save('cursor', 'b.nextCursor'),
    ]),
    req('Change feed with cursor', 'GET', '/api/assignment-changes?cursor={{cursor}}&limit=5', [
      status(200),
      test(
        'only rows after the cursor',
        'b.items.forEach((i) => pm.expect(i.seq).to.be.above(Number(v("cursor"))));',
      ),
      test(
        'cursor never moves back',
        'pm.expect(Number(b.nextCursor)).to.be.at.least(Number(v("cursor")));',
      ),
    ]),
    req('Attention report', 'GET', '/api/reports/attention', [
      status(200),
      expectTrue(
        'Lukas has no holiday calendar',
        'b.gaps.some((g) => g.fullName === "Lukas Weber" && g.categoryId === v("holidayCatId"))',
      ),
      expectSame('counts match', 'b.counts.gaps', 'b.gaps.length'),
    ]),
    signIn('Priya', 'priyaEmail'),
    req('Priya reads her own policies', 'GET', '/api/me/policies', [
      status(200),
      expectSame('her own record', 'b.employeeId', 'v("employeeId")'),
      expectEq(
        'pay schedule Semi-monthly',
        'cat(b, v("payCatId")).policies[0].name',
        'Semi-monthly',
      ),
    ]),
    req('Priya cannot list employees', 'GET', '/api/employees', [
      status(403),
      test('problem code', 'pm.expect(b.code).to.be.a("string");'),
    ]),
    signIn('Globex HR', 'globexEmail'),
    req('Who am I (Globex HR)', 'GET', '/api/me', [
      status(200),
      test('company is Globex', 'pm.expect(b.company.name).to.match(/Globex/);'),
      save('globexOrgId', 'b.company.id'),
    ]),
    req(
      'Globex HR cannot see an Acme employee',
      'GET',
      '/api/employees/{{employeeId}}',
      problem(404, 'not_found'),
    ),
    req(
      'Tracing: X-Request-Id echoed',
      'GET',
      '/api/employees/{{employeeId}}',
      [
        status(404),
        expectEq('header echoed', 'pm.response.headers.get("X-Request-Id")', 'demo-1'),
        expectEq('body requestId echoed', 'b.requestId', 'demo-1'),
      ],
      { headers: { 'X-Request-Id': 'demo-1' } },
    ),
    signIn('HR again', 'hrEmail'),
  ],
  'The README walkthrough as requests. Run against a fresh server: the nightly step moves "today" from 2026-12-06 to 2026-12-07.',
)

const departmentsFolder = folder('Departments', [
  req('List departments', 'GET', '/api/departments?query=eng', [
    status(200),
    isPage(),
    expectTrue('finds Engineering', 'Boolean(named(b.items, "Engineering"))'),
  ]),
  req(
    'List departments sorted, one per page',
    'GET',
    '/api/departments?sortBy=name&sortOrder=desc&limit=1',
    [
      status(200),
      expectEq('one item', 'b.items.length', 1),
      test('has a next cursor', 'pm.expect(b.nextCursor).to.be.a("string");'),
    ],
  ),
  req(
    'Create department',
    'POST',
    '/api/departments',
    [status(201), expectEq('not archived', 'b.archivedAt', null), save('tempDepartmentId', 'b.id')],
    { body: { name: 'Research {{runTag}}' } },
  ),
  req('Create duplicate department', 'POST', '/api/departments', problem(409, 'duplicate'), {
    body: { name: 'Research {{runTag}}' },
  }),
  req(
    'Create department with an unknown field',
    'POST',
    '/api/departments',
    problem(422, 'validation_error'),
    {
      body: { name: 'X', color: 'red' },
    },
  ),
  req('Archive department', 'POST', '/api/departments/{{tempDepartmentId}}/archive', [
    status(200),
    test('archived', 'pm.expect(b.archivedAt).to.be.a("string");'),
  ]),
])

const locationsFolder = folder('Work locations', [
  req('List work locations in the US', 'GET', '/api/work-locations?country=US', [
    status(200),
    isPage(),
    test('all US', 'b.items.forEach((l) => pm.expect(l.country).to.eql("US"));'),
  ]),
  req(
    'Create work location',
    'POST',
    '/api/work-locations',
    [status(201), expectEq('state', 'b.state', 'NY'), save('tempLocationId', 'b.id')],
    { body: { name: 'NYC {{runTag}}', country: 'US', state: 'NY' } },
  ),
  req(
    'Create work location with a bad country',
    'POST',
    '/api/work-locations',
    problem(422, 'validation_error'),
    {
      body: { name: 'Nowhere', country: 'usa' },
    },
  ),
  req('Archive work location', 'POST', '/api/work-locations/{{tempLocationId}}/archive', [
    status(200),
    test('archived', 'pm.expect(b.archivedAt).to.be.a("string");'),
  ]),
])

const groupsFolder = folder('Groups and memberships', [
  req('List groups', 'GET', '/api/groups', [
    status(200),
    isPage(),
    expectTrue('finds Figma beta', 'Boolean(named(b.items, "Figma beta"))'),
  ]),
  req('Create group', 'POST', '/api/groups', [status(201), save('tempGroupId', 'b.id')], {
    body: { name: 'Book club {{runTag}}' },
  }),
  req(
    'Add a member',
    'POST',
    '/api/groups/{{tempGroupId}}/members',
    [
      status(201),
      expectSame('member is Kenji', 'b.membership.employeeId', 'v("kenjiId")'),
      save('membershipId', 'b.membership.id'),
    ],
    { body: { employeeId: '{{kenjiId}}', validFrom: '2026-12-01' } },
  ),
  req('List members', 'GET', '/api/groups/{{tempGroupId}}/members', [
    status(200),
    expectTrue('Kenji listed', 'b.items.some((i) => i.employee.id === v("kenjiId"))'),
  ]),
  req(
    'End the membership',
    'PATCH',
    '/api/group-memberships/{{membershipId}}',
    [status(200), expectEq('ends 2027-01-01', 'b.membership.validTo', '2027-01-01')],
    { body: { validTo: '2027-01-01' } },
  ),
  req('Archive group', 'POST', '/api/groups/{{tempGroupId}}/archive', [
    status(200),
    test('archived', 'pm.expect(b.archivedAt).to.be.a("string");'),
  ]),
  req(
    'Add a member to an archived group',
    'POST',
    '/api/groups/{{tempGroupId}}/members',
    problem(422, 'group_archived'),
    { body: { employeeId: '{{samId}}', validFrom: '2026-12-01' } },
  ),
])

const categoriesFolder = folder('Categories and defaults', [
  req('List categories', 'GET', '/api/categories?sortBy=name', [
    status(200),
    isPage(),
    expectTrue(
      'pay schedule is one',
      'b.items.some((c) => c.key === "pay_schedule" && c.cardinality === "one")',
    ),
  ]),
  req(
    'Create a one category',
    'POST',
    '/api/categories',
    [
      status(201),
      expectEq('cardinality one', 'b.cardinality', 'one'),
      save('oneCategoryId', 'b.id'),
    ],
    { body: { key: 'parking_{{runTag}}', name: 'Parking {{runTag}}', cardinality: 'one' } },
  ),
  req('Create a duplicate category key', 'POST', '/api/categories', problem(409, 'duplicate'), {
    body: { key: 'parking_{{runTag}}', name: 'Parking again', cardinality: 'one' },
  }),
  req(
    'Create a policy for the default',
    'POST',
    '/api/policies',
    [status(201), save('planAId', 'b.id')],
    {
      body: { categoryId: '{{oneCategoryId}}', name: 'Street parking {{runTag}}' },
    },
  ),
  req(
    'Set the category default',
    'POST',
    '/api/categories/{{oneCategoryId}}/defaults',
    [
      status(201),
      expectSame('default policy', 'b.default.policyId', 'v("planAId")'),
      test('queues a job', 'pm.expect(b.jobId).to.be.a("string");'),
    ],
    { body: { policyId: '{{planAId}}', validFrom: '2026-01-01' } },
  ),
  req('List category defaults', 'GET', '/api/categories/{{oneCategoryId}}/defaults', [
    status(200),
    expectTrue('the default is listed', 'b.items.some((d) => d.policyId === v("planAId"))'),
  ]),
  req(
    'Default on a many category',
    'POST',
    '/api/categories/{{categoryId}}/defaults',
    problem(422, 'default_on_many_category'),
    { body: { policyId: '{{policyId}}', validFrom: '2026-01-01' } },
  ),
])

const policiesFolder = folder('Policies and holders', [
  req('List pay schedule policies', 'GET', '/api/policies?categoryId={{payCatId}}', [
    status(200),
    isPage(),
    expectEq('four pay schedules', 'b.items.map((p) => p.name).sort()', [
      'Bi-weekly',
      'Monthly',
      'Semi-monthly',
      'Weekly',
    ]),
  ]),
  req('Create a policy', 'POST', '/api/policies', [status(201), save('tempPolicyId', 'b.id')], {
    body: { categoryId: '{{categoryId}}', name: 'Bike stipend {{runTag}}' },
  }),
  req('Archive the policy', 'POST', '/api/policies/{{tempPolicyId}}/archive', [
    status(200),
    test('archived', 'pm.expect(b.archivedAt).to.be.a("string");'),
  ]),
  req(
    'Archive a policy in use',
    'POST',
    '/api/policies/{{monthlyId}}/archive',
    problem(409, 'policy_in_use'),
  ),
  req(
    'Who is paid semi-monthly',
    'GET',
    '/api/policies/{{semiMonthlyId}}/assignments?sortBy=fullName',
    [
      status(200),
      isPage(),
      expectTrue('Priya is', 'b.items.some((h) => h.employeeId === v("employeeId"))'),
    ],
  ),
])

const ruleFieldsFolder = folder('Rule fields', [
  req('Rule field catalogue', 'GET', '/api/rule-fields', [
    status(200),
    expectTrue(
      'tenure_months with gte',
      'b.some((f) => f.field === "tenure_months" && f.operators.includes("gte"))',
    ),
  ]),
])

const employeesFolder = folder('Employees', [
  req('Search employees', 'GET', '/api/employees?query=priya', [
    status(200),
    isPage(),
    expectEq('only Priya', 'b.items.map((e) => e.fullName)', ['Priya Sharma']),
  ]),
  req(
    'List employees by hire date',
    'GET',
    '/api/employees?sortBy=hireDate&sortOrder=asc&limit=3',
    [status(200), expectEq('three', 'b.items.length', 3)],
  ),
  req(
    'List employees with an unknown parameter',
    'GET',
    '/api/employees?colour=red',
    problem(422, 'validation_error'),
  ),
  req('Get Priya', 'GET', '/api/employees/{{employeeId}}', [
    status(200),
    expectEq('name', 'b.fullName', 'Priya Sharma'),
    expectEq('employed', 'b.status', 'employed'),
  ]),
  req('Priya versions', 'GET', '/api/employees/{{employeeId}}/versions', [
    status(200),
    expectEq('Sales then Engineering', 'b.items.map((x) => x.validFrom)', [
      '2023-03-01',
      '2024-06-01',
    ]),
  ]),
  req(
    'Hire preview (throwaway)',
    'POST',
    '/api/employees/preview',
    [status(200), ...saveFingerprint],
    {
      body: hireAttributes('2026-11-01'),
    },
  ),
  req(
    'Hire (throwaway)',
    'POST',
    '/api/employees',
    [status(201), save('tempEmployeeId', 'b.employee.id')],
    {
      body: {
        fullName: 'Temp Worker {{runTag}}',
        email: 'temp.{{runTag}}@acme.test',
        ...hireAttributes('2026-11-01'),
        fingerprint: '{{fingerprint}}',
      },
    },
  ),
  req('Hire with a stale fingerprint', 'POST', '/api/employees', problem(409, 'stale_preview'), {
    body: {
      fullName: 'Stale Worker {{runTag}}',
      email: 'stale.{{runTag}}@acme.test',
      ...hireAttributes('2026-11-01'),
      fingerprint: '0'.repeat(64),
    },
  }),
  req(
    'Version change preview',
    'POST',
    '/api/employees/{{tempEmployeeId}}/versions/preview',
    [
      status(200),
      test('changes listed', 'pm.expect(b.changes).to.be.an("array");'),
      ...saveFingerprint,
    ],
    { body: { attributes: { payType: 'hourly' }, validFrom: '2026-12-01', mode: 'change' } },
  ),
  req(
    'Version change save',
    'POST',
    '/api/employees/{{tempEmployeeId}}/versions',
    [status(201), expectEq('hourly', 'b.version.payType', 'hourly')],
    {
      body: {
        attributes: { payType: 'hourly' },
        validFrom: '2026-12-01',
        mode: 'change',
        fingerprint: '{{fingerprint}}',
      },
    },
  ),
  req(
    'Throwaway versions',
    'GET',
    '/api/employees/{{tempEmployeeId}}/versions?includeSuperseded=true',
    [
      status(200),
      test(
        'current versions split on 2026-12-01',
        'pm.expect(b.items.filter((x) => !x.supersededAt).map((x) => x.validFrom)).to.include.members(["2026-11-01", "2026-12-01"]);',
      ),
    ],
  ),
  req(
    'Offboard preview',
    'POST',
    '/api/employees/{{tempEmployeeId}}/offboard/preview',
    [status(200), ...saveFingerprint],
    { body: { lastDay: '2026-12-31' } },
  ),
  req(
    'Offboard',
    'POST',
    '/api/employees/{{tempEmployeeId}}/offboard',
    [status(200), test('queues a job', 'pm.expect(b.jobId).to.be.a("string");')],
    { body: { lastDay: '2026-12-31', fingerprint: '{{fingerprint}}' } },
  ),
  req('Throwaway after offboarding', 'GET', '/api/employees/{{tempEmployeeId}}?asOf=2027-01-01', [
    status(200),
    expectEq('ended', 'b.status', 'ended'),
  ]),
])

const rulesFolder = folder('Rules', [
  req('List live rules', 'GET', '/api/rules?status=live&limit=100', [
    status(200),
    isPage(),
    test('all live', 'b.items.forEach((r) => pm.expect(r.status).to.eql("live"));'),
  ]),
  req('Get US bi-weekly', 'GET', '/api/rules/{{usBiWeeklyRuleId}}', [
    status(200),
    expectEq('two versions', 'b.versions.map((x) => x.version)', [1, 2]),
    expectEq('latestVersion 2', 'b.latestVersion', 2),
  ]),
  req(
    'US bi-weekly versions',
    'GET',
    '/api/rules/{{usBiWeeklyRuleId}}/versions?includeSuperseded=true',
    [status(200), expectEq('v2 priority 10', 'b.items.find((x) => x.version === 2).priority', 10)],
  ),
  req('Preview a throwaway rule', 'POST', '/api/rules/preview', [status(200), ...saveFingerprint], {
    body: { draft: throwawayDraft },
  }),
  req(
    'Create the throwaway rule',
    'POST',
    '/api/rules',
    [status(201), save('tempRuleId', 'b.ruleId'), save('jobId', 'b.jobId')],
    { body: { draft: throwawayDraft, fingerprint: '{{fingerprint}}' } },
  ),
  req('Invalid rule field', 'POST', '/api/rules/preview', problem(422, 'invalid_rule'), {
    body: {
      draft: {
        ...throwawayDraft,
        groups: [
          { kind: 'include', conditions: [{ field: 'shoe_size', operator: 'is', values: [42] }] },
        ],
      },
    },
  }),
  req('Preview a new version', 'POST', '/api/rules/preview', [status(200), ...saveFingerprint], {
    body: { ruleId: '{{tempRuleId}}', draft: throwawayDraftV2 },
  }),
  saveLatestVersion('Read throwaway latestVersion', 'tempRuleId'),
  req(
    'Save the new version',
    'POST',
    '/api/rules/{{tempRuleId}}/versions',
    [status(201), test('version id', 'pm.expect(b.versionId).to.be.a("string");')],
    {
      body: {
        draft: throwawayDraftV2,
        fingerprint: '{{fingerprint}}',
        expectedVersion: num('expectedVersion'),
      },
    },
  ),
  req(
    'Preview ending the rule',
    'POST',
    '/api/rules/preview',
    [
      status(200),
      expectEq('evaluated on the end', 'b.evaluatedOn', '2027-06-01'),
      ...saveFingerprint,
    ],
    { body: { ruleId: '{{tempRuleId}}', end: { validTo: '2027-06-01' } } },
  ),
  req(
    'End the rule',
    'POST',
    '/api/rules/{{tempRuleId}}/end',
    [status(200), test('queues a job', 'pm.expect(b.jobId).to.be.a("string");')],
    { body: { validTo: '2027-06-01', fingerprint: '{{fingerprint}}' } },
  ),
  req('Throwaway rule after the end', 'GET', '/api/rules/{{tempRuleId}}', [
    status(200),
    expectTrue(
      'the last version ends 2027-06-01',
      'b.versions.some((x) => x.validTo === "2027-06-01")',
    ),
  ]),
])

const overridesFolder = folder('Overrides', [
  req(
    'Block Slack for Kenji',
    'POST',
    '/api/overrides',
    [
      status(201),
      expectEq('block', 'b.override.kind', 'block'),
      save('overrideId', 'b.override.id'),
    ],
    {
      body: {
        employeeId: '{{kenjiId}}',
        policyId: '{{slackId}}',
        kind: 'block',
        validFrom: '2026-12-10',
        reason: 'on leave {{runTag}}',
      },
    },
  ),
  req(
    'Shorten the block',
    'PATCH',
    '/api/overrides/{{overrideId}}',
    [status(200), expectEq('ends 2027-01-10', 'b.override.validTo', '2027-01-10')],
    { body: { validTo: '2027-01-10' } },
  ),
  req('Kenji overrides', 'GET', '/api/employees/{{kenjiId}}/overrides?includeEnded=true', [
    status(200),
    expectTrue(
      'the block is listed',
      'b.items.some((o) => o.policyId === v("slackId") && o.validTo === "2027-01-10")',
    ),
  ]),
  req('Block in a one category', 'POST', '/api/overrides', problem(422, 'block_on_one_category'), {
    body: {
      employeeId: '{{kenjiId}}',
      policyId: '{{weeklyId}}',
      kind: 'block',
      validFrom: '2026-12-10',
      reason: 'not allowed',
    },
  }),
])

const readsFolder = folder('Reads', [
  req(
    'Priya policies on a future date',
    'GET',
    '/api/employees/{{employeeId}}/policies?date=2027-02-01',
    [
      status(200),
      expectEq('resolved', 'b.computed', 'resolved'),
      test('every category listed', 'pm.expect(b.categories.length).to.be.at.least(5);'),
    ],
  ),
  req(
    'Explain Sam vacation',
    'GET',
    '/api/employees/{{samId}}/policies/{{vacationCatId}}/explain?date=2026-12-07',
    [
      status(200),
      expectEq('20 days', 'b.category.policies[0].name', '20 days'),
      expectTrue('rule named', 'b.rules.some((r) => r.ruleName === "Two-year vacation")'),
    ],
  ),
  req(
    'Priya pay schedule history',
    'GET',
    '/api/employees/{{employeeId}}/assignment-history?categoryId={{payCatId}}',
    [
      status(200),
      test('assignments listed', 'pm.expect(b.assignments.length).to.be.above(0);'),
      test(
        'only pay schedule',
        'b.assignments.forEach((a) => pm.expect(a.categoryId).to.eql(v("payCatId")));',
      ),
    ],
  ),
  req(
    'Resolve two employees',
    'POST',
    '/api/resolve',
    [
      status(200),
      expectEq('two answers', 'b.items.length', 2),
      test(
        'only pay schedule',
        'b.items.forEach((i) => pm.expect(i.categories.map((c) => c.key)).to.eql(["pay_schedule"]));',
      ),
    ],
    {
      body: {
        date: '2026-12-07',
        employeeIds: ['{{employeeId}}', '{{samId}}'],
        categoryIds: ['{{payCatId}}'],
      },
    },
  ),
  req(
    'Resolve everyone, one per page',
    'POST',
    '/api/resolve',
    [
      status(200),
      expectEq('one', 'b.items.length', 1),
      test('next cursor', 'pm.expect(b.nextCursor).to.be.a("string");'),
    ],
    { body: { date: '2026-12-07', limit: 1 } },
  ),
  req('Resolve an unknown id', 'POST', '/api/resolve', problem(422, 'unknown_reference'), {
    body: { date: '2026-12-07', employeeIds: ['00000000-0000-7000-8000-000000000000'] },
  }),
  req('HR has no own policies', 'GET', '/api/me/policies', problem(404, 'no_employee_record')),
])

const feedFolder = folder('Feed, notices, events and jobs', [
  req('Change feed for Sam', 'GET', '/api/assignment-changes?employeeId={{samId}}&limit=100', [
    status(200),
    test('only Sam', 'b.items.forEach((i) => pm.expect(i.employeeId).to.eql(v("samId")));'),
  ]),
  req('Notices with a limit', 'GET', '/api/notices?date=2026-12-07&limit=1', [
    status(200),
    test('at most one', 'pm.expect(b.items.length).to.be.at.most(1);'),
  ]),
  req('Events for employees', 'GET', '/api/events?entityType=employee&limit=2', [
    status(200),
    isPage(),
    test('employee events', 'b.items.forEach((e) => pm.expect(e.entityType).to.eql("employee"));'),
    save('cursor', 'b.nextCursor'),
  ]),
  req('Events next page', 'GET', '/api/events?entityType=employee&limit=2&cursor={{cursor}}', [
    status(200),
    isPage(),
  ]),
  req('Done jobs', 'GET', '/api/jobs?status=done&limit=3', [
    status(200),
    isPage(),
    test('all done', 'b.items.forEach((j) => pm.expect(j.status).to.eql("done"));'),
    save('jobId', 'b.items[0].id'),
  ]),
  req('One job', 'GET', '/api/jobs/{{jobId}}', [
    status(200),
    expectSame('same id', 'b.id', 'v("jobId")'),
    test(
      'batch counts',
      'pm.expect(b.batches).to.have.all.keys("queued", "running", "done", "failed");',
    ),
  ]),
  req(
    'Unknown job',
    'GET',
    '/api/jobs/00000000-0000-7000-8000-000000000000',
    problem(404, 'not_found'),
  ),
])

const reportsFolder = folder('Reports', [
  req('Attention report on 2026-12-07', 'GET', '/api/reports/attention?date=2026-12-07', [
    status(200),
    expectEq('date', 'b.date', '2026-12-07'),
    test(
      'every section',
      'pm.expect(b).to.include.all.keys("gaps", "onDefault", "arbitraryWinners", "stalePins", "failedJobs", "counts");',
    ),
  ]),
])

const nightlyFolder = folder('Admin nightly', [
  req(
    'Nightly 2026-12-08',
    'POST',
    '/api/admin/nightly',
    [
      status(200),
      expectEq('ran 2026-12-08', 'b.runDates', ['2026-12-08']),
      expectEq('today', 'b.today', '2026-12-08'),
    ],
    { body: { date: '2026-12-08' } },
  ),
  req('Nightly with a bad date', 'POST', '/api/admin/nightly', problem(422, 'validation_error'), {
    body: { date: '8 Dec' },
  }),
])

const setActiveFolder = folder('Switch company', [
  signIn('Morgan (multi-company)', 'multiEmail'),
  req('Who am I (Morgan)', 'GET', '/api/me', [
    status(200),
    expectEq('starts in Acme', 'b.company.name', 'Acme Inc'),
  ]),
  req('Switch to Globex', 'POST', '/api/auth/organization/set-active', [status(200)], {
    body: { organizationId: '{{globexOrgId}}' },
  }),
  req('Who am I after the switch', 'GET', '/api/me', [
    status(200),
    expectSame('Globex', 'b.company.id', 'v("globexOrgId")'),
    expectEq('hr_admin there', 'b.role', 'hr_admin'),
  ]),
  req('Globex employees', 'GET', '/api/employees', [
    status(200),
    expectTrue('Alice Moore', 'Boolean(named(b.items, "Alice Moore"))'),
    expectTrue('no Acme people', '!named(b.items, "Priya Sharma")'),
  ]),
  signIn('HR (back to Acme)', 'hrEmail'),
])

const systemFolder = folder('Health and OpenAPI', [
  req('Health check', 'GET', '/api/health', [status(200), expectEq('ok', 'b.status', 'ok')]),
  req('OpenAPI document', 'GET', '/api/openapi.json', [
    status(200),
    test('lists the rules route', 'pm.expect(b.paths).to.have.property("/api/rules");'),
  ]),
])

const folders: FolderSpec[] = [
  signInFolder,
  storyFolder,
  departmentsFolder,
  locationsFolder,
  groupsFolder,
  categoriesFolder,
  policiesFolder,
  ruleFieldsFolder,
  employeesFolder,
  rulesFolder,
  overridesFolder,
  readsFolder,
  feedFolder,
  reportsFolder,
  nightlyFolder,
  setActiveFolder,
  systemFolder,
]

// ---------------------------------------------------------------------------------------------
// Rendering to Postman Collection v2.1.

const script = (listen: 'prerequest' | 'test', exec: string[]) => ({
  listen,
  script: { type: 'text/javascript', exec },
})

const renderBody = (body: unknown): string =>
  JSON.stringify(body, null, 2).replace(/"__num:([A-Za-z]+)__"/g, '{{$1}}')

const renderUrl = (path: string) => {
  const [pathname = '', search] = path.split('?')
  const query = search
    ? search.split('&').map((pair) => {
        const [key = '', value = ''] = pair.split('=')
        return { key, value }
      })
    : undefined
  return {
    raw: `{{baseUrl}}${path}`,
    host: ['{{baseUrl}}'],
    path: pathname.split('/').filter(Boolean),
    ...(query ? { query } : {}),
  }
}

const renderItem = (spec: ReqSpec): PostmanItem => {
  const writes = spec.method !== 'GET'
  const header: Header[] = [
    ...(writes
      ? [
          { key: 'Origin', value: '{{baseUrl}}' },
          { key: 'Content-Type', value: 'application/json' },
        ]
      : []),
    ...Object.entries(spec.headers ?? {}).map(([key, value]) => ({ key, value })),
  ]
  return {
    name: spec.name,
    event: [
      ...(spec.pre ? [script('prerequest', spec.pre)] : []),
      script('test', [...SCRIPT_HEADER, ...spec.tests]),
    ],
    request: {
      method: spec.method,
      header,
      ...(spec.body === undefined
        ? {}
        : {
            body: {
              mode: 'raw' as const,
              raw: renderBody(spec.body),
              options: { raw: { language: 'json' as const } },
            },
          }),
      url: renderUrl(spec.path),
      ...(spec.description ? { description: spec.description } : {}),
    },
  }
}

const collection = {
  info: {
    name: 'Foresight API',
    description:
      'Generated by scripts/build-postman.ts (do not edit by hand). Run top to bottom against a fresh server with the "Foresight local" environment.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: VARIABLES.map((key) => ({ key, value: '' })),
  item: folders.map((f) => ({
    name: f.name,
    ...(f.description ? { description: f.description } : {}),
    item: f.items.map(renderItem),
  })),
}

const environment = {
  name: 'Foresight local',
  values: [
    ['baseUrl', 'http://localhost:8787'],
    ['hrEmail', 'hr@acme.test'],
    ['ownerEmail', 'owner@acme.test'],
    ['priyaEmail', 'priya@acme.test'],
    ['samEmail', 'sam@acme.test'],
    ['globexEmail', 'hr@globex.test'],
    ['multiEmail', 'multi@acme.test'],
    ['password', 'foresight-demo'],
  ].map(([key, value]) => ({ key, value, type: 'default', enabled: true })),
}

// ---------------------------------------------------------------------------------------------
// Route coverage.

const routeKey = (method: string, path: string): string => {
  const [pathname = ''] = path.split('?')
  const segments = pathname
    .split('/')
    .map((s) => (s.startsWith('{') ? '{}' : s))
    .join('/')
  return `${method.toUpperCase()} ${segments}`
}

const allSpecs = folders.flatMap((f) => f.items)

const coveredRoutes = new Set(allSpecs.map((s) => routeKey(s.method, s.path)))

const missingFrom = (routes: string[]): string[] =>
  routes.filter((r) => {
    const [method = '', path = ''] = r.split(' ')
    return !coveredRoutes.has(routeKey(method, path))
  })

const duplicateNames = (): string[] => {
  const seen = new Set<string>()
  return allSpecs
    .map((s) => s.name)
    .filter((name) => {
      const dup = seen.has(name)
      seen.add(name)
      return dup
    })
}

type OpenApiDoc = { paths: Record<string, Record<string, unknown>> }

const checkOpenApi = async (url: string): Promise<number> => {
  const res = await fetch(url)
  if (!res.ok) {
    console.error(`GET ${url} answered ${res.status}`)
    return 1
  }
  const doc = (await res.json()) as OpenApiDoc
  const routes = Object.entries(doc.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
  )
  const missing = missingFrom(routes)
  console.log(`${routes.length} routes in ${url}, ${routes.length - missing.length} covered`)
  missing.forEach((r) => console.log(`missing: ${r}`))
  return missing.length === 0 ? 0 : 1
}

const writeFiles = (): number => {
  const dups = duplicateNames()
  if (dups.length > 0) {
    console.error(
      `request names must be unique (pm.execution.setNextRequest uses them): ${dups.join(', ')}`,
    )
    return 1
  }
  const root = resolve(import.meta.dirname, '..')
  const out = (file: string, data: unknown) =>
    writeFileSync(resolve(root, 'docs/postman', file), `${JSON.stringify(data, null, 2)}\n`)
  out('foresight.postman_collection.json', collection)
  out('foresight.postman_environment.json', environment)
  const missing = missingFrom(KNOWN_ROUTES)
  console.log(
    `wrote ${allSpecs.length} requests in ${folders.length} folders; ${KNOWN_ROUTES.length - missing.length}/${KNOWN_ROUTES.length} known routes covered`,
  )
  missing.forEach((r) => console.log(`not covered: ${r}`))
  return missing.length === 0 ? 0 : 1
}

const main = async (): Promise<number> => {
  const flag = process.argv.indexOf('--check-openapi')
  if (flag === -1) return writeFiles()
  const url = process.argv[flag + 1]
  if (!url) {
    console.error('usage: node scripts/build-postman.ts --check-openapi <url>')
    return 1
  }
  return checkOpenApi(url)
}

process.exitCode = await main()
