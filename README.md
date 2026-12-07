# Foresight: policy assignments

Author: Devanshu Bhatt

Demo video: <LINK>

Development recording: <LINK>

Foresight decides which HR policies (pay schedule, vacation, holiday calendar, app access, trainings) apply to each employee on any date.
HR defines rules, overrides and defaults; the system resolves them per employee and per day, stores the answer, and recomputes it when an input changes.
Every answer can be explained ("why does Priya have semi-monthly pay on 2026-12-06?") and every change is logged.

## Run it

Needs Node 24 or later and pnpm 11 (`corepack enable` picks up the pinned 11.18.0).

```sh
pnpm install && npm start
```

This builds the web app and the API, migrates, seeds sample data, runs the first recompute, and serves both on http://localhost:8787.

| Variable          | Default        | Meaning                                                                                                    |
| ----------------- | -------------- | ---------------------------------------------------------------------------------------------------------- |
| `PORT`            | `8787`         | HTTP port                                                                                                  |
| `FORESIGHT_TODAY` | `2026-12-06`   | "Today" for the demo. `YYYY-MM-DD` pins another day; `real` uses the system date in the company timezone   |
| `DATABASE_URL`    | unset          | Unset: embedded PGlite. Set: real Postgres                                                                 |
| `PGLITE_DATA_DIR` | unset (memory) | Unset: PGlite in memory, a fresh seeded database on every start. Set: PGlite keeps its data in that folder |

Restarting the server resets the data, unless `PGLITE_DATA_DIR` or `DATABASE_URL` is set.

API docs: Swagger UI at http://localhost:8787/api/docs, OpenAPI JSON at http://localhost:8787/api/openapi.json.

Real Postgres with Docker:

```sh
docker compose up -d                       # postgres:17 on host port 5433
pnpm build
DATABASE_URL=postgres://foresight:foresight@localhost:5433/foresight pnpm --filter @foresight/api start
docker compose down                        # add -v to drop the data
```

## Sample data

Two companies: Acme Inc (`America/Los_Angeles`, 19 people) and Globex (`Europe/London`, 2 people). Every seed user has the password `foresight-demo`.

| Email             | Role                    | What it shows                                                |
| ----------------- | ----------------------- | ------------------------------------------------------------ |
| `hr@acme.test`    | Acme HR admin           | The full HR experience: setup, people, rules, jobs, reports  |
| `owner@acme.test` | Acme owner (Grace Chen) | Same rights as HR; a second admin for concurrent-edit checks |
| `priya@acme.test` | Acme employee (Priya)   | The employee's own view; HR routes answer 403                |
| `sam@acme.test`   | Acme employee (Sam)     | Same, for Sam                                                |
| `hr@globex.test`  | Globex HR admin         | Company isolation: Acme records answer 404                   |
| `multi@acme.test` | HR admin of both        | Switching the active company                                 |

People that matter for the story (Acme):

| Person       | Facts                                                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Priya Sharma | US/CA salaried. California semi-monthly beats US bi-weekly on specificity. Sales until 2024-06-01, then Engineering             |
| Sam Lee      | US/TX, hired 2024-12-07: 24 months of tenure on 2026-12-07 moves him from 15 to 20 vacation days. Figma blocked from 2026-01-01 |
| Omar Haddad  | Contractor, pinned to Monthly pay from 2025-01-01 ("contract says monthly")                                                     |
| Dana Kim     | US/CA hourly; Ana Garcia's only report, so Ana gets manager training through `manages_anyone`                                   |
| Nina Petrova | Starts 2027-01-05: no policies before then                                                                                      |
| Lukas Weber  | Berlin: no pay rule (default Monthly) and no holiday calendar (a gap)                                                           |
| Maya Patel   | London: UK holidays, default Monthly                                                                                            |
| Tom Rivera   | Left on 2026-10-01                                                                                                              |

## Five-minute walkthrough (web app)

1. Sign in as `hr@acme.test`. **Today** shows the attention tiles (gaps, people on defaults, arbitrary winners, stale pins, failed jobs) and today's changes.
2. **People** -> Priya. Her policies for today, with where each came from. "Why?" on pay schedule shows every matching rule and the step where each one lost: California semi-monthly wins on specificity over US bi-weekly.
3. **Rules** -> edit a rule. The preview says "affects N" and lists old -> new per person. Confirm, then watch the job reach done; the employee page shows the new policy.
4. **New hire**: fill in the form (for example US, CA, salaried, Engineering). The policy list updates as you type, before anything is saved.
5. **Setup**: categories, policies and category defaults.
6. Sign out and sign in as `priya@acme.test`. **My policies** shows only her own record.

## Demo script

`scripts/demo.ts` walks the whole story over HTTP against a running server. It doubles as the smoke test.

```sh
npm start                    # in one terminal
pnpm demo                    # in another; BASE_URL defaults to http://localhost:8787
pnpm demo -- --write         # also rewrites docs/demo-transcript.md
```

`docs/demo-transcript.md` is a committed real run. Restart the server before a second run: the demo moves the date forward and changes data.

The ten beats:

1. Health check and sign-in as HR.
2. Explain Priya's pay schedule: semi-monthly, decided on specificity.
3. New-hire preview, then create the hire with the preview's fingerprint.
4. Rule preview ("affects N"), save, follow the job to done, read the audit events.
5. Conflicts: `stale_preview`, `version_conflict`, `priority_required`, `override_conflict`.
6. A correction after the fact; `knownAt` shows what was believed before it.
7. Nightly to 2026-12-07: Sam moves from 15 to 20 days, the day's notices list it, a rerun writes nothing.
8. The change feed: cursor paging and the 30 second lag.
9. The attention report, and access: an employee gets 403, another company gets 404.
10. Tracing one request by its id.

## Postman

1. Import `docs/postman/foresight.postman_collection.json` and `docs/postman/foresight.postman_environment.json`.
2. Pick the "Foresight local" environment.
3. Run the sign-in folder, then the folder "Demo story", in order.

The whole collection runs top to bottom on a fresh server:

```sh
pnpm dlx newman run docs/postman/foresight.postman_collection.json -e docs/postman/foresight.postman_environment.json
```

`pnpm build:postman` regenerates the collection from `scripts/build-postman.ts`.

## Tracing a request

Every response has an `X-Request-Id` header. An incoming `X-Request-Id` that matches `^[A-Za-z0-9._-]{1,128}$` is echoed; otherwise the server makes a UUIDv7. Every Problem Details error body repeats it as `requestId`. Every log line is one JSON object with a `requestId` field, including one access line per request (`"msg":"request"` with method, path, status and ms).

```sh
curl -si -H 'X-Request-Id: demo-42' localhost:8787/api/health | grep -i x-request-id
npm start 2>&1 | grep '"requestId":"demo-42"'
```

## Tests and the gate

```sh
pnpm test                                                                  # vitest
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build  # the gate
```

Unit tests cover the pure code (Resolver, tenure, `changedFrom`, segment merge, recompute planning). API tests call the Hono app with `app.request()` against a fresh in-memory PGlite database per test file. Set `TEST_DATABASE_URL` to run them against real Postgres (each file creates and drops its own database).

- QA cases and the test that proves each: `docs/qa-checklist.md`.
- Bugs found by an agent trying to break the running API: `docs/exploratory-findings.md`.

## How it works

Three stages: **define -> recompute -> read**. **The design (HLD, LLD and architecture diagram, five pages) is [docs/DESIGN.md](docs/DESIGN.md).** Everything else in `docs/` is supporting material, not part of the five pages: more diagrams in [docs/architecture.md](docs/architecture.md), the long-form LLD in [docs/LLD.md](docs/LLD.md). Schema: [docs/schema.dbml](docs/schema.dbml) (paste into dbdiagram.io). Setup details and decisions: [docs/project-setup.md](docs/project-setup.md).

**Define.** HR writes inputs:

- employees, as dated versions (a full snapshot of attributes per date range);
- groups and dated memberships;
- rules, as dated versions: policies to give, an optional priority, and include / exclude condition groups (a rule matches when any include group matches and no exclude group does);
- overrides on one employee: a pin forces a policy on, a block forces one off (`many` categories only);
- category defaults, used when no rule matches in a `one` category.

Every write is one transaction: the input rows, one `events` row (the audit), and the recompute job(s). Inputs are never updated in place. A change marks the old rows superseded and inserts new ones, so `knownAt` can answer "what did we believe at that moment". Two saves of the same scope merge into one queued job.

**Previews.** New hires, employee version changes, offboarding and rule saves each have a preview. The preview returns a `fingerprint`: a hash of the request and of every input row it read. The save sends it back; if any of those rows changed since, the save gets 409 `stale_preview` and writes nothing.

**Resolve.** The Resolver (`apps/api/src/resolver`) is a pure function: one employee, one date -> one decision per category, with every candidate and why it won or lost. In a `one` category:

1. A pin wins over every rule.
2. Otherwise the matching rules are ranked by specificity (conditions in the largest matching include group; more wins), then priority (lower number wins; no priority ranks last), then the earlier effective date, then the older rule id.
3. A win decided only by rule id is flagged `winnerIsArbitrary` and shows on the attention report. Saving a rule that would tie another one down to the rule id is refused with 422 `priority_required`, so new arbitrary wins cannot be created.
4. No matching rule: the category default; no default: a gap.

Exclude groups only stop their own rule. In a `many` category the result is every policy the matching rules give, minus blocked ones, plus pinned ones.

`apps/api/src/derive` is the only loader that builds Resolver input for (employee, date). Previews, recompute and reads all use it, so the stored and the on-demand answers cannot drift apart (a test compares them for every seeded employee on several dates).

**Recompute.** In-process workers claim jobs (`FOR UPDATE SKIP LOCKED`). For each affected employee, under an advisory lock, the worker resolves every day-segment from the job's start date to today, diffs that against the stored `policy_assignments`, and writes only the difference plus one `assignment_changes` row per changed (category, date). `src/recompute` is the only writer of those two tables. Running the same job twice writes nothing. Stored rows never start after today.

**Read.** For a date up to today, reads answer from the stored rows. For a future date they resolve on demand. `assignment_changes` is also the change feed for downstream systems.

**Nightly.** Some changes come from the calendar alone: tenure anniversaries, versions that start or end, future rule versions. The nightly run finds everyone with such a boundary since the last run and queues jobs for them. With the pinned demo clock, `POST /api/admin/nightly {date}` runs it and moves "today" forward.

## Decisions and limits

- Everything the API serves is under `/api`; any other path serves the web app.
- "Today" is pinned to 2026-12-06 so the demo and the tests are repeatable. Everything reads the date through an injected clock.
- PGlite in memory by default: one command, no database to install, a fresh demo on every start. Real Postgres is one variable away.
- One process runs the API, the recompute workers (1 on PGlite, 4 on Postgres) and the nightly scheduler (every 15 minutes, only with the real clock).
- The change feed holds rows back for 30 seconds so a transaction that committed late is never skipped. Delivery is at least once; consumers de-duplicate on `seq`.
- A rule preview loads every employee's timeline. Fine at this scale; at scale it would first narrow the employees in SQL the way the recompute `rule:` job already does (`src/recompute/affected.ts`).
- `company_id` comes only from the session and every query takes it, so another company's record answers 404, not 403.
- oxlint is pinned to 1.94.0: later versions need AVX2, which the development machine lacks.
- `pay_type` (salaried / hourly) is an employee attribute and a rule field.
- Out of scope: payroll maths and retro adjustments; allowance caps; custom fields; draft rule versions; webhooks; a keep / priority / migrate flow for overlapping rules (a tie is refused with `priority_required` instead); employee change requests; a stored notifications table (notices are the day's change rows); parent / child jobs; an upcoming-changes endpoint; versioning of `policy_assignments` (their history is the change feed); CI.
