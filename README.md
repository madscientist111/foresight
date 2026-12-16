# Foresight: policy assignments

Author: Devanshu Bhatt

- Demo video: https://www.loom.com/share/2b63052816b940eab129fe7d0561be42
- Development recording: <LINK>

Foresight decides which HR policies (pay schedule, vacation, holiday calendar, app access, trainings) apply to each employee on any date.
HR defines rules; the system resolves them per employee and per day, and recomputes when an employee, a rule or a group changes.
Every answer can be explained ("why is Priya paid semi-monthly on 2026-12-06?") and every change is logged.

## Run it

Needs Node 24 or later and pnpm 11 (`corepack enable` picks up the pinned version).

```sh
pnpm install && npm start
```

Open http://localhost:8787 and sign in as `hr@acme.test` with the password `foresight-demo`.

The command builds the web app and the API, creates the database, loads the sample data and serves both. The database is embedded and in memory, so there is nothing else to install and every start is a fresh demo. "Today" is pinned to 2026-12-06 so the demo is repeatable.

## Where each deliverable is

| The brief asks for    | Where                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| Working prototype     | This repo: API in `apps/api` (TypeScript, Node, Hono), web app in `apps/web`, sample data seeded on start |
| HLD                   | [docs/system-design.md, section 1](docs/system-design.md#1-hld)                                           |
| Architecture diagram  | [docs/system-design.md, "Architecture diagram"](docs/system-design.md#architecture-diagram)               |
| LLD                   | [docs/system-design.md, section 2](docs/system-design.md#2-lld): database schema and API endpoints        |
| Demo video            | Link at the top                                                                                           |
| Development recording | Link at the top                                                                                           |

The design is one file, five pages. `docs/working-notes/` holds build notes (QA checklist, long-form LLD, setup log) and is not part of it.

## Try it in two minutes

1. **Resolve.** **People** -> Priya Sharma. Her policies for today, each with where it came from. Change the "as of" date to see any other day.
2. **Why.** Click "Why?" on her pay schedule. Two rules match; California semi-monthly wins over US bi-weekly because it is more specific. Each losing rule shows the step where it lost.
3. **Define.** **Rules** -> **New rule**. As you add conditions, the preview lists who would move from which policy to which, before anything is saved.
4. **Reconcile.** Save the rule and watch the update finish; the affected people now show the new policy. Or open an employee, choose "Change details", move them to another state and see the downstream policy changes before you confirm.
5. **Onboard.** **New hire**: the list of policies the person will get updates as you fill in the form.

The same resolve over the API:

```sh
B=http://localhost:8787
curl -s -c jar -H 'Content-Type: application/json' \
  -d '{"email":"hr@acme.test","password":"foresight-demo"}' $B/api/auth/sign-in/email > /dev/null
ID=$(curl -s -b jar "$B/api/employees?query=Priya" | node -pe 'JSON.parse(require("fs").readFileSync(0)).items[0].id')
curl -s -b jar "$B/api/employees/$ID/policies?date=2026-12-06"
```

Every endpoint is in Swagger at http://localhost:8787/api/docs.

## How it meets the evaluation criteria

| Criterion              | Short answer                                                                                                                                                                                       | Look at                                                                    |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Correct resolution     | One pure function picks the winner in a fixed order: HR pin, specificity, priority, earliest start, oldest rule. A tie that would need a guess is refused when the rule is saved.                  | `apps/api/src/resolver/resolve.ts`                                         |
| Correct reconciliation | Every write commits its recompute job in the same transaction. The worker diffs against stored rows, so a rerun writes nothing. A nightly run catches tenure anniversaries and other date changes. | `apps/api/src/recompute/plan.ts`, `apps/api/src/nightly/`                  |
| User experience        | Previews before every save, old -> new per person, a "Why?" drawer, and an attention page. No engine words for HR.                                                                                 | [Design, section 3](docs/system-design.md#3-user-experience)               |
| Architecture choice    | Postgres only: dated input tables, stored assignments, a job queue and a change feed. Database constraints stop overlaps and races.                                                                | [Design, section 4](docs/system-design.md#4-trade-offs)                    |
| Auditable              | Each assignment stores its full reason, so "why X has Y on date Z" is a lookup. Inputs are never edited in place, and every write adds an audit event.                                             | `GET /api/employees/{id}/policies/{categoryId}/explain`, `GET /api/events` |
| Developer experience   | Strict module boundaries checked by tests; types shared between API and web; the gate below runs typecheck, lint, format, tests and build.                                                         | `AGENTS.md`, "Code conventions"                                            |

## Sample data

Acme Inc has 19 people; a second company, Globex, shows that companies cannot see each other. Every user has the password `foresight-demo`.

| Sign in as        | To see                                    |
| ----------------- | ----------------------------------------- |
| `hr@acme.test`    | The full HR experience                    |
| `priya@acme.test` | An employee's own view (HR pages refused) |
| `hr@globex.test`  | Another company (Acme records not found)  |

| Person       | Why they are in the data                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------ |
| Priya Sharma | California, salaried: the more specific California pay rule beats the US one                     |
| Sam Lee      | Hired 2024-12-07: reaches two years on 2026-12-07 and moves from 15 to 20 vacation days          |
| Omar Haddad  | Contractor with a manual override: HR pinned monthly pay                                         |
| Lukas Weber  | Berlin: no rule matches, so he gets the company default pay schedule and has no holiday calendar |

## Tests

```sh
pnpm test                                                                    # vitest: unit and API tests
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build  # the full gate
pnpm demo                                                                    # 13-step API story against a running server
```

Unit tests cover the pure code (Resolver, tenure, recompute planning). API tests call the app against a fresh in-memory database per file. `pnpm demo` needs a freshly started server; a recorded run is in `docs/working-notes/demo-transcript.md`.

## Reference

| Variable          | Default      | Meaning                                                            |
| ----------------- | ------------ | ------------------------------------------------------------------ |
| `PORT`            | `8787`       | HTTP port                                                          |
| `FORESIGHT_TODAY` | `2026-12-06` | "Today". Another `YYYY-MM-DD` pins that day; `real` uses the clock |
| `DATABASE_URL`    | unset        | Unset: embedded PGlite. Set: real Postgres                         |
| `PGLITE_DATA_DIR` | unset        | Set it to keep the embedded database between starts                |

Real Postgres with Docker:

```sh
docker compose up -d                       # postgres:17 on host port 5433
pnpm build
DATABASE_URL=postgres://foresight:foresight@localhost:5433/foresight pnpm --filter @foresight/api start
```

Postman: import the two files in `docs/postman/`, pick the "Foresight local" environment, run the sign-in folder and then "Demo story".

To move the demo date forward (for example to see Sam reach two years): `POST /api/admin/nightly` with `{"date":"2026-12-07"}`.
