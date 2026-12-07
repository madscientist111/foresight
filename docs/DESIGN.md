# Foresight: policy assignments design

## 1. What it does

HR admins define policies and the rules that give them to employees. The system stores which policy each employee holds in each category on each date, with the reason it was picked. When an input changes (an attribute, a rule, a membership, an override, a default, or the calendar), only affected employees are recomputed, and each assignment change goes to a change feed that downstream systems poll.

| Task          | How                                                                                                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Define**    | HR writes inputs: categories, policies, rules (conditions on employee fields), groups, overrides (pin / block), category defaults, employee versions. Employee and rule writes are previewed first.                                              |
| **Resolve**   | A pure function, the **Resolver**, turns one employee on one date into one decision per category. Dates up to today are read from stored rows; future dates are resolved on demand.                                                              |
| **Reconcile** | Each write queues a recompute job in the same transaction. A worker re-runs the Resolver for affected employees, diffs against stored rows and writes only what changed. A nightly run catches date-driven changes such as tenure anniversaries. |

Stack: Node, TypeScript, Hono, Drizzle, Postgres (embedded PGlite by default), better-auth. `npm start` migrates, seeds a demo company and serves on port 8787 with "today" pinned to 2026-12-06.

## 2. Architecture

```mermaid
flowchart LR
  Web[Web app / API client] --> Pipe["/api request pipeline<br/>zod -> session -> role -> load -> eligibility"]
  Pipe --> Define["define/ services<br/>rules, employees, overrides, defaults"]
  Pipe --> Read["read/ services<br/>policies, explain, history"]
  Define -- "one transaction" --> Inputs[("input tables<br/>+ events + recompute_jobs")]
  Nightly["nightly/<br/>boundary discovery"] -- "queues jobs" --> Inputs
  Inputs --> Worker["recompute/ worker<br/>SKIP LOCKED, advisory lock per employee"]
  Worker --> Out[("policy_assignments<br/>+ assignment_changes")]
  Out --> Read
  Out --> Feed["change feed<br/>GET /api/assignment-changes"]
  subgraph Pure[shared, pure]
    Derive["derive/<br/>builds Resolver input"] --> Resolver["resolver/<br/>resolve()"]
  end
  Define -. preview .-> Pure
  Worker -.-> Pure
  Read -. "date > today" .-> Pure
```

`resolver/` imports no Hono and no Drizzle. `derive/` is the only code that builds a Resolver input for (employee, date), so a preview, a recompute and a future-date read cannot disagree. `recompute/` is the only writer of `policy_assignments` and `assignment_changes`; a test (`test/recompute/boundary.test.ts`) fails if any other file imports those writers.

**How a change flows**

1. **Preview.** HR edits an input. The preview endpoint runs `derive` + Resolver with the draft spliced in and returns the downstream changes plus a `fingerprint` of the rows it read.
2. **Save.** The write re-checks the fingerprint (409 `stale_preview` if anything moved), then commits in one transaction (`recordChange`): the new input rows, one `events` row and the recompute job. A change can never exist without its job.
3. **Recompute.** A worker claims the job, finds the affected employees, resolves each one from the job's `from` date to today, diffs against stored rows, and writes assignment rows plus one `assignment_changes` row per (category, date) whose policy set changed.
4. **Read.** `GET /api/employees/{id}/policies?date=` reads stored rows for dates up to today and resolves on demand after today. Downstream systems poll the change feed with a cursor.

## 3. Resolution rules

Each **category** (pay schedule, vacation, app access) has a fixed cardinality: `one` (exactly one policy per employee per date) or `many`. A **rule** version gives one or more policies to employees who match it. A rule matches when any of its include condition groups matches (all conditions in the group pass) and no exclude group matches. An exclusion only affects its own rule.

Rule fields: `employment_type`, `pay_type`, `country`, `state`, `department_id`, `work_location_id`, `position_type`, `position_level`, `work_mode`, `manager_id`, `manages_anyone`, `tenure_months`, `hire_date`, `group`. `manages_anyone`, `tenure_months` and `group` are derived by `derive` for the date.

**Pick order for a `one` category** (`compareCandidates` in `resolver/resolve.ts`):

| Step | Rule                                                                | Recorded as                                      |
| ---- | ------------------------------------------------------------------- | ------------------------------------------------ |
| 0    | An HR pin wins over every rule                                      | `outcome: pinned`, every candidate `lostAt: pin` |
| 1    | **Specificity**: most conditions in the matching include group wins | `specificity`                                    |
| 2    | **Priority**: lower number wins; no priority sorts last             | `priority`                                       |
| 3    | **Earliest start** of the rule version                              | `effective_date`                                 |
| 4    | **Oldest rule** (UUIDv7 rule IDs sort by creation time)             | `rule_id`                                        |

Step 4 keeps the Resolver deterministic, but a winner picked by rule ID is arbitrary. So a rule save that would produce such a tie (with a different policy) is refused with 422 `priority_required`, naming the other rule. The rule preview shows the same thing earlier, as `overlaps: [{ ruleId, count, outcome: 'wins' | 'loses' | 'tie' }]`.

**`many` categories.** The result is every policy given by a matching rule, minus blocked ones, plus pinned ones (`outcome: all_matches`, or `none` if empty). A pin beats a block on the same policy and is stored with `source: override`. Blocked policies are listed in `blocked`, so "why doesn't Sam have Figma" has an answer.

**Defaults and gaps.** A `one` category may have a dated default policy (only `one` categories; 422 `default_on_many_category`). No candidate and a default: `outcome: default`. No candidate and no default: `outcome: gap`, listed on the attention report. A person with no employee version on the date is not employed and gets no decisions.

**The stored reason.** Each `policy_assignments` row stores the full `CategoryDecision` as `reason` jsonb: outcome, winner and source, the deciding step (`decidedAt`), and every candidate rule with its name, specificity, priority, start, per-condition checks (expected vs the employee's actual value) and the step where it lost. "Why does X have Y on date Z" is a row lookup (`.../policies/{categoryId}/explain?date=`); old rules are never re-run.

## 4. Staying correct over time

| Mechanism                  | What it guarantees                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bitemporal inputs**      | Dated rows use `[valid_from, valid_to)` (null = open) in calendar days of the company timezone; assignments too, so any past date is a lookup. Input rows also carry `recorded_at` / `superseded_at`. A correction (`mode: 'correction'`) supersedes rows instead of editing them, so `GET /api/employees/{id}?knownAt=` shows what was believed at a past instant.                                                                                                                                                                                                 |
| **Splice, never update**   | `spliceRange` (`define/splice.ts`) supersedes the overlapped rows and re-inserts head and tail pieces around the new range. Input rows are never updated or deleted.                                                                                                                                                                                                                                                                                                                                                                                                |
| **Where recompute starts** | `changedFrom(old, new)` returns the first date the old and new rows differ; `jobFrom` caps it at today. No stored assignment starts after today.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **One writer**             | Only `recompute/` writes outputs. Each employee is recomputed in its own transaction under `pg_advisory_xact_lock`, so two jobs touching one person serialize.                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Idempotent diff**        | `planEmployeeWrites` (`recompute/plan.ts`, pure) resolves `from` and every boundary date up to today (starts and ends of the employee's versions, memberships, overrides, matching rule versions, defaults, reports' versions, tenure thresholds), merges equal neighbours into segments, and diffs them with stored rows. Equal rows stay; a reason-only difference is updated in place with no change row. Running the same job twice writes nothing.                                                                                                             |
| **Database constraints**   | Eight exclusion constraints (`daterange ... WITH &&`, `btree_gist`) on current rows, `DEFERRABLE INITIALLY DEFERRED` so a splice can insert and supersede in any order. E.g. one assignment per (employee, `one` category) per day. Violations map to typed 409s.                                                                                                                                                                                                                                                                                                   |
| **Queue**                  | `recompute_jobs`. Claims use `FOR UPDATE SKIP LOCKED` ordered by `run_after, id`. A partial unique index keeps one queued job per scope key (`emp:<id>`, `rule:<id>`, `cat:<id>`); a second save merges into it with `ON CONFLICT ... DO UPDATE`, widening `from` to the earlier date. `rule:` and `cat:` jobs split into batches of 500 employees. Errors retry with backoff; the 5th failure is `failed`. Locks older than 5 minutes are reclaimed (re-queued, or `merged` into a queued job with the same key).                                                  |
| **Nightly**                | For each company, covers every day from its last `nightly_runs.run_date` to the target date, so a missed night is caught up. It queues employees whose version, membership or override starts or ends in the span, their managers, and everyone whose tenure anniversary for a threshold used by a live `tenure_months` condition falls in it. `addMonths` clamps to month end, so a hire on 2024-01-31 reaches 1 month on 2024-02-29. Rules and defaults with a boundary in the span get one job each. The run, its `events` row and its jobs are one transaction. |
| **Preview fingerprint**    | `sha256(canonical body + sorted "table\|id\|recordedAt\|supersededAt" of every row the preview read)`. The write recomputes it inside its transaction; a mismatch is 409 `stale_preview`, so HR never confirms an impact they did not see.                                                                                                                                                                                                                                                                                                                          |
| **`version_conflict`**     | Rule saves send `expectedVersion`; the rule row is locked and compared with the latest version. Two admins editing one rule: the second gets 409 `version_conflict`.                                                                                                                                                                                                                                                                                                                                                                                                |
| **Change feed**            | `assignment_changes` rows with `seq > cursor` and older than 30 s; a row is also held back while a smaller `seq` is still inside the lag, so a late commit is never skipped. Delivery is at least once; consumers de-duplicate on `seq`.                                                                                                                                                                                                                                                                                                                            |
| **Audit**                  | `events` is append-only (actor, entity, action, before, after). Assignment rows name the job that wrote them; change rows name their cause event.                                                                                                                                                                                                                                                                                                                                                                                                                   |

## 5. Database schema

Every table has a UUIDv7 `id`, `company_id` (first column of every index; every query takes it), `created_at` and `updated_at`. The full schema, with every column, index and constraint, is in `docs/schema.dbml` (paste into dbdiagram.io).

| Group     | Table                                                               | Key columns                                                                                       | Constraint that matters                                                                          |
| --------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Reference | `departments`, `work_locations`, `groups`                           | name, archived_at                                                                                 | unique live name                                                                                 |
| Reference | `categories`                                                        | key, cardinality `one`/`many`                                                                     | cardinality never changes                                                                        |
| Reference | `policies`                                                          | category_id, name, config jsonb                                                                   | archive refused while a rule, pin or default uses it (`policy_in_use`)                           |
| Input     | `category_defaults`                                                 | category_id, policy_id, valid range                                                               | one current default per category per day                                                         |
| Input     | `employees`                                                         | full_name, email, user_id                                                                         | unique email per company                                                                         |
| Input     | `employee_versions`                                                 | full attribute snapshot, manager_id, hire_date, valid range, recorded/superseded                  | one current version per employee per day; no row on a date = not employed                        |
| Input     | `group_memberships`                                                 | group_id, employee_id, valid range                                                                | no overlap per (group, employee)                                                                 |
| Input     | `rules`, `rule_versions`                                            | name; version, priority, valid range                                                              | unique (rule_id, version); no overlap per rule                                                   |
| Input     | `rule_version_policies`, `rule_condition_groups`, `rule_conditions` | policies given; include/exclude groups; field, operator, values                                   | index (company_id, field) finds rules that read a field                                          |
| Input     | `overrides`                                                         | employee, policy, kind `pin`/`block`, reason, valid range                                         | one pin per `one` category per day; no pin and block on one policy; no block in a `one` category |
| Output    | `policy_assignments`                                                | employee, policy, category, valid range, source `rule`/`override`/`default`, reason jsonb, job_id | one assignment per (employee, `one` category) per day; no overlap per (employee, policy)         |
| Output    | `assignment_changes`                                                | seq, employee, category, effective_date, before, after, job_id, cause_event_id                    | the change feed, ordered by `seq`                                                                |
| System    | `recompute_jobs`                                                    | scope jsonb, scope_key, batch_of, status, attempts, run_after, locked_at                          | one queued job per scope key                                                                     |
| System    | `events`, `nightly_runs`                                            | actor, entity, before, after; run_date                                                            | append-only; one run per (company, date)                                                         |
| Auth      | better-auth tables                                                  | user, session, organization (+ timezone), member                                                  | a company is an organization                                                                     |

Migrations come only from `drizzle-kit generate` (with `--custom` for the exclusion constraints) and the better-auth CLI.

## 6. API

All routes are under `/api` and need a session (except `/api/auth/*`). `company_id` comes only from the session. HR routes need `owner` or `hr_admin`; `employee` can call only `/api/me/*`. Every field is in Swagger at `/api/docs` and in `/api/openapi.json`, generated from the same zod schemas the web app imports from `packages/contracts`.

| Group  | Method and path                                                                    | Request                                                                       | Response                                                                                  |
| ------ | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Define | `GET, POST /categories`, `/policies`, `/departments`, `/work-locations`, `/groups` | name, key, cardinality, ...                                                   | row; lists `{ items, nextCursor }`                                                        |
| Define | `POST /categories/{id}/defaults`                                                   | `policyId, validFrom, validTo?`                                               | default, `jobId`                                                                          |
| Define | `POST /employees/preview`                                                          | `attributes, validFrom`                                                       | decisions per category, `fingerprint`                                                     |
| Define | `POST /employees`                                                                  | `fullName, email, attributes, validFrom, fingerprint`                         | employee, version, `jobId`                                                                |
| Define | `POST /employees/{id}/versions/preview`, `.../versions`                            | `attributes, validFrom, validTo?, mode: change\|correction` (+ `fingerprint`) | `changes: [{ categoryId, date, fromPolicyIds, toPolicyIds }]`; write: version, `jobId`    |
| Define | `POST /employees/{id}/offboard/preview`, `.../offboard`                            | `lastDay` (inclusive) (+ `fingerprint`)                                       | changes; `jobId`                                                                          |
| Define | `POST /groups/{id}/members`, `PATCH /group-memberships/{id}`                       | `employeeId, validFrom, validTo?`                                             | membership, `jobId`                                                                       |
| Define | `POST /rules/preview`                                                              | `ruleId?, draft` or `ruleId, end`                                             | `matchCount, changes, overlaps, warnings, fingerprint`                                    |
| Define | `POST /rules`, `/rules/{id}/versions`, `/rules/{id}/end`                           | `draft` or `validTo`, `fingerprint`, `expectedVersion`                        | `ruleId, versionId, jobId`                                                                |
| Define | `POST /overrides`, `PATCH /overrides/{id}`                                         | `employeeId, policyId, kind, validFrom, validTo?, reason`                     | override, `jobId`                                                                         |
| Read   | `GET /employees/{id}/policies?date=`, `GET /me/policies`                           | date (default today)                                                          | `PoliciesOnDate`                                                                          |
| Read   | `POST /resolve`                                                                    | `date, employeeIds?, categoryIds?, cursor?, limit?`                           | page of `PoliciesOnDate`                                                                  |
| Read   | `GET /employees/{id}/policies/{categoryId}/explain?date=`                          |                                                                               | the decision with rule and policy names                                                   |
| Read   | `GET /employees/{id}/assignment-history`                                           | `categoryId?`                                                                 | stored ranges and change rows                                                             |
| Read   | `GET /policies/{id}/assignments?date=`                                             |                                                                               | who holds a policy on a date                                                              |
| Read   | `GET /assignment-changes?cursor=&limit=`                                           |                                                                               | change feed page                                                                          |
| Read   | `GET /notices?date=`, `GET /reports/attention`, `GET /events`                      |                                                                               | changes that day; gaps, defaults, arbitrary winners, stale pins, failed jobs; input audit |
| Admin  | `GET /jobs`, `GET /jobs/{id}`                                                      | `status?`                                                                     | status with batch counts                                                                  |
| Admin  | `POST /admin/nightly`                                                              | `date, wait?`                                                                 | `runDates, jobIds, today`                                                                 |

Lists take `query`, named filters, `sortBy`/`sortOrder` (ID breaks ties), `cursor`/`limit` (max 500). Request schemas are strict: unknown fields are 422.

**Errors.** One error boundary returns RFC 9457 Problem Details: `{ type, title, status, detail, code, errors?, requestId }`. Codes include 409 `overlap`, `version_conflict`, `stale_preview`; 422 `validation_error`, `manager_cycle`, `priority_required`. `X-Request-Id` is accepted or generated, returned on every response, and present in every log line.

**Example** (trimmed): `GET /api/employees/{priya}/policies?date=2026-12-06`

```json
{
  "date": "2026-12-06",
  "employeeId": "019a...",
  "employed": true,
  "computed": "stored",
  "categories": [
    {
      "key": "pay_schedule",
      "cardinality": "one",
      "outcome": "picked",
      "policies": [
        {
          "policyId": "019b...",
          "name": "Semi-monthly",
          "source": "rule",
          "validFrom": "2023-03-01",
          "validTo": null
        }
      ],
      "reason": {
        "outcome": "picked",
        "decidedAt": "specificity",
        "winnerIsArbitrary": false,
        "candidates": [
          {
            "ruleName": "California semi-monthly",
            "specificity": 3,
            "priority": null,
            "checks": ["..."]
          },
          { "ruleName": "US bi-weekly", "specificity": 1, "priority": 10, "lostAt": "specificity" }
        ],
        "blocked": []
      }
    }
  ],
  "policyNames": { "019b...": "Semi-monthly", "019c...": "Bi-weekly" }
}
```

## 7. User experience

The React app (`apps/web`) is a scaffold today; each screen below is backed by an endpoint that exists.

| Brief question        | Answer                                                                                                                                                                                                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First setup           | Create categories and policies, set a default per `one` category, then add rules. Each rule save goes through a preview that says "affects N people" and shows wins, losses and ties against other rules. The attention report then lists gaps and people on defaults to fix. |
| Onboarding            | `POST /employees/preview` answers "This person will get..." per category, before the employee exists. The save carries the preview's fingerprint.                                                                                                                             |
| Changing an attribute | The version preview lists each downstream change (category, date, old -> new policy) before saving; a stale preview is refused, not silently applied.                                                                                                                         |
| "Why?"                | `explain` returns the winner, the deciding step and each losing rule with its failed or passed conditions, in plain names.                                                                                                                                                    |
| HR today              | `GET /notices?date=` (today's changes) and `GET /reports/attention` (gaps, arbitrary winners, pins that equal what rules give anyway, failed jobs). Employees see only their own policies via `/api/me/policies`.                                                             |

## 8. Decisions and trade-offs

| Decision                                                      | Why                                                                                      | Cost                                                                              |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Postgres; inputs and outputs in separate tables               | One transaction for input, event and job; range exclusion constraints; reads are lookups | Outputs lag inputs by one job run                                                 |
| Store assignments up to today; resolve future dates on demand | Never store a guess that a later rule edit would invalidate                              | Future reads cost a Resolver run; the nightly run must move rows forward each day |
| One pure Resolver behind `derive`                             | One implementation for preview, recompute and reads; unit-testable                       | All inputs for a person and date are loaded before resolving                      |
| Full reason stored on each row                                | Exact "why" for any past date without re-running old rules                               | Larger rows; a reason-only change is an update                                    |
| Bitemporal inputs, splice instead of update                   | Corrections stay visible in audit; `knownAt` reads                                       | More rows; every write goes through the splice helper                             |
| Own job table instead of a queue service                      | Change and job commit together; no extra infrastructure                                  | Polling workers; throughput bounded by Postgres                                   |
| `priority_required` instead of silent rule-ID ties            | No arbitrary winner reaches payroll                                                      | HR must set a priority when rules overlap                                         |
| Polled change feed with a 30 s lag                            | Replayable from any cursor; no webhooks to retry                                         | Consumers see changes up to 30 s late                                             |

**At 100k employees in one company.** A company-wide rule becomes 200 batch jobs of 500, spread over the workers (`RECOMPUTE_WORKERS`, 4 on Postgres), one short transaction per employee. `rule:` jobs narrow employees in SQL first: include conditions on stored columns become a `WHERE` on `employee_versions`; derived fields are left open (over-selects, never misses). Not built: the same prefilter for rule previews (a preview loads every employed person today), a sampling sweep that checks stored rows against a fresh resolve, and measured numbers at that scale (`apps/api/scripts/spike-recompute.ts` is the harness).

**Not built.** Payroll maths and retro pay; allowance caps; custom fields; draft rule versions; webhooks; employee change requests; a stored notifications table; an upcoming-changes endpoint; versioning of `policy_assignments` (its history is the change feed). The web screens in section 7.
