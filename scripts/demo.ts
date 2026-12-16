// End-to-end demo of the Foresight API against a RUNNING server. It is the smoke test, the README
// walkthrough and the demo-video script: every step prints what it asks, why, what came back and
// whether that matched what the design promises.
//
//   BASE_URL=http://localhost:8787 node scripts/demo.ts          # print the transcript
//   BASE_URL=http://localhost:8787 node scripts/demo.ts --write  # also write docs/working-notes/demo-transcript.md
//
// Re-runnable: names carry a per-run suffix, shared setup is create-if-missing, and every check
// tolerates a server on which the demo (and the 2026-12-07 nightly) already ran.

import { writeFileSync } from 'node:fs'

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:8787').replace(/\/$/, '')
const ORIGIN = new URL(BASE_URL).origin
const PASSWORD = 'foresight-demo'
const RUN = Date.now().toString(36)
const WRITE = process.argv.includes('--write')
const TRANSCRIPT_PATH = new URL('../docs/working-notes/demo-transcript.md', import.meta.url)
const NIGHTLY_DATE = '2026-12-07'

// ---------------------------------------------------------------------------------------------
// Response shapes (only the fields the demo reads)

type Page<T> = { items: T[]; nextCursor: string | null }
type Problem = { code?: string; title?: string; detail?: string; requestId?: string }
type Health = { status: string; today: string; db: string }
type Me = {
  user: { email: string; name: string }
  company: { id: string; name: string }
  role: string
  employeeId: string | null
}
type Named = { id: string; name: string }
type Category = { id: string; key: string; name: string; cardinality: 'one' | 'many' }
type Policy = { id: string; categoryId: string; name: string }
type EmployeeVersion = { payType: string; workMode: string; validFrom: string }
type Employee = {
  id: string
  fullName: string
  email: string
  status: string
  version: EmployeeVersion | null
}
type EmployeeDetail = Employee & { asOf: string; knownAt: string | null }
type Candidate = { ruleName: string; policyId: string; specificity: number; lostAt?: string }
type Decision = {
  outcome: string
  policies: { policyId: string; source: string }[]
  decidedAt?: string
  candidates: Candidate[]
}
type CategoryView = {
  categoryId: string
  key: string
  name: string
  outcome: string
  policies: { policyId: string; name: string; source: string }[]
}
type PoliciesOnDate = {
  date: string
  employeeId: string
  employed: boolean
  computed: string
  categories: CategoryView[]
}
type Explain = {
  category: CategoryView & { reason: Decision }
  policyNames: Record<string, string>
}
type EmployeePreview = {
  date: string
  categories: (Decision & { categoryId: string })[]
  fingerprint: string
}
type RuleChange = {
  employeeId: string
  categoryId: string
  fromPolicyIds: string[]
  toPolicyIds: string[]
}
type RuleOverlap = { ruleId: string; ruleName: string; outcome: string; count: number }
type RulePreview = {
  evaluatedOn: string
  matchCount: number
  changes: RuleChange[]
  overlaps: RuleOverlap[]
  fingerprint: string
}
type RuleWrite = { ruleId: string; versionId: string; jobId: string }
type RuleDetail = { id: string; name: string; latestVersion: number }
type Job = { id: string; status: string; batches: Record<string, number> }
type EventRow = { entityType: string; action: string; actorId: string | null; createdAt: string }
type TimelineChange = {
  categoryId: string
  date: string
  fromPolicyIds: string[]
  toPolicyIds: string[]
}
type VersionPreview = { changes: TimelineChange[]; fingerprint: string }
type VersionWrite = { version: EmployeeVersion; jobId: string }
type Nightly = { runDates: string[]; jobIds: string[]; today: string }
type Notice = {
  seq: number
  fullName: string
  categoryName: string
  before: { name: string }[]
  after: { name: string }[]
}
type FeedItem = { seq: number; employeeId: string; effectiveDate: string; createdAt: string }
type Feed = { items: FeedItem[]; nextCursor: string }
type Attention = { counts: Record<string, number> }

// ---------------------------------------------------------------------------------------------
// Formatting helpers (pure)

const isFingerprint = (value: string): boolean => /^[0-9a-f]{64}$/.test(value)

/** Cuts long arrays and fingerprints so a request or response body fits a transcript line. */
const trim = (value: unknown, maxItems = 4): unknown => {
  if (typeof value === 'string') return isFingerprint(value) ? `${value.slice(0, 12)}…` : value
  if (Array.isArray(value)) {
    const head = value.slice(0, maxItems).map((item) => trim(item, maxItems))
    return value.length > maxItems ? [...head, `… ${value.length - maxItems} more`] : head
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, trim(v, maxItems)]))
  }
  return value
}

const compact = (value: unknown): string => JSON.stringify(trim(value))

const names = (ids: string[], lookup: Map<string, string>): string =>
  ids.length === 0 ? '(none)' : ids.map((id) => lookup.get(id) ?? id.slice(0, 8)).join(', ')

const arrow = (from: string, to: string): string => `${from} -> ${to}`

const policyLine = (view: CategoryView): string =>
  `${view.name.padEnd(18)} ${view.outcome.padEnd(12)} ${
    view.policies.length === 0
      ? '(none)'
      : view.policies.map((p) => `${p.name} [${p.source}]`).join(', ')
  }`

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const randomUuid = (): string => crypto.randomUUID()

// ---------------------------------------------------------------------------------------------
// HTTP client with a hand-kept cookie jar per signed-in user

type Reply<T> = { status: number; body: T; headers: Headers }
type Method = 'GET' | 'POST' | 'PATCH'
type RequestOptions = { headers?: Record<string, string> }

type Client = {
  label: string
  send: <T>(
    method: Method,
    path: string,
    body?: unknown,
    options?: RequestOptions,
  ) => Promise<Reply<T>>
}

const cookieHeader = (setCookies: string[]): string =>
  setCookies
    .map((line) => line.split(';')[0] ?? '')
    .filter((pair) => pair.includes('='))
    .join('; ')

const makeClient = (label: string, cookie: string | null): Client => ({
  label,
  send: async <T>(method: Method, path: string, body?: unknown, options: RequestOptions = {}) => {
    const headers: Record<string, string> = { ...options.headers }
    if (cookie) headers.cookie = cookie
    if (method !== 'GET') headers.origin = ORIGIN
    if (body !== undefined) headers['content-type'] = 'application/json'
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    const parsed = text.length === 0 ? null : (JSON.parse(text) as T)
    return { status: res.status, body: parsed as T, headers: res.headers }
  },
})

const anonymous = makeClient('anonymous', null)

const session = async (email: string): Promise<Client> => {
  const res = await fetch(`${BASE_URL}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ email, password: PASSWORD }),
  })
  if (res.status !== 200) throw new Error(`sign-in as ${email} answered ${res.status}`)
  return makeClient(email, cookieHeader(res.headers.getSetCookie()))
}

// ---------------------------------------------------------------------------------------------
// Steps and the transcript

type StepResult = { number: number; title: string; lines: string[]; failures: string[] }

type StepContext = {
  call: <T>(
    client: Client,
    method: Method,
    path: string,
    body?: unknown,
    options?: RequestOptions,
  ) => Promise<Reply<T>>
  show: (line: string) => void
  check: (condition: boolean, why: string) => void
}

const results: StepResult[] = []

const statusOk = (status: number): string => (status < 300 ? 'ok' : 'error')

const step = async (
  title: string,
  why: string,
  run: (ctx: StepContext) => Promise<void>,
): Promise<void> => {
  const result: StepResult = { number: results.length + 1, title, lines: [], failures: [] }
  results.push(result)
  const show = (line: string): void => {
    result.lines.push(line)
  }
  const check = (condition: boolean, failure: string): void => {
    if (!condition) result.failures.push(failure)
  }
  const call: StepContext['call'] = async (client, method, path, body, options) => {
    show('')
    show(`> ${method} ${path}   (as ${client.label})`)
    if (body !== undefined) show(`  ${compact(body)}`)
    const reply = await client.send<unknown>(method, path, body, options)
    show(`< ${reply.status} ${statusOk(reply.status)}`)
    if (reply.status >= 400) {
      const problem = reply.body as Problem | null
      show(`  ${compact({ code: problem?.code, detail: problem?.detail })}`)
    }
    return reply as Reply<never>
  }
  show(why)
  try {
    await run({ call, show, check })
  } catch (error) {
    result.failures.push(`threw: ${error instanceof Error ? error.message : String(error)}`)
  }
  const verdict = result.failures.length === 0 ? 'PASS' : `FAIL: ${result.failures.join('; ')}`
  show('')
  show(verdict)
  console.log(`\n=== ${result.number}. ${title} ===`)
  console.log(result.lines.join('\n'))
}

// ---------------------------------------------------------------------------------------------
// Shared lookups

const listAll = async <T>(client: Client, path: string): Promise<T[]> => {
  const sep = path.includes('?') ? '&' : '?'
  const reply = await client.send<Page<T>>('GET', `${path}${sep}limit=500`)
  if (reply.status !== 200) throw new Error(`GET ${path} answered ${reply.status}`)
  return reply.body.items
}

const findEmployee = async (client: Client, name: string): Promise<Employee> => {
  const items = await listAll<Employee>(client, `/api/employees?query=${encodeURIComponent(name)}`)
  const match = items.find((e) => e.fullName === name)
  if (!match) throw new Error(`no employee named ${name}`)
  return match
}

const pollJob = async (client: Client, jobId: string, timeoutMs = 30_000): Promise<Job> => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const reply = await client.send<Job>('GET', `/api/jobs/${jobId}`)
    if (reply.status !== 200) throw new Error(`GET /api/jobs/${jobId} answered ${reply.status}`)
    if (reply.body.status === 'done' || reply.body.status === 'failed') return reply.body
    if (Date.now() > deadline) throw new Error(`job ${jobId} still ${reply.body.status} after 30 s`)
    await sleep(250)
  }
}

const policyNameMap = async (client: Client): Promise<Map<string, string>> =>
  new Map((await listAll<Policy>(client, '/api/policies')).map((p) => [p.id, p.name]))

const categoryOf = (cats: Category[], key: string): Category => {
  const cat = cats.find((c) => c.key === key)
  if (!cat) throw new Error(`no category ${key}`)
  return cat
}

const viewOf = (day: PoliciesOnDate, key: string): CategoryView | undefined =>
  day.categories.find((c) => c.key === key)

const holds = (day: PoliciesOnDate, key: string, policyName: string): boolean =>
  viewOf(day, key)?.policies.some((p) => p.name === policyName) ?? false

// ---------------------------------------------------------------------------------------------
// The story

const main = async (): Promise<void> => {
  try {
    await fetch(`${BASE_URL}/api/health`)
  } catch {
    console.error(`Cannot reach the API at ${BASE_URL}. Start it with \`npm start\` and retry.`)
    process.exit(1)
  }

  console.log(`Foresight demo against ${BASE_URL} (run ${RUN})`)

  // State the later steps share. Filled in by the step that first learns it.
  let today = ''
  let hr: Client = anonymous
  let categories: Category[] = []
  let policyNames = new Map<string, string>()
  let employeeNames = new Map<string, string>()
  let priya: Employee | undefined
  let engineeringId = ''

  await step(
    'Health, sign in, who am I',
    'The server is up and tells us the business date it treats as "today" (pinned for the demo). HR signs in with email and password.',
    async ({ call, show, check }) => {
      const health = await call<Health>(anonymous, 'GET', '/api/health')
      today = health.body.today
      show(`  today = ${today}, database = ${health.body.db}`)
      check(health.status === 200 && health.body.status === 'ok', 'health is not ok')
      check(
        today === '2026-12-06' || today === NIGHTLY_DATE,
        `today is ${today}, expected 2026-12-06 (fresh) or 2026-12-07 (after the nightly)`,
      )
      show('')
      show('> POST /api/auth/sign-in/email   {"email":"hr@acme.test","password":"…"}')
      hr = await session('hr@acme.test')
      show('< 200 ok (session cookie kept for the next calls)')
      const me = await call<Me>(hr, 'GET', '/api/me')
      show(
        `  ${me.body.user.name} <${me.body.user.email}>, ${me.body.role} at ${me.body.company.name}`,
      )
      check(me.status === 200 && me.body.role === 'hr_admin', 'hr@acme.test is not hr_admin')
      categories = await listAll<Category>(hr, '/api/categories')
      policyNames = await policyNameMap(hr)
      const everyone = await listAll<Employee>(hr, '/api/employees')
      employeeNames = new Map(everyone.map((e) => [e.id, e.fullName]))
      const departments = await listAll<Named>(hr, '/api/departments')
      engineeringId = departments.find((d) => d.name === 'Engineering')?.id ?? ''
    },
  )

  await step(
    "Priya's policies today, and why she is paid semi-monthly",
    'Priya Sharma works in California. Two rules match her pay schedule: "California semi-monthly" (3 conditions) and "US bi-weekly" (1 condition). The more specific rule wins, and the explanation says so.',
    async ({ call, show, check }) => {
      priya = await findEmployee(hr, 'Priya Sharma')
      const day = await call<PoliciesOnDate>(hr, 'GET', `/api/employees/${priya.id}/policies`)
      check(day.status === 200 && day.body.employed, 'Priya is not employed today')
      for (const view of day.body.categories) show(`  ${policyLine(view)}`)
      const pay = categoryOf(categories, 'pay_schedule')
      const explain = await call<Explain>(
        hr,
        'GET',
        `/api/employees/${priya.id}/policies/${pay.id}/explain`,
      )
      const reason = explain.body.category.reason
      const winner = reason.policies[0]?.policyId ?? ''
      show(`  winner: ${explain.body.policyNames[winner] ?? '?'} (decided at: ${reason.decidedAt})`)
      for (const c of reason.candidates) {
        show(
          `  candidate ${c.ruleName.padEnd(24)} specificity ${c.specificity}  ${
            c.lostAt ? `lost at ${c.lostAt}` : 'WON'
          }`,
        )
      }
      check(explain.status === 200, `explain answered ${explain.status}`)
      check(explain.body.policyNames[winner] === 'Semi-monthly', 'winner is not Semi-monthly')
      check(reason.decidedAt === 'specificity', 'decidedAt is not specificity')
      const loser = reason.candidates.find((c) => c.ruleName === 'US bi-weekly')
      check(loser?.lostAt === 'specificity', 'US bi-weekly did not lose at specificity')
    },
  )

  await step(
    'A new hire: preview, create, read before and after the start date',
    'HR enters a new engineer in California who starts on 2027-01-05. The preview shows the policies they will get before anything is saved; the save sends the preview fingerprint back so nothing changed in between.',
    async ({ call, show, check }) => {
      const attributes = {
        employmentType: 'full_time',
        payType: 'salaried',
        country: 'US',
        state: 'CA',
        departmentId: engineeringId,
        positionType: 'ic',
        positionLevel: 40,
        workMode: 'office',
      }
      const validFrom = '2027-01-05'
      const preview = await call<EmployeePreview>(hr, 'POST', '/api/employees/preview', {
        attributes,
        validFrom,
      })
      check(preview.status === 200, `preview answered ${preview.status}`)
      const catName = new Map(categories.map((c) => [c.id, c.name]))
      for (const decision of preview.body.categories) {
        show(
          `  ${(catName.get(decision.categoryId) ?? '?').padEnd(18)} ${names(
            decision.policies.map((p) => p.policyId),
            policyNames,
          )}`,
        )
      }
      const payDecision = preview.body.categories.find(
        (d) => d.categoryId === categoryOf(categories, 'pay_schedule').id,
      )
      check(
        policyNames.get(payDecision?.policies[0]?.policyId ?? '') === 'Semi-monthly',
        'preview pay schedule is not Semi-monthly',
      )
      const created = await call<{ employee: { id: string; fullName: string } }>(
        hr,
        'POST',
        '/api/employees',
        {
          fullName: `Jordan Blake ${RUN}`,
          email: `jordan.${RUN}@acme.test`,
          attributes,
          validFrom,
          fingerprint: preview.body.fingerprint,
        },
      )
      check(created.status === 201, `create answered ${created.status}`)
      const id = created.body.employee.id
      show(`  created ${created.body.employee.fullName} (${id})`)
      const before = await call<PoliciesOnDate>(
        hr,
        'GET',
        `/api/employees/${id}/policies?date=2026-12-20`,
      )
      show(
        `  on 2026-12-20: employed ${before.body.employed}, ${before.body.categories.length} categories`,
      )
      check(
        before.status === 200 && !before.body.employed && before.body.categories.length === 0,
        'before the start date the hire should be employed: false with no categories',
      )
      const after = await call<PoliciesOnDate>(
        hr,
        'GET',
        `/api/employees/${id}/policies?date=${validFrom}`,
      )
      show(`  on ${validFrom}: employed ${after.body.employed}, computed ${after.body.computed}`)
      for (const view of after.body.categories) show(`  ${policyLine(view)}`)
      check(after.status === 200 && after.body.employed, 'the hire is not employed on day one')
      check(holds(after.body, 'pay_schedule', 'Semi-monthly'), 'day-one pay is not Semi-monthly')
    },
  )

  // Shared by the rule and conflict steps.
  let stipendRule: RuleWrite | undefined
  let stipendDraft: Record<string, unknown> = {}

  await step(
    'A new rule: remote employees get a remote-work stipend',
    'HR adds a policy and a rule. The preview says who is affected and what changes for each person before saving; the save starts a recompute job; afterwards the people hold the stipend and the audit log records who did it.',
    async ({ call, show, check }) => {
      let stipends = categories.find((c) => c.key === 'stipends')
      if (!stipends) {
        const made = await call<Category>(hr, 'POST', '/api/categories', {
          key: 'stipends',
          name: 'Stipends',
          cardinality: 'many',
        })
        check(made.status === 201, `create category answered ${made.status}`)
        stipends = made.body
        categories = [...categories, stipends]
      } else {
        show('')
        show(`(category "Stipends" already exists from an earlier run: reused)`)
      }
      const policy = await call<Policy>(hr, 'POST', '/api/policies', {
        categoryId: stipends.id,
        name: `Remote work stipend ${RUN}`,
        config: { monthlyUsd: 100 },
      })
      check(policy.status === 201, `create policy answered ${policy.status}`)
      policyNames.set(policy.body.id, policy.body.name)
      stipendDraft = {
        name: `Remote stipend ${RUN}`,
        policyIds: [policy.body.id],
        validFrom: today,
        groups: [
          {
            kind: 'include',
            conditions: [{ field: 'work_mode', operator: 'is', values: ['remote'] }],
          },
        ],
      }
      const preview = await call<RulePreview>(hr, 'POST', '/api/rules/preview', {
        draft: stipendDraft,
      })
      check(preview.status === 200, `rule preview answered ${preview.status}`)
      check(preview.body.changes.length > 0, 'the preview affects nobody')
      show(`  affects ${preview.body.changes.length} people on ${preview.body.evaluatedOn}:`)
      for (const change of preview.body.changes.slice(0, 5)) {
        show(
          `    ${(employeeNames.get(change.employeeId) ?? change.employeeId).padEnd(16)} ${arrow(
            names(change.fromPolicyIds, policyNames),
            names(change.toPolicyIds, policyNames),
          )}`,
        )
      }
      if (preview.body.changes.length > 5) show(`    … ${preview.body.changes.length - 5} more`)
      const saved = await call<RuleWrite>(hr, 'POST', '/api/rules', {
        draft: stipendDraft,
        fingerprint: preview.body.fingerprint,
      })
      check(saved.status === 201, `create rule answered ${saved.status}`)
      stipendRule = saved.body
      const job = await pollJob(hr, saved.body.jobId)
      show('')
      show(`> GET /api/jobs/${saved.body.jobId}   (polled until finished)`)
      show(`< 200 ok  status ${job.status}, batches ${compact(job.batches)}`)
      check(job.status === 'done', `recompute job ended ${job.status}`)
      const first = preview.body.changes[0]
      if (first) {
        const day = await call<PoliciesOnDate>(
          hr,
          'GET',
          `/api/employees/${first.employeeId}/policies`,
        )
        const view = viewOf(day.body, 'stipends')
        show(
          `  ${employeeNames.get(first.employeeId) ?? '?'} now: ${view ? policyLine(view) : '?'}`,
        )
        check(
          holds(day.body, 'stipends', policy.body.name),
          'the affected person lacks the stipend',
        )
      }
      const events = await call<Page<EventRow>>(
        hr,
        'GET',
        `/api/events?entityType=rule&entityId=${saved.body.ruleId}`,
      )
      for (const e of events.body.items) {
        show(`  event: ${e.entityType} ${e.action} by ${e.actorId ?? 'system'} at ${e.createdAt}`)
      }
      check(events.status === 200 && events.body.items.length > 0, 'no event row for the rule')
    },
  )

  await step(
    'Conflict: saving the same create twice',
    'A double-click or a network retry resends a create with the old preview fingerprint. The save re-reads what the preview read; the rule it just created is now one of the rules the draft competes with, so the fingerprint no longer matches and the retry is refused instead of creating the rule twice. (The draft is a back-up executive vacation rule at a lower priority: it changes nobody.)',
    async ({ call, show, check }) => {
      const flexible = [...policyNames].find(([, name]) => name === 'Executive flexible')?.[0] ?? ''
      const draft = {
        name: `Executive vacation back-up ${RUN}`,
        policyIds: [flexible],
        validFrom: today,
        priority: 2,
        groups: [
          {
            kind: 'include',
            conditions: [{ field: 'position_level', operator: 'gte', values: [80] }],
          },
        ],
      }
      const preview = await call<RulePreview>(hr, 'POST', '/api/rules/preview', { draft })
      show(`  matches ${preview.body.matchCount}, changes ${preview.body.changes.length}`)
      for (const o of preview.body.overlaps) {
        show(`  overlap with "${o.ruleName}": ${o.outcome} for ${o.count} people`)
      }
      check(preview.status === 200 && preview.body.matchCount > 0, 'the draft matches nobody')
      const body = { draft, fingerprint: preview.body.fingerprint }
      const first = await call<RuleWrite>(hr, 'POST', '/api/rules', body)
      check(first.status === 201, `first save answered ${first.status}`)
      const retry = await call<Problem>(hr, 'POST', '/api/rules', body)
      check(retry.status === 409, `retry answered ${retry.status}, expected 409`)
      check(
        retry.body?.code === 'stale_preview',
        `code ${retry.body?.code}, expected stale_preview`,
      )
    },
  )

  await step(
    'Conflict: two people edit the same rule',
    'Both editors loaded version N. The first save wins and makes version N+1; the second still says "I am editing version N" and gets 409 version_conflict instead of overwriting the first.',
    async ({ call, show, check }) => {
      if (!stipendRule) throw new Error('no rule from the previous step')
      const ruleId = stipendRule.ruleId
      const detail = await call<RuleDetail>(hr, 'GET', `/api/rules/${ruleId}`)
      const expectedVersion = detail.body.latestVersion
      show(`  latestVersion = ${expectedVersion}`)
      const draft = { ...stipendDraft, name: `Remote stipend ${RUN} (renamed)` }
      const preview = await call<RulePreview>(hr, 'POST', '/api/rules/preview', { ruleId, draft })
      check(preview.status === 200, `version preview answered ${preview.status}`)
      const first = await call<RuleWrite>(hr, 'POST', `/api/rules/${ruleId}/versions`, {
        draft,
        fingerprint: preview.body.fingerprint,
        expectedVersion,
      })
      check(first.status === 201, `first version save answered ${first.status}`)
      const second = await call<Problem>(hr, 'POST', `/api/rules/${ruleId}/versions`, {
        draft: { ...draft, name: `Remote stipend ${RUN} (other editor)` },
        fingerprint: preview.body.fingerprint,
        expectedVersion,
      })
      check(second.status === 409, `second save answered ${second.status}, expected 409`)
      check(
        second.body?.code === 'version_conflict',
        `code ${second.body?.code}, expected version_conflict`,
      )
    },
  )

  await step(
    'Conflict: a rule that ties with an existing one',
    'A pay-schedule-like category gives one policy per person. A draft "US employees get UK holidays" is exactly as specific, with the same priority and start date, as "US holidays". Nothing could pick between them except an arbitrary id, so the preview flags the tie and the save asks HR for a priority.',
    async ({ call, show, check }) => {
      const uk = [...policyNames].find(([, name]) => name === 'UK holidays')?.[0] ?? ''
      const draft = {
        name: `US on UK holidays ${RUN}`,
        policyIds: [uk],
        validFrom: '2020-01-01',
        groups: [
          { kind: 'include', conditions: [{ field: 'country', operator: 'is', values: ['US'] }] },
        ],
      }
      const preview = await call<RulePreview>(hr, 'POST', '/api/rules/preview', { draft })
      for (const o of preview.body.overlaps) {
        show(`  overlap with "${o.ruleName}": ${o.outcome} for ${o.count} people`)
      }
      const tie = preview.body.overlaps.find((o) => o.outcome === 'tie')
      check(tie?.ruleName === 'US holidays', 'the preview shows no tie with "US holidays"')
      const save = await call<Problem>(hr, 'POST', '/api/rules', {
        draft,
        fingerprint: preview.body.fingerprint,
      })
      check(save.status === 422, `save answered ${save.status}, expected 422`)
      check(
        save.body?.code === 'priority_required',
        `code ${save.body?.code}, expected priority_required`,
      )
    },
  )

  await step(
    'Conflict: two pins on one pay schedule',
    'Omar Haddad is pinned to Monthly pay from 2025-01-01 ("contract says monthly"). A second pin to Weekly over the same days would give him two pay schedules; the database refuses it.',
    async ({ call, check }) => {
      const omar = await findEmployee(hr, 'Omar Haddad')
      const weekly = [...policyNames].find(([, name]) => name === 'Weekly')?.[0] ?? ''
      const pin = await call<Problem>(hr, 'POST', '/api/overrides', {
        employeeId: omar.id,
        policyId: weekly,
        kind: 'pin',
        validFrom: '2026-01-01',
        reason: 'demo: a conflicting pin',
      })
      check(pin.status === 409, `pin answered ${pin.status}, expected 409`)
      check(
        pin.body?.code === 'override_conflict',
        `code ${pin.body?.code}, expected override_conflict`,
      )
    },
  )

  await step(
    'A correction after the fact, with history kept',
    'Payroll finds that Ana Garcia was recorded with the wrong pay type for March 2026. HR corrects that past range. The old answer stays readable "as we knew it then" (knownAt), the current read shows the fix, and her March pay schedule is recomputed.',
    async ({ call, show, check }) => {
      const ana = await findEmployee(hr, 'Ana Garcia')
      const march = '2026-03-15'
      const was = await call<EmployeeDetail>(hr, 'GET', `/api/employees/${ana.id}?asOf=${march}`)
      const oldPay = was.body.version?.payType ?? 'salaried'
      const newPay = oldPay === 'salaried' ? 'hourly' : 'salaried'
      const expectedSchedule = newPay === 'hourly' ? 'Weekly' : 'Semi-monthly'
      show(`  on ${march} she is recorded as ${oldPay}; the fix sets ${newPay}`)
      const body = {
        attributes: { payType: newPay },
        validFrom: '2026-03-01',
        validTo: '2026-04-01',
        mode: 'correction',
      }
      const preview = await call<VersionPreview>(
        hr,
        'POST',
        `/api/employees/${ana.id}/versions/preview`,
        body,
      )
      check(preview.status === 200, `correction preview answered ${preview.status}`)
      for (const c of preview.body.changes.slice(0, 6)) {
        const cat = categories.find((k) => k.id === c.categoryId)?.name ?? '?'
        show(
          `  ${c.date} ${cat.padEnd(16)} ${arrow(
            names(c.fromPolicyIds, policyNames),
            names(c.toPolicyIds, policyNames),
          )}`,
        )
      }
      const knownBefore = new Date().toISOString()
      await sleep(20)
      const write = await call<VersionWrite>(hr, 'POST', `/api/employees/${ana.id}/versions`, {
        ...body,
        fingerprint: preview.body.fingerprint,
      })
      check(write.status === 201, `correction answered ${write.status}`)
      if (write.status === 201) {
        const job = await pollJob(hr, write.body.jobId)
        check(job.status === 'done', `recompute job ended ${job.status}`)
      }
      const then = await call<EmployeeDetail>(
        hr,
        'GET',
        `/api/employees/${ana.id}?asOf=${march}&knownAt=${encodeURIComponent(knownBefore)}`,
      )
      show(`  as known before the fix: ${then.body.version?.payType}`)
      check(then.body.version?.payType === oldPay, 'knownAt read does not show the old value')
      const now = await call<EmployeeDetail>(hr, 'GET', `/api/employees/${ana.id}?asOf=${march}`)
      show(`  as known now:            ${now.body.version?.payType}`)
      check(now.body.version?.payType === newPay, 'current read does not show the corrected value')
      const day = await call<PoliciesOnDate>(
        hr,
        'GET',
        `/api/employees/${ana.id}/policies?date=${march}`,
      )
      const pay = viewOf(day.body, 'pay_schedule')
      show(`  ${march}: ${pay ? policyLine(pay) : '?'}`)
      check(
        holds(day.body, 'pay_schedule', expectedSchedule),
        `March pay is not ${expectedSchedule}`,
      )
    },
  )

  let samNoticeSeq: number | undefined
  let sam: Employee | undefined

  await step(
    'The nightly run: Sam reaches two years and gets 20 vacation days',
    "Sam Lee was hired on 2024-12-07. Nothing about him is edited; the calendar moves. The nightly run for 2026-12-07 finds his anniversary, recomputes him, and the day's notices list the change. Running it again does nothing.",
    async ({ call, show, check }) => {
      sam = await findEmployee(hr, 'Sam Lee')
      const before = await call<PoliciesOnDate>(
        hr,
        'GET',
        `/api/employees/${sam.id}/policies?date=2026-12-06`,
      )
      const vacBefore = viewOf(before.body, 'vacation')
      show(`  2026-12-06: ${vacBefore ? policyLine(vacBefore) : '?'}`)
      check(holds(before.body, 'vacation', '15 days'), 'Sam does not have 15 days on 2026-12-06')
      const run = await call<Nightly>(hr, 'POST', '/api/admin/nightly', { date: NIGHTLY_DATE })
      show(`  runDates ${compact(run.body.runDates)}, today is now ${run.body.today}`)
      check(
        run.status === 200 && run.body.today === NIGHTLY_DATE,
        'nightly did not reach 2026-12-07',
      )
      if (run.body.runDates.length === 0) show('  (already ran on this server: nothing new to do)')
      const after = await call<PoliciesOnDate>(
        hr,
        'GET',
        `/api/employees/${sam.id}/policies?date=${NIGHTLY_DATE}`,
      )
      const vacAfter = viewOf(after.body, 'vacation')
      show(`  ${NIGHTLY_DATE}: ${vacAfter ? policyLine(vacAfter) : '?'} (${after.body.computed})`)
      check(holds(after.body, 'vacation', '20 days'), 'Sam does not have 20 days on 2026-12-07')
      check(after.body.computed === 'stored', 'the 2026-12-07 read is not from stored rows')
      const notices = await call<{ items: Notice[] }>(
        hr,
        'GET',
        `/api/notices?date=${NIGHTLY_DATE}`,
      )
      for (const n of notices.body.items.slice(0, 6)) {
        show(
          `  notice #${n.seq}: ${n.fullName}, ${n.categoryName}: ${arrow(
            n.before.map((p) => p.name).join(', ') || '(none)',
            n.after.map((p) => p.name).join(', ') || '(none)',
          )}`,
        )
      }
      const samNotice = notices.body.items.find(
        (n) =>
          n.fullName === 'Sam Lee' &&
          n.categoryName === 'Vacation' &&
          n.before.some((p) => p.name === '15 days') &&
          n.after.some((p) => p.name === '20 days'),
      )
      samNoticeSeq = samNotice?.seq
      check(samNotice !== undefined, "the notices do not list Sam's 15 days -> 20 days")
      const again = await call<Nightly>(hr, 'POST', '/api/admin/nightly', { date: NIGHTLY_DATE })
      show(`  second run: runDates ${compact(again.body.runDates)}`)
      check(again.status === 200 && again.body.runDates.length === 0, 'second run was not a no-op')
    },
  )

  await step(
    'The change feed for payroll and other systems',
    'Other systems read assignment changes in order with a cursor. Rows younger than 30 s are held back so a transaction that commits late is never skipped; consumers poll with nextCursor and de-duplicate on seq. /api/notices has no lag and is what HR screens read.',
    async ({ call, show, check }) => {
      const first = await call<Feed>(hr, 'GET', '/api/assignment-changes?limit=3')
      check(first.status === 200, `feed answered ${first.status}`)
      show(
        `  seq ${compact(first.body.items.map((i) => i.seq))}, nextCursor ${first.body.nextCursor}`,
      )
      const second = await call<Feed>(
        hr,
        'GET',
        `/api/assignment-changes?limit=3&cursor=${first.body.nextCursor}`,
      )
      show(
        `  seq ${compact(second.body.items.map((i) => i.seq))}, nextCursor ${second.body.nextCursor}`,
      )
      const seqs = [...first.body.items, ...second.body.items].map((i) => i.seq)
      check(
        seqs.every((seq, i) => i === 0 || seq > (seqs[i - 1] ?? 0)),
        'seq is not strictly increasing across pages',
      )
      check(
        second.body.items.every((i) => i.seq > Number(first.body.nextCursor)),
        'the second page repeats rows before the cursor',
      )
      check(
        Number(second.body.nextCursor) >= Number(first.body.nextCursor),
        'nextCursor went backwards',
      )
      if (sam && samNoticeSeq !== undefined) {
        const samFeed = await call<Feed>(
          hr,
          'GET',
          `/api/assignment-changes?employeeId=${sam.id}&limit=500`,
        )
        const visible = samFeed.body.items.some((i) => i.seq === samNoticeSeq)
        show(
          visible
            ? `  Sam's nightly change (seq ${samNoticeSeq}) is visible in the feed.`
            : `  Sam's nightly change (seq ${samNoticeSeq}) is still inside the 30 s lag: the feed holds it back, /api/notices already shows it. Poll again in 30 s with the same cursor and it appears.`,
        )
      }
    },
  )

  await step(
    'Attention report and who may see what',
    'The attention report counts what HR should look at. An employee can read only their own policies, not the HR screens. HR of another company cannot even tell an Acme employee exists.',
    async ({ call, show, check }) => {
      const report = await call<Attention>(hr, 'GET', '/api/reports/attention')
      show(`  counts ${compact(report.body.counts)}`)
      check(report.status === 200, `attention answered ${report.status}`)
      const priyaClient = await session('priya@acme.test')
      const own = await call<PoliciesOnDate>(priyaClient, 'GET', '/api/me/policies')
      show(`  Priya sees her own ${own.body.categories?.length ?? 0} categories`)
      check(own.status === 200 && own.body.employeeId === priya?.id, 'Priya cannot read her own')
      const hrRoute = await call<Problem>(priyaClient, 'GET', '/api/employees')
      check(
        hrRoute.status === 403,
        `employee on an HR route answered ${hrRoute.status}, expected 403`,
      )
      const globex = await session('hr@globex.test')
      const foreign = await call<Problem>(globex, 'GET', `/api/employees/${priya?.id ?? ''}`)
      check(
        foreign.status === 404,
        `Globex HR reading Priya answered ${foreign.status}, expected 404`,
      )
    },
  )

  await step(
    'Tracing one request through the logs',
    'Every response carries an X-Request-Id; a caller may send its own. Errors repeat it as requestId, and every server log line has it, so one id finds the whole story.',
    async ({ call, show, check }) => {
      const requestId = `demo-${RUN}`
      const missing = await call<Problem>(hr, 'GET', `/api/employees/${randomUuid()}`, undefined, {
        headers: { 'x-request-id': requestId },
      })
      const header = missing.headers.get('x-request-id')
      show(`  X-Request-Id header: ${header}, body.requestId: ${missing.body?.requestId}`)
      show(`  find it in the server log:  grep '"requestId":"${requestId}"' <server log>`)
      check(missing.status === 404, `answered ${missing.status}, expected 404`)
      check(header === requestId, 'the response header does not echo the request id')
      check(missing.body?.requestId === requestId, 'body.requestId does not echo the request id')
    },
  )

  const passed = results.filter((r) => r.failures.length === 0).length
  const summary = `${passed}/${results.length} steps passed`
  console.log(`\n${summary}`)

  if (WRITE) {
    const sections = results.map(
      (r) => `## ${r.number}. ${r.title}\n\n\`\`\`text\n${r.lines.join('\n').trimEnd()}\n\`\`\`\n`,
    )
    const doc = [
      '# Foresight demo transcript',
      '',
      `Generated by \`node scripts/demo.ts --write\` on ${new Date().toISOString().slice(0, 10)} against \`${BASE_URL}\`; the server's "today" was ${today} at the start. Run suffix \`${RUN}\`.`,
      '',
      `**${summary}**`,
      '',
      ...sections,
    ].join('\n')
    writeFileSync(TRANSCRIPT_PATH, doc)
    console.log(`Transcript written to docs/working-notes/demo-transcript.md`)
  }

  if (passed !== results.length) process.exit(1)
}

await main()
