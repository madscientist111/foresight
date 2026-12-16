# Foresight: system design

This is the whole design: HLD, architecture diagram, LLD (database schema and API endpoints) and trade-offs. `docs/working-notes/` holds build notes and is not part of it.

## 1. HLD

HR defines policies and the rules that give them to employees. The system stores which policy each employee holds in each category on each date, with the reason. When an input changes, only the affected employees are recomputed, and each change goes to a feed that downstream systems (payroll, IT) poll.

| Task          | How                                                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Define**    | HR writes inputs: categories, policies, rules, groups, overrides (pin / block), category defaults, employee versions. Employee and rule writes are previewed first.                              |
| **Resolve**   | A pure function, the **Resolver**, turns one employee on one date into one decision per category. Dates up to today are read from stored rows; future dates are resolved on demand.              |
| **Reconcile** | Each write queues a recompute job in the same transaction. A worker re-runs the Resolver for the affected employees and writes only what changed. A nightly run catches calendar-driven changes. |

Stack: Node, TypeScript, Hono, Drizzle, Postgres (embedded PGlite by default), better-auth, React. One process serves the web app and the API and runs the workers.

### Architecture diagram

```mermaid
flowchart LR
  Web[Web app / API client] --> Pipe["/api request pipeline<br/>zod -> session -> role -> load -> eligibility"]
  Pipe --> Define["define/ services<br/>rules, employees, overrides, defaults"]
  Pipe --> Read["read/ services<br/>policies, explain, history"]
  Define -- "one transaction" --> Inputs[("input tables<br/>+ events + recompute_jobs")]
  Nightly["nightly/<br/>finds date boundaries"] -- "queues jobs" --> Inputs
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

Three boundaries keep this honest (paths under `apps/api/src/`):

- `resolver/` is pure: no Hono, no Drizzle.
- `derive/` is the only code that builds a Resolver input for (employee, date). Previews, recompute and future-date reads all use it, so they cannot disagree.
- `recompute/` is the only writer of `policy_assignments` and `assignment_changes`. A test fails if any other file imports those writers.

### How a change flows

1. **Preview.** HR edits an input. The preview endpoint runs `derive` + Resolver with the draft in place and returns the downstream changes (who moves from which policy to which) plus a `fingerprint` of the rows it read.
2. **Save.** The write re-checks the fingerprint (409 `stale_preview` if anything moved), then commits one transaction: the new input rows, one `events` row (the audit) and the recompute job. A change cannot exist without its job. Two admins saving the same rule: the second gets 409 `version_conflict`.
3. **Recompute.** A worker claims the job, finds the affected employees, resolves each one from the job's start date to today, diffs against the stored rows, and writes the difference plus one `assignment_changes` row per (category, date) that changed.
4. **Read.** `GET /api/employees/{id}/policies?date=` reads stored rows up to today and resolves on demand after today. Downstream systems poll the change feed with a cursor.

### Resolution order

Each **category** (pay schedule, vacation, app access) has a fixed cardinality: `one` (exactly one policy per employee per day) or `many`. A **rule** gives one or more policies to the employees who match it. A rule matches when any of its include condition groups matches (all conditions in the group pass) and none of its exclude groups does. Conditions read employee attributes and three derived values: tenure in months, "manages anyone" and group membership.

In a `one` category the winner is picked in this order, and the deciding step is stored:

| Step | Rule                                                                 |
| ---- | -------------------------------------------------------------------- |
| 0    | An HR **pin** on the employee wins over every rule                   |
| 1    | **Specificity**: the rule with the most matching conditions wins     |
| 2    | **Priority**: the lower number wins; no priority sorts last          |
| 3    | **Earliest start date** of the rule version                          |
| 4    | **Oldest rule** (rule IDs are UUIDv7, so they sort by creation time) |

Step 4 keeps the Resolver deterministic, but such a winner is arbitrary. A rule save that would tie another rule down to step 4 is refused with 422 `priority_required`, naming the other rule, so HR decides instead of the system.

- **`many` categories:** every policy given by a matching rule, minus blocked ones, plus pinned ones.
- **No matching rule:** the category's default policy; with no default, a **gap**, which is listed on the attention report.
- **Explainable:** each stored assignment keeps the full decision as `reason` (winner, deciding step, and every candidate rule with its conditions checked against the employee's actual values and the step where it lost). "Why does X have Y on date Z" is a row lookup; old rules are never re-run.

### Staying correct over time

| Mechanism                     | What it guarantees                                                                                                                                                                                             |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dated, append-only inputs** | Rows carry `[valid_from, valid_to)` plus `recorded_at` / `superseded_at`. A change supersedes rows and inserts new ones; nothing is updated in place. `?knownAt=` shows what was believed before a correction. |
| **One writer, one lock**      | Only `recompute/` writes outputs, one employee per transaction under an advisory lock, so two jobs for one person run in turn.                                                                                 |
| **Idempotent diff**           | The worker resolves every date segment from the job's start to today and writes only the difference. Running a job twice writes nothing. No stored row starts after today.                                     |
| **Database constraints**      | Eight range exclusion constraints, e.g. one assignment per (employee, `one` category) per day. A race ends in a typed 409, not in bad data.                                                                    |
| **Job queue in Postgres**     | Claims use `FOR UPDATE SKIP LOCKED`. One queued job per scope (employee, rule, category); a second save merges into it. Large jobs split into batches of 500; failures retry with backoff.                     |
| **Nightly run**               | Queues everyone with a date boundary since the last run: tenure anniversaries, versions, memberships, overrides and rules that start or end. A missed night is caught up.                                      |
| **Audit and feed**            | `events` is append-only (actor, entity, before, after). Each assignment names its job; each change row names its cause event. The feed is ordered by `seq`, delivered at least once.                           |

## 2. LLD

### Database schema

Every table has a UUIDv7 `id`, `company_id` (first column of every index; every query takes it), `created_at` and `updated_at`. Every column, index and constraint is in [`schema.dbml`](schema.dbml) (paste into dbdiagram.io).

| Group     | Table                                                               | Key columns                                                                    | Constraint that matters                                               |
| --------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Reference | `departments`, `work_locations`, `groups`, `categories`, `policies` | name; category key and cardinality `one` / `many`; policy config jsonb         | cardinality never changes; a policy in use cannot be archived         |
| Input     | `category_defaults`                                                 | category_id, policy_id, valid range                                            | one default per category per day                                      |
| Input     | `employees`, `employee_versions`                                    | name, email; full attribute snapshot, manager_id, hire_date, valid range       | one version per employee per day; no version on a date = not employed |
| Input     | `group_memberships`                                                 | group_id, employee_id, valid range                                             | no overlap per (group, employee)                                      |
| Input     | `rules`, `rule_versions`                                            | name; version, priority, valid range                                           | no overlap per rule                                                   |
| Input     | `rule_version_policies`, `rule_condition_groups`, `rule_conditions` | policies given; include / exclude groups; field, operator, values              | index on (company_id, field) finds the rules that read a field        |
| Input     | `overrides`                                                         | employee, policy, kind `pin` / `block`, reason, valid range                    | one pin per `one` category per day; no block in a `one` category      |
| Output    | `policy_assignments`                                                | employee, policy, category, valid range, source, reason jsonb, job_id          | one assignment per (employee, `one` category) per day                 |
| Output    | `assignment_changes`                                                | seq, employee, category, effective_date, before, after, job_id, cause_event_id | the change feed, ordered by `seq`                                     |
| System    | `recompute_jobs`, `events`, `nightly_runs`                          | scope_key, status, attempts, run_after; actor, entity, before, after; run_date | one queued job per scope key; events are append-only                  |

### API endpoints

All routes are under `/api` and need a session. `company_id` comes only from the session. HR routes need `owner` or `hr_admin`; an `employee` can call only `/api/me/*`. Write endpoints after a preview also take its `fingerprint`. Every field is in Swagger at `/api/docs`.

| Group  | Method and path                                                                    | Request                                                            | Response                                                    |
| ------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------- |
| Define | `GET, POST /categories`, `/policies`, `/departments`, `/work-locations`, `/groups` | name, key, cardinality, ...                                        | row; lists `{ items, nextCursor }`                          |
| Define | `POST /categories/{id}/defaults`                                                   | `policyId, validFrom, validTo?`                                    | default, `jobId`                                            |
| Define | `POST /employees/preview`, `POST /employees`                                       | `fullName, email, attributes, validFrom` (+ `fingerprint` to save) | decisions per category, `fingerprint`; employee, `jobId`    |
| Define | `POST /employees/{id}/versions/preview`, `.../versions`                            | `attributes, validFrom, validTo?, mode: change\|correction`        | `changes` (category, date, old and new policy IDs); `jobId` |
| Define | `POST /employees/{id}/offboard/preview`, `.../offboard`                            | `lastDay`                                                          | `changes`; `jobId`                                          |
| Define | `POST /groups/{id}/members`, `PATCH /group-memberships/{id}`                       | `employeeId, validFrom, validTo?`                                  | membership, `jobId`                                         |
| Define | `POST /rules/preview`                                                              | `ruleId?, draft`                                                   | `matchCount, changes, overlaps, fingerprint`                |
| Define | `POST /rules`, `/rules/{id}/versions`, `/rules/{id}/end`                           | `draft` or `validTo`, `fingerprint`, `expectedVersion`             | `ruleId, versionId, jobId`                                  |
| Define | `POST /overrides`, `PATCH /overrides/{id}`                                         | `employeeId, policyId, kind, validFrom, validTo?, reason`          | override, `jobId`                                           |
| Read   | `GET /employees/{id}/policies?date=`, `GET /me/policies`                           | date (default today)                                               | `PoliciesOnDate` (below)                                    |
| Read   | `POST /resolve`                                                                    | `date, employeeIds?, categoryIds?, cursor?, limit?`                | page of `PoliciesOnDate`                                    |
| Read   | `GET /employees/{id}/policies/{categoryId}/explain?date=`                          |                                                                    | the decision, with rule and policy names                    |
| Read   | `GET /employees/{id}/assignment-history`                                           | `categoryId?`                                                      | stored ranges and change rows                               |
| Read   | `GET /policies/{id}/assignments?date=`                                             |                                                                    | who holds a policy on a date                                |
| Read   | `GET /assignment-changes?cursor=&limit=`                                           |                                                                    | change feed page                                            |
| Read   | `GET /notices?date=`, `/reports/attention`, `/events`                              |                                                                    | the day's changes; items to fix; audit                      |
| Admin  | `GET /jobs`, `GET /jobs/{id}`, `POST /admin/nightly`                               | `status?`; `date`                                                  | job status; `runDates, jobIds, today`                       |

Lists take `query`, named filters, `sortBy` / `sortOrder`, `cursor` / `limit` (max 500). Unknown fields are refused. Errors are RFC 9457 Problem Details with a `code` (409 `overlap`, `version_conflict`, `stale_preview`; 422 `validation_error`, `priority_required`, ...) and the `requestId` that is also on every response header and log line.

`GET /api/employees/{priya}/policies?date=2026-12-06`, trimmed to one category:

<!-- prettier-ignore -->
```json
{
  "date": "2026-12-06",
  "employed": true,
  "computed": "stored",
  "categories": [{
    "key": "pay_schedule", "cardinality": "one", "outcome": "picked",
    "policies": [{ "name": "Semi-monthly", "source": "rule", "validFrom": "2023-03-01", "validTo": null }],
    "reason": { "decidedAt": "specificity", "winnerIsArbitrary": false, "candidates": [
      { "ruleName": "California semi-monthly", "specificity": 3, "priority": null },
      { "ruleName": "US bi-weekly", "specificity": 1, "priority": 10, "lostAt": "specificity" }
    ]}
  }]
}
```

## 3. User experience

The web app has six screens for HR and one for employees. HR never sees engine words or IDs: a pin is "Set by HR", a gap is "No policy", a tie is "Needs a priority".

| Brief question        | Screen                                                                                                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First setup           | **Setup**: departments, locations, groups, categories, policies and a company default per category. **Rules**: conditions as chips, with a live preview of who moves and which rules it beats or ties with. |
| Onboarding            | **New hire**: as HR fills the form, a "This person will get" list shows each policy and the rule behind it, before the person exists.                                                                       |
| Changing an attribute | **Employee page**: "Change details" and "Offboard" show every downstream policy change (old -> new, with the date) before saving.                                                                           |
| "Why?"                | **"Why?" drawer** on any policy: the pick order as a ladder, the step that decided, the winner and each losing rule. An "as of" date picker answers it for any date.                                        |
| What needs attention  | **Today**: counts of people with no policy, rules that need a priority, HR pins, company defaults and failed updates, plus today's changes. Employees get **My policies**.                                  |

## 4. Trade-offs

| Decision                                                      | Why                                                                            | Cost                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Postgres; inputs and outputs in separate tables               | One transaction for input, audit and job; range constraints; reads are lookups | Outputs lag inputs by one job run                             |
| Store assignments up to today; resolve future dates on demand | Never store a guess that a later rule edit would invalidate                    | Future reads cost a Resolver run; the nightly run is required |
| One pure Resolver behind `derive`                             | One implementation for preview, recompute and reads; easy to unit-test         | All inputs for a person and date are loaded before resolving  |
| Own job table instead of a queue service                      | Change and job commit together; no extra infrastructure                        | Polling workers; throughput bounded by Postgres               |
| `priority_required` instead of silent ties                    | No arbitrary winner reaches payroll                                            | HR must set a priority when rules overlap                     |
| Polled change feed with a 30 s lag                            | Replayable from any cursor; no webhooks to retry                               | Consumers see changes up to 30 s late                         |

**At 100k employees in one company.** A company-wide rule becomes 200 batch jobs of 500, spread over the workers, one short transaction per employee. Rule jobs narrow the employees in SQL first. Not built: the same prefilter for rule previews, a sweep that checks stored rows against a fresh resolve, and measured numbers at that scale.

**Not built.** Payroll maths and retro pay, custom fields, draft rule versions, webhooks, and a guided flow for overlapping rules (a tie is refused instead).
