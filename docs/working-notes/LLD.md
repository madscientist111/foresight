# Low-level design: policy assignments

Dec 7, 2026 · @Devanshu bhatt · Draft 2, after the DeepSeek review

## Scope and stack

The prototype builds Define, Resolve and Recompute, with sign-in. Cut for the 5–6 hour budget: the keep / priority / migrate overlap flow, employee change requests, a stored notifications table, parent and child jobs, the upcoming-changes endpoint, and versioning of stored assignments. A React SPA (Vite, React Router, shadcn/ui, Tailwind, TanStack Query) is built after the backend, in a pnpm monorepo (apps/api, apps/web, packages/contracts); \`npm start\` serves both from one Hono server. Screens: sign-in, people and the employee page with a "Why?" drawer, new-hire live preview, rule editor with "affects N" confirm, HR today, and the employee's own view.

| Concern | Choice |
| --- | --- |
| Runtime and API | Node, TypeScript, Hono with `@hono/zod-openapi` (every route's request and response is a zod schema; OpenAPI JSON and a Swagger page are generated) |
| Database | Postgres through Drizzle. `npm start` migrates, seeds sample data and serves on embedded PGlite. Setting `DATABASE_URL` uses real Postgres (Docker Compose file included) |
| Migrations | Tables from Drizzle; `btree_gist`, exclusion constraints and partial indexes in a raw SQL migration both drivers run. Startup fails fast if `btree_gist` is missing |
| Auth and tenancy | better-auth, email and password, organization plugin. A company is an organization; `company_id` (text, the organization id) comes from the session's active organization. Roles: `owner`, `hr_admin`, `employee` |
| IDs | UUIDv7 made in the app, so IDs sort by creation time |
| Dates | Calendar days in the company's timezone. A range is `valid_from` (inclusive) to `valid_to` (exclusive; null = open) |
| Errors | RFC 9457 Problem Details |
| Jobs | Own `recompute_jobs` table; W in-process workers (1 on PGlite, configurable on Postgres); an in-process nightly scheduler |

Modules: `resolver/` is pure TypeScript (no Hono, no Drizzle). `derive/` is the one loader that builds a Resolver input for (employee, date); Recompute, previews and reads all use it, so stored and on-demand answers cannot differ. `recompute/` writes assignments. `api/` holds routes. `db/` holds schema and queries.

## Code conventions

These also go into the repo's `AGENTS.md` (with `CLAUDE.md` pointing to it), so people and coding agents follow the same rules.

1. **Request pipeline.** Every route runs, in order: input validation (zod schema) → `requireSession` → `requireRole` → load the target record (404) → business eligibility (409 or 422) → controller. Every check passes before the controller runs; the controller calls one service and returns. Known conflicts are typed errors that one error boundary maps to Problem Details. Races are stopped by database constraints and locks in the query layer, not by repeating checks.
2. **Services** are arrow-function factories with explicit dependencies, e.g. `createRuleService({ ruleQueries, jobQueries, clock })`. No classes unless a library needs one.
3. **Queries** live in one file per table, `db/queries/<table>.queries.ts`, and are reused across services. Routes never hold SQL. Every query takes `companyId`.
4. **Request context.** Middleware sets `requestId`, `user`, `companyId` and `role` with `c.set`; the types are declared once in `api/context.ts`.
5. **Request IDs.** Taken from an incoming `X-Request-Id` or generated; returned in the `X-Request-Id` header and in every error body; included in every log line, so one request can be traced end to end.
6. **Migrations only through tooling.** `drizzle-kit generate` for tables, `drizzle-kit generate --custom` for exclusion constraints and partial indexes, the better-auth CLI for auth tables, `drizzle-kit migrate` to apply. No `push`, no hand-made migration files.
7. **Checks before each commit:** typecheck, oxlint, Prettier check, tests, build.
8. **Style.** ES2015+ only, `const` by default, named arrow functions, pure functions for calculations (the Resolver), I/O only in query modules.
9. **Commits** at each finished build step.
10. **Docs.** `docs/working-notes/project-setup.md` records versions, commands and decisions; the README is the runbook, including how to trace a request by its ID.

## Glossary

| Term | Meaning |
| --- | --- |
| Category | A kind of policy (pay schedule, vacation, app access). Cardinality `one` or `many`, fixed at creation. May have a dated default policy |
| Policy | One option inside a category |
| Rule | Gives one or more policies to people who match it; versioned, never deleted |
| Condition group | AND-ed conditions. A rule matches when any include group matches and no exclude group matches |
| Specificity | Conditions in the largest matching include group |
| Override | HR action on one employee: `pin` forces a policy on; `block` forces one off (`many` only) |
| Resolver | Pure function: one employee, one date → decisions per category |
| Recompute | The only writer of `policy_assignments` and `assignment_changes` |
| Change feed | `assignment_changes`, read by downstream systems through a cursor |

## Database schema

Every table has `id uuid` (v7), `company_id text` (the organization id; first column of every index) and `created_at`. Input tables with dates also have `recorded_at` and `superseded_at`: a correction supersedes old rows and inserts new ones, so `knownAt` can show what was believed then. Outputs are not versioned; their history is the change feed. Exclusion constraints use `daterange(valid_from, valid_to) WITH &&`, apply to rows where `superseded_at is null`, and are `DEFERRABLE INITIALLY DEFERRED`, so a correction can supersede and insert in one transaction in any order. Unique names are partial (`where archived_at is null`), so an archived name can be reused.

Every table, without exception, also has `updated_at`, set on every write (query helpers and jobs included). Append-only tables keep it equal to `created_at`.

better-auth owns `user`, `session`, `account`, `verification`, `organization` (plus `timezone`), `member` and `invitation`.

**Reference data**

| Table | Columns | Constraints |
| --- | --- | --- |
| `departments`, `work_locations`, `groups` | name, archived\_at (work\_locations also country, state) | unique (company\_id, name) where not archived |
| `categories` | key, name, cardinality (`one`/`many`) | unique (company\_id, key); cardinality never updated |
| `category_defaults` | category\_id, policy\_id, valid\_from, valid\_to, recorded\_at, superseded\_at | no overlap per category |
| `policies` | category\_id, name, config jsonb, archived\_at | unique (company\_id, category\_id, name) where not archived; archive refused while a live rule, pin or default uses it |

**Inputs**

| Table | Columns | Constraints and indexes |
| --- | --- | --- |
| `employees` | user\_id (null), full\_name, email | unique (company\_id, email); unique (company\_id, user\_id) where not null |
| `employee_versions` | employee\_id, valid\_from, valid\_to, employment\_type, pay\_type (salaried/hourly), country, state, department\_id, work\_location\_id, position\_type, position\_level int, work\_mode, manager\_id (null), hire\_date, recorded\_at, superseded\_at, recorded\_by | no overlap per employee; a full snapshot per range; no row on a date = not employed. Index (company\_id, employee\_id, valid\_from); partial (company\_id, valid\_to); (company\_id, manager\_id); (company\_id, hire\_date) |
| `group_memberships` | group\_id, employee\_id, valid\_from, valid\_to, recorded\_at, superseded\_at | no overlap per (group, employee); partial index on valid\_to |
| `rules` | name | ID order = creation order |
| `rule_versions` | rule\_id, version, valid\_from, valid\_to, priority (null), recorded\_at, superseded\_at, created\_by | unique (rule\_id, version); no overlap per rule |
| `rule_version_policies` | rule\_version\_id, policy\_id | primary key both; at most one policy per `one` category (checked on save) |
| `rule_condition_groups` | rule\_version\_id, kind (`include`/`exclude`), position |  |
| `rule_conditions` | group\_id, rule\_version\_id, field, operator, values jsonb, position | index (company\_id, field): the dependency index |
| `overrides` | employee\_id, policy\_id, category\_id and single (both copied from the policy on the server), kind (`pin`/`block`), valid\_from, valid\_to, reason, created\_by, recorded\_at, superseded\_at | no overlap per (employee, policy); no overlap per (employee, category) where kind = pin and single; block refused when single |

**Outputs and system**

| Table | Columns | Constraints and indexes |
| --- | --- | --- |
| `policy_assignments` | employee\_id, policy\_id, category\_id, single, valid\_from, valid\_to, source (`rule`/`override`/`default`), reason jsonb, job\_id | no overlap per (employee, category) where single; no overlap per (employee, policy); index (company\_id, employee\_id, valid\_from), (company\_id, policy\_id, valid\_from). Never starts after today |
| `assignment_changes` | seq bigint identity, employee\_id, category\_id, effective\_date, before jsonb (policy ids), after jsonb, job\_id, cause\_event\_id | the change feed; index (company\_id, seq), (company\_id, effective\_date) |
| `recompute_jobs` | scope jsonb, scope\_key, batch\_of (null), cause\_event\_id, status (`queued`/`running`/`done`/`failed`/`merged`), attempts, run\_after, locked\_at, locked\_by, error, finished\_at | unique (company\_id, scope\_key) where queued; index (status, run\_after, id) |
| `events` | actor\_type, actor\_id, entity\_type, entity\_id, action, before, after | audit of input changes only; append-only |
| `nightly_runs` | run\_date, status, started\_at, finished\_at | primary key (company\_id, run\_date) |

**DB diagram.** The full schema in DBML: every table, column, type, key, index and relationship, with the exclusion constraints and partial indexes in each table's note (DBML can't express those). Paste it into dbdiagram.io to see the diagram. It passes the official `@dbml/core` parser (23 tables, 56 references, 10 enums) and goes into the repo as `docs/schema.dbml`.

See `docs/schema.dbml` (the source of truth for the schema).

## Resolver

Pure: same input, same output. `derive(employeeId, date)` builds its input; every value in it is as of `date` (version, memberships, whether anyone reports to the employee on that date, tenure on that date, defaults on that date).

```ts
type ResolveInput = {
  date: string;
  employee: EmployeeSnapshot | null;       // null = not employed on date → no decisions, no gaps
  derived: { managesAnyone: boolean; tenureMonths: number; groupIds: string[] };
  rules: RuleVersion[]; overrides: Override[];
  categories: { id: string; cardinality: 'one' | 'many'; defaultPolicyId: string | null }[];
};
type Step = 'specificity' | 'priority' | 'effective_date' | 'rule_id';
type Candidate = {
  ruleVersionId: string; policyId: string; specificity: number;
  priority: number | null; validFrom: string; checks: ConditionCheck[]; lostAt?: Step | 'pin';
};
type CategoryDecision = {
  categoryId: string;
  outcome: 'picked' | 'pinned' | 'default' | 'gap' | 'all_matches' | 'none';
  policies: { policyId: string; source: 'rule' | 'override' | 'default'; ruleVersionIds: string[] }[];
  decidedAt?: Step;                         // one categories, when picked by rules
  winnerIsArbitrary: boolean;               // true when decidedAt = rule_id
  candidates: Candidate[];                  // every matching rule, with its checks
  blocked: string[];                        // many categories: policies removed by a block
};
```

**Matching.** A group matches when all its conditions match; a rule matches when any include group matches and no exclude group matches. Exclusions only affect their own rule. Fields: `employment_type`, pay\_type, `country`, `state`, `department_id`, `work_location_id`, `position_type`, `position_level`, `work_mode`, `manager_id`, `manages_anyone`, `tenure_months`, `hire_date`, `group`. Operators: `is`, `is_not`, `any_of`, `none_of`; `gte`, `lt` for `tenure_months` and `position_level`; `before`, `on_or_after` for `hire_date`.

**Tenure.** One exported function used everywhere: `addMonths(d, n)` adds months and clamps to the month's last day; `tenureMonths(hire, date)` = the largest n with `addMonths(hire, n) <= date`. So tenure n starts exactly on `addMonths(hire, n)`, which is also the boundary date Recompute and the nightly job use. A hire on 31 Jan reaches 1 month on 29 Feb (leap year).

**Picking, per category.**

1. Candidates: each (matching rule version, its policy in this category).
2. `one`: a pin wins (`outcome = pinned`, every candidate `lostAt = pin`). Otherwise sort by specificity (high first), priority (low first, null last), `valid_from` (earliest first), rule ID (oldest first). Each loser's `lostAt` is the first step where it fell behind. No candidate: the default on that date (`default`), else `gap`.
3. `many`: candidates' policies minus blocked ones, plus pinned ones. A policy both pinned and given by a rule has `source = override`. Nothing left: `none` (with `blocked` filled in, so "why doesn't Sam have Figma" is answerable).

**Worked example.** Priya on 2026-12-06: US, CA, salaried.

| Candidate | Matched group | Specificity | Priority | Result |
| --- | --- | --- | --- | --- |
| California semi-monthly v1 | US, CA, salaried | 3 | null | Winner, `decidedAt = specificity` |
| US bi-weekly v4 | US | 1 | 10 | `lostAt = specificity` |
| Contractor monthly v1 | none |  |  | Not a candidate |

Priority only matters between rules of equal specificity; rule previews warn when a priority is set on a rule that loses on specificity.

## Recompute and nightly

**Writing a change.** One transaction holds the input rows, an `events` row and a job: `INSERT … ON CONFLICT (company_id, scope_key) WHERE status = 'queued' DO UPDATE SET from = least(from, excluded.from)`. Two saves at once therefore merge into one job instead of failing.

**Where recompute starts (`from`).** One helper, `changedFrom(old, new)`, used by every write: the earliest date on which the old and the new row differ (for a shortened range, the new end; for a lengthened one, the old end; for a moved start, the earlier start; for a new row, its start). Then `from = min(that, today)`: no stored row ever starts after today.

| Change | Scope | Affected employees |
| --- | --- | --- |
| Employee version written, corrected or ended (incl. offboarding) | `emp:<id>` | the employee, plus the `manager_id` of the old and new snapshots (their `manages_anyone` can flip) |
| Group membership | `emp:<id>` | the member |
| Override | `emp:<id>` | the employee |
| Rule version saved or ended | `rule:<id>` | everyone the old or new version matches (conditions turned into SQL on `employee_versions`) plus everyone holding an assignment from the rule |
| Category default | `cat:<id>` | everyone in that category's gap or on its default, plus everyone with no candidate |

A `rule` or `cat` job, when it runs, finds its employees, inserts batch jobs of up to 500 (`batch_of` = its id) and finishes. `GET /jobs/:id` counts its batches by status.

**Running.** Each worker claims a batch: `… WHERE status = 'queued' AND run_after <= now() ORDER BY run_after, id FOR UPDATE SKIP LOCKED LIMIT 1`. Per employee, in its own short transaction:

1. `pg_advisory_xact_lock(employee)`.
2. Boundary dates in `[from, today]`: starts and ends of the employee's versions, memberships, overrides, the matching rule versions and defaults; tenure dates `addMonths(hire_date, n)` for every n used by a live `tenure_months` condition; starts and ends of their reports' versions.
3. `derive` + Resolver at `from` and each boundary; merge neighbouring equal results (same policies and sources) into segments; the last is open-ended.
4. Diff against `policy_assignments` overlapping `[from, ∞)` on (category, policy, source, valid\_from, valid\_to). Equal rows stay; if only the reason differs, it is updated in place with no change row. Rows no longer produced are deleted; a row that began before `from` is cut to end at `from`. New rows are inserted.
5. For each (category, date) where the set of policies changed, insert an `assignment_changes` row with before and after.

The same job run twice writes nothing the second time. A worker yields between employees, so the API stays responsive on PGlite. Locks older than 5 minutes are reclaimed: the job returns to `queued`, or, if a queued job with that key exists, becomes `merged` and widens that job's `from`. After 5 attempts it is `failed` and shows on the attention report.

**Throughput.** The freshness targets assume per-employee cost under about 20 ms (the timing spike checks this) and 4 workers on Postgres: 10k employees in 20 batches across 4 workers is about 50 s.

**Nightly.** Every 15 minutes the scheduler finds companies whose local midnight passed with no `nightly_runs` row for that date. It runs once from the earliest missed date: it queues employees with a boundary on any date in that span, found through the `valid_to`, `valid_from` and `hire_date` indexes (for tenure: for each n in use, the hire dates whose `addMonths(hire, n)` falls in the span). Then it writes the `nightly_runs` rows. `POST /admin/nightly {date}` runs the same code. "Changes today" notices are not stored: they are the `assignment_changes` rows with that `effective_date`.

**Change feed.** Consumers read `assignment_changes` where `seq > cursor` and `created_at < now() - 30 s`. The lag covers transactions that took a sequence number but committed late; delivery is at least once, so consumers de-duplicate on `seq`.

## API endpoints

All routes except `/api/auth/*` need a session; `company_id` is the active organization. `hr_admin` and `owner` call everything; `employee` only `/me/*`. Lists take `cursor` and `limit` (max 500) and return `{ items, nextCursor }`. Writes return `jobId`. Previews return a `fingerprint` that the matching write must send back.

List endpoints also take `query` (case-insensitive keyword search over fields named per resource, e.g. employee name and email), filters as named query parameters (e.g. `GET /employees?query=priya&departmentId=…&asOf=…`), and `sortBy` and `sortOrder`, with the ID as the tie-breaker. Unknown fields are refused by the schema.

**Fingerprint.** sha256 of the canonical request body plus, for every input row the preview read, (table, id, recorded\_at, superseded\_at). A write recomputes it the same way; if it differs, 409 `stale_preview`. Rule previews read the rule's old version and every employee row they matched; employee previews read that employee's inputs.

**Setup**

| Method and path | Request | Response | Errors |
| --- | --- | --- | --- |
| better-auth `POST /api/auth/sign-in/email`, `/api/auth/organization/set-active` |  | session | 401 |
| `GET, POST /departments`, `/work-locations`, `/groups`; `POST /…/:id/archive` | `{ name, … }` | row | 409 `duplicate` |
| `GET, POST /categories` | `{ key, name, cardinality }` | row | 409 `duplicate` |
| `POST /categories/:id/defaults` | `{ policyId, validFrom, validTo? }` | `{ default, jobId }` | 409 `overlap` |
| `GET, POST /policies`; `POST /policies/:id/archive` | `{ categoryId, name, config }` | row | 409 `duplicate`, `policy_in_use` |
| `GET /policies/:id/assignments?date=` |  | employees holding it on that date |  |
| `GET /rule-fields` |  | `[{ field, operators, valueType, values? }]` |  |

**Employees and groups**

| Method and path | Request | Response | Errors |
| --- | --- | --- | --- |
| `POST /employees/preview` | `{ attributes, validFrom }` | `{ categories: CategoryDecision[], fingerprint }`: what a new hire would get | 422 |
| `POST /employees` | `{ fullName, email, attributes, validFrom, fingerprint }` | `{ employee, version, jobId }` | 409 `duplicate`, `stale_preview`; 422 `manager_cycle` |
| `GET /employees?asOf=`; `GET /employees/:id?asOf=&knownAt=`; `GET /employees/:id/versions` |  | employee and versions | 404 |
| `POST /employees/:id/versions/preview` | `{ attributes, validFrom, validTo?, mode: 'change' \| 'correction' }` | `{ changes: [{ categoryId, date, fromPolicyIds, toPolicyIds }], fingerprint }` | 422 |
| `POST /employees/:id/versions` | same + `fingerprint` | `{ version, jobId }` | 409 `stale_preview`; 422 `manager_cycle` |
| `POST /employees/:id/offboard` | `{ lastDay, fingerprint }` | `{ jobId }` | 409 `stale_preview` |
| `POST /groups/:id/members`; `PATCH /group-memberships/:id` | `{ employeeId, validFrom, validTo? }`; `{ validTo }` | `{ membership, jobId }` | 409 `overlap` |

**Rules and overrides**

| Method and path | Request | Response | Errors |
| --- | --- | --- | --- |
| `GET /rules`; `GET /rules/:id`; `GET /rules/:id/versions` |  | rule, versions, conditions, policies | 404 |
| `POST /rules/preview` | `{ ruleId?, draft: { name, policyIds, validFrom, validTo?, priority?, groups: [{ kind, conditions: [{ field, operator, values }] }] } }` | `{ matchCount, changes: [{ employeeId, categoryId, fromPolicyIds, toPolicyIds }], overlaps: [{ ruleId, count, outcome: 'wins' \| 'loses' \| 'tie' }], warnings, fingerprint }` | 422 `invalid_rule` |
| `POST /rules`; `POST /rules/:id/versions` | `{ draft, fingerprint, expectedVersion? }` | `{ ruleId, versionId, jobId }` | 409 `stale_preview`, `version_conflict`; 422 `invalid_rule`, `two_policies_one_category`, `priority_required` (an overlap is decided by rule ID) |
| `POST /rules/:id/end` | `{ validTo, fingerprint }` | `{ versionId, jobId }` | 409 `stale_preview` |
| `POST /overrides`; `PATCH /overrides/:id` | `{ employeeId, policyId, kind, validFrom, validTo?, reason }`; `{ validTo }` | `{ override, jobId }` | 409 `override_conflict`; 422 `block_on_one_category` |

**Reading and audit**

| Method and path | Request | Response | Errors |
| --- | --- | --- | --- |
| `GET /employees/:id/policies?date=` |  | `{ date, employeeId, categories: [{ categoryId, outcome, policies, reason }] }`. Up to today from stored rows; after today from the Resolver | 404 |
| `POST /resolve` | `{ date, employeeIds?, categoryIds?, cursor?, limit? }` | `{ items: [{ employeeId, categories }], nextCursor }` (same `categories` shape) | 422 |
| `GET /employees/:id/policies/:categoryId/explain?date=` |  | the `CategoryDecision`: the stored reason up to today, the Resolver after | 404 |
| `GET /employees/:id/assignment-history?categoryId=` |  | `[{ policyId, validFrom, validTo, source, jobId }]` plus that category's change rows |  |
| `GET /assignment-changes?cursor=&limit=` |  | `{ items: [{ seq, employeeId, categoryId, effectiveDate, before, after }], nextCursor }` |  |
| `GET /events?entityType=&entityId=` |  | input audit |  |
| `GET /jobs/:id`; `GET /jobs?status=` |  | `{ status, batches: { queued, running, done, failed } }` | 404 |
| `GET /reports/attention` |  | `{ gaps, onDefault, arbitraryWinners, stalePins (pins equal to what rules give), failedJobs }`, employed people only |  |
| `GET /notices?date=` |  | that date's `assignment_changes` |  |
| `POST /admin/nightly` | `{ date }` | `{ runDates, jobIds }` |  |
| `GET /me/policies?date=` |  | own `categories` | 404 `no_employee_record` |

Errors: `{ type: 'https://errors.foresight.dev/<code>', title, status, detail, errors? }`.

Every response carries an `X-Request-Id` header; Problem Details bodies also include `requestId`, and the logs use the same ID.

## Invariants

| Invariant | Enforced by |
| --- | --- |
| One current policy per employee per `one` category per date | Exclusion constraint on `policy_assignments` where single |
| One current version per employee per date | Exclusion constraint on `employee_versions` |
| No two pins in a `one` category at once; no pin and block on one policy at once | Exclusion constraints on `overrides` using the copied `single` |
| No stored assignment starts after today | `from = min(changedFrom, today)`; test asserts it |
| Only Recompute writes assignments and changes | Only `recompute/` imports those writers |
| Every input change has a job | Change, event and job in one transaction; job insert merges on conflict |
| One writer per employee | `pg_advisory_xact_lock` |
| Stored and on-demand answers agree | Both use `derive` + Resolver; test compares them on fixture dates |
| Same inputs, same result | Pure Resolver; rule ID (time-ordered) as the last tie-break |
| Company isolation | `company_id` from the session in a shared query helper |
| No manager loops | Checked on every version write |

## Edge cases

| Given | When | Then |
| --- | --- | --- |
| Equal specificity, equal priority, same start | Rule save | 422 `priority_required` |
| A pin on someone a rule's exception leaves out | Resolve | The pin wins |
| Sam hired 2024-12-07; rule tenure ≥ 24 months → 20 days | Nightly for 2026-12-07 | 15-day row ends, 20-day row starts; a change row dated 2026-12-07 is the notice |
| Hire on 2024-01-31, rule tenure ≥ 1 month | Resolve 2024-02-29 | Tenure 1; the boundary is the same day |
| Priya's state entered as TX from 1 Jul; really CA | Correction | TX rows superseded; assignments from 1 Jul rewritten; `GET /employees/:id?knownAt=` before the fix shows TX |
| Dana, Ana's only report, leaves | Offboard Dana | Dana and Ana recomputed; Ana loses the manager training |
| A rule version starting 2027-01-01 saved in December | Save | Job runs from today, writes nothing new; the nightly for 1 Jan applies it |
| HR shortens Sam's pin to end today | PATCH | Recompute from today; the pin stops applying today |
| Two HR admins save the same rule at once | Both commit | One merged job; the second save without the new `expectedVersion` gets 409 |
| HR previews, someone changes an input, HR confirms | Confirm | 409 `stale_preview` |
| Category default changes from 1 Mar | Save default | `cat:` job from 1 Mar; earlier rows untouched |
| New hire starting 2027-01-05 | Read 2026-12-20 | No row yet; `POST /employees/preview` showed their policies before creation |
| Worker crashes mid-batch | Lock older than 5 minutes | Batch re-queued; finished employees write nothing on rerun |
| A downstream system polls while a batch is committing | Feed read | Rows newer than 30 s are held back; nothing is skipped |

## Confirmed details

1. **Auth stays:** better-auth with the organization plugin.
2. `state` means residence; rules read only residence for now.
3. `position_level` is a number (L60 → 60).
4. `work_mode` values: `remote`, `office`, `hybrid`.
5. `position_type` (HR's label) and `manages_anyone` (derived) both exist.
6. Numbers: 500 per batch, 4 workers on Postgres, 5-minute lock, 5 attempts, 30-second feed lag, scheduler every 15 minutes.
