# High-level design: policy assignments

Dec 6, 2026 · Devanshu Bhatt

HR admins define policies and rules against employee data; a Recompute service turns those inputs into stored, dated policy assignments that payroll and other systems read, with a reason for each one.

## Users

| User               | What they do                                                                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HR admin           | Sets up policies, rules, groups and overrides; edits employee data; previews who a change affects; answers "why does X have Y on date Z" from the audit log. Sees every employee.                                   |
| Employee           | Sees their own policies, the reason for each, and upcoming changes. Sees only themselves.                                                                                                                           |
| Downstream systems | Payroll, time-off, IT access and training tools read assignments ("who is paid on the 15th") through the API and poll a change feed for what changed since their last cursor. They never evaluate rules themselves. |

## Definition of done

**Task 1, Define, is done when** an HR admin can, through the API:

- create policies with a category and a cardinality (one per employee, or many);
- create, version and end-date rules whose conditions cover employment type, location, tenure, department, org chart (manages anyone, manager) and group membership, with exclusions and an optional priority;
- pin or unpin a policy for one employee (override);
- create employees and groups, and change their attributes or membership effective from a date;
- see every one of these writes in the event log, and get an invalid rule refused.

**Task 2, Resolve, is done when** for any set of employees and any date, the API returns:

- one policy per one-per-employee category, picked in the decided order;
- every matching policy for many-per-employee categories;
- a reason for each result;
- the same output on every run;
- and the 17 acceptance cases (see `qa-checklist.md`) pass as automated tests.

Task 3, Recompute, is built: jobs, workers, the nightly run and the change feed.

**Out of scope:** a full product UI (a small React web app with six screens is built after the backend; sign-in and an employee's own read are built, see the LLD); employee change requests; delivering notifications (the nightly job produces the list only); payroll and accrual maths; approval workflows for rule changes; the keep/priority/migrate overlap flow (a tie decided by rule ID must be given a priority instead); combined policies; pay arrears and retro adjustments after a backdated edit (payroll decides them from the change feed); allowance caps; custom employee fields; draft rule versions; webhooks; what employees see of HR pins; the first-run setup and new-hire onboarding screens (designed after the backend); SSO; multiple languages.

## Components and data flow

The diagram is in [`../system-design.md`](../system-design.md#architecture-diagram).

The API writes only inputs and jobs; Recompute alone turns them into assignments, so every assignment has one writer and one reason.

1. **Change.** HR edits an input. The API validates it and previews the effect with the Resolver ("changes N people"). It then saves the input, a recompute job and an event in one transaction, so a change can never exist without its job.
2. **Recompute.** The worker claims the job and finds affected employees through the rules that read the changed fields. It runs the Resolver on current inputs, closes assignment ranges that changed, opens new ones, and logs events. Rerunning a job changes nothing.
3. **Nightly.** At midnight in each company's timezone, the job finds tenure thresholds crossed and rules, attributes or memberships taking effect today. It queues recompute jobs and lists "changes today" notices for the employee or HR.
4. **Read.** Today and past dates read `policy_assignments`. Future dates and previews run the Resolver on demand. "Why" comes from the reason stored on the assignment plus the event log.

## Data shapes

Inputs and outputs are stored apart: people edit inputs, only the Recompute service writes outputs. Every table carries `company_id`. Rows with a date range use `valid_from` and `valid_to` (open-ended when empty). Versioned inputs also record when each row was entered and when it was replaced, so a correction stays distinguishable from a real change.

| Group  | Table                         | Shape                                                                                                                                                   |
| ------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Input  | `companies`                   | name, timezone, settings                                                                                                                                |
| Input  | `employees`                   | stable identity and status                                                                                                                              |
| Input  | `employee_versions`           | employment type, country, state, department, position type, position level, work mode (remote or office), manager, joining date; one row per date range |
| Input  | `groups`, `group_memberships` | named cohort; membership per employee per date range                                                                                                    |
| Input  | `policies`                    | name, category, cardinality (one or many)                                                                                                               |
| Input  | `rules`, `rule_conditions`    | rule version: policy, priority, date range; OR-ed groups of AND-ed conditions, each (field, operator, values); some marked as exclusions                |
| Input  | `overrides`                   | employee, policy, date range, reason, who set it; applied on top of computed results                                                                    |
| Output | `policy_assignments`          | employee, policy, category, date range, source (rule or override), reason, the job that wrote it                                                        |
| System | `recompute_jobs`              | scope (employees, rule or group), cause, status, attempts                                                                                               |
| System | `events`                      | append-only: who, when, what changed, before and after                                                                                                  |

Managers need no table of their own: the manager is a field on `employee_versions`, and "manages anyone" is derived from it. To find the rules a changed field affects, `rule_conditions` is indexed by field.

## Non-functional requirements

Reads far outnumber writes, and one rule edit can fan out to many employees, so reads come from stored assignments and writes are absorbed by the job queue. Targets below are agreed.

| Area                                                 | Target                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Scale                                                | 10M employees in total; largest single company 100k                                                           |
| Read: one employee, past or today                    | p95 under 50 ms, from `policy_assignments`                                                                    |
| Read: a whole company on a date ("paid on the 15th") | under 2 s for 100k employees                                                                                  |
| Resolve on demand (future date, preview)             | under 200 ms per employee                                                                                     |
| Freshness after a change                             | visible within 1 minute when up to 10k employees are affected; within 15 minutes for a 100k company-wide rule |
| Nightly job                                          | finishes within 1 hour of midnight in the company's timezone; catches up after a missed run                   |
| Correctness                                          | same inputs and date give the same output; running a job twice changes nothing                                |
| Audit                                                | events are append-only and kept forever                                                                       |
| Isolation                                            | every query is scoped by `company_id`                                                                         |

## Decisions

Decisions marked **Hard to change** shape stored data or every query; changing them later means a data migration.

| Decision                                                                                                                                                                                    | Why                                                                                                                                          | Hard to change |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| Postgres                                                                                                                                                                                    | Relational data, transactions across input and job rows, date-range indexes                                                                  | **Yes**        |
| Inputs and outputs in separate tables; outputs written only by Recompute                                                                                                                    | Reads are cheap and stable; inputs stay the single source of truth                                                                           | **Yes**        |
| Assignments stored as date ranges                                                                                                                                                           | Any past date is a lookup; history for audit comes free                                                                                      | **Yes**        |
| Versioned inputs (employee attributes, group membership, rules) record two dates: when a fact is true and when it was recorded                                                              | Resolve any date, schedule future changes, and tell a correction from a real change in audit ("what we believed then" vs "what we know now") | **Yes**        |
| `company_id` on every table, plus `companies`                                                                                                                                               | Many companies per deployment; adding it later touches every table                                                                           | **Yes**        |
| Rules are versioned and end-dated, never deleted; narrowing a rule in a migrate decision is a new version too                                                                               | Past results stay explainable                                                                                                                | **Yes**        |
| A rule holds OR-ed groups of AND-ed conditions, each (field, operator, values), stored as rows                                                                                              | Common targeting model (rules made of clauses, as in feature-flag tools); covers AND and OR without nesting; Recompute finds rules by field  | **Yes**        |
| Groups are an input rules can match                                                                                                                                                         | Covers hand-picked cohorts; a membership change follows the same path as an attribute change                                                 | Medium         |
| Pick order: override (pin or block), most conditions in the matching group, priority, earliest effective date, rule ID (time-ordered, so oldest rule). An exception only stops its own rule | Deterministic and explainable                                                                                                                | Medium         |
| Change and its recompute job saved in one transaction; a worker runs jobs                                                                                                                   | No lost recomputes, retries, user never waits                                                                                                | No             |
| Affected employees found by indexing which rules read which fields                                                                                                                          | Avoids recomputing everyone on every change                                                                                                  | No             |
| Nightly job per company timezone for date-driven changes, plus "changes today" notices                                                                                                      | Light at scale (about 1/365 of employees hit an anniversary a day)                                                                           | No             |
| Future dates resolved on demand, not stored                                                                                                                                                 | Avoids storing guesses that rules may change                                                                                                 | No             |
| Resolver is a pure function shared by API, preview and Recompute                                                                                                                            | One implementation of the rules; easy to test                                                                                                | No             |
| Node, TypeScript, Hono                                                                                                                                                                      | Brief's preferred stack                                                                                                                      | No             |
| Backdated changes rewrite the assignment date ranges and log an event. Pay arrears and retro adjustments are payroll's job, read from the change feed                                       | The brief asks for correct assignments over time, not payroll maths                                                                          | No             |
| Each assignment stores its full reason: winner, losers, deciding step                                                                                                                       | Exact "why" for any past date without re-running old rules; fast reads                                                                       | Medium         |
| Rules match a fixed list of employee fields; no custom fields                                                                                                                               | Covers every rule type the brief names; keeps the field index simple                                                                         | No             |
| Saving a change re-checks its preview and is refused if the affected people changed since                                                                                                   | HR never confirms an impact they did not see                                                                                                 | No             |
| Downstream systems poll a change feed built from events; no webhooks                                                                                                                        | Simple, and a consumer can replay from its last cursor                                                                                       | No             |

## Risks and spikes

Two spikes are worth a short timebox before building; the rest are handled in the design.

| Risk                                                                                                                | Effect                                         | Handling                                                                                                                                                                                                                                                                                    | Spike                                                                 |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| A broad rule edit ("all US") fans out to 100k+ employees                                                            | Slow jobs, stale reads, long transactions      | Split jobs into batches of employees; recompute per batch                                                                                                                                                                                                                                   | **Yes:** time a 100k-employee recompute on seeded data                |
| Matching rules to employees in SQL is slow for previews and "who is affected" counts                                | Slow saves; previews time out                  | Turn conditions into indexed SQL filters on `employee_versions`                                                                                                                                                                                                                             | **Yes:** generate SQL from conditions and measure at 100k and 1M rows |
| The field index misses a dependency (e.g. tenure, or "manages anyone" changing when someone else's manager changes) | Assignments silently go stale                  | Derived fields list what they depend on; a periodic sweep recomputes a sample and reports differences                                                                                                                                                                                       | No                                                                    |
| Two jobs recompute the same employee at once                                                                        | Overlapping or lost date ranges                | The queue gives each job to one worker; inside a job, the worker locks each employee while recomputing them, so a second job covering the same person waits. A constraint refuses overlapping ranges in one-per-employee categories. Jobs recompute from current inputs, so reruns are safe | No                                                                    |
| Correcting a past attribute vs a change taking effect today look the same                                           | Wrong history, confusing audit                 | Every change records both when it takes effect and when it was entered                                                                                                                                                                                                                      | No                                                                    |
| Overrides outlive their reason                                                                                      | HR forgets pins that now match the rule anyway | Report overrides that equal the computed result                                                                                                                                                                                                                                             | No                                                                    |
| Nightly job runs late or twice                                                                                      | Missed or duplicate notices                    | Track last successful run per company; notices keyed per employee, policy and date                                                                                                                                                                                                          | No                                                                    |

## Open questions

- [x] Employee-editable fields: employees edit contact details directly; address, legal name, bank details and dependents need HR approval; every field a rule reads is HR-only. Detailed in the LLD.
- [x] "Changes today" notices go to both the employee and HR.
- [x] Retro window and processed periods: dropped. We keep assignment history correct; payroll works out arrears from the change feed.
- [x] Rule fields are a fixed list; no draft rule versions; allowance caps dropped for now.
- [x] Not designed, because the brief doesn't ask: what employees see of HR pins, and showing corrections inline in history (the API still answers "as recorded then" through knownAt).
- [ ] Screens for first-run company setup and onboarding a new hire ("which policies will this person get"), which the brief's UX criteria ask for. After the backend.
