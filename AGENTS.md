# Foresight take-home: agent and contributor guide

Policy-assignment system for an HR platform: define rules, resolve policies per employee on any date, recompute when inputs change. Brief: `foresight-eng-takehome.md`.

## Sources of truth

- HLD and LLD: Claude Doc "Foresight Engineering Take-Home", tabs **HLD** and **LLD** (https://claude.ai/artifact/QQKvw6gZ1wi2mURgeG5AFn). Read the LLD before changing schema, API or recompute logic. If code and LLD disagree, stop and ask; do not silently pick one.
- `docs/working-notes/LLD.md` is a markdown export of the LLD tab for agents that cannot open the Claude Doc. If they differ, the Claude Doc wins; report it.
- Schema: `docs/schema.dbml` (validated with `@dbml/core`; paste into dbdiagram.io to view).
- Test cases: `docs/working-notes/qa-checklist.md`. Every case maps to a GitHub issue.
- Work items: GitHub issues on `madscientist111/foresight`, one per build step, in order.

## Stack

pnpm monorepo: `apps/api` (backend), `apps/web` (React SPA), `packages/contracts` (zod schemas and inferred types shared by API and web). `npm start` builds the web app and the API, migrates, seeds, and serves the SPA and the API from one Hono server.

Backend: Node + strict TypeScript (ESM), Hono with `@hono/zod-openapi`, Drizzle, PGlite by default (`npm start`), real Postgres when `DATABASE_URL` is set, better-auth (email/password, organization plugin), vitest, oxlint (`pnpm lint`), Prettier, pnpm.

Web (from the shoo-init-project handbook): Vite SPA, React + TypeScript, React Router, shadcn/ui + Tailwind CSS, TanStack Query for server state, Zustand only for real client state, TanStack Form for forms, root `design.md` with theme tokens and reusable components before screens. The visual reference is the mock row on the design canvas (https://claude.ai/artifact/AGd1WugmYr3fnJd5LUiAP8): numbers first, old -> new chips, one colour scheme (green won/done, amber needs a decision, red gap/failure, purple HR pin, grey unchanged), no engine jargon for HR. Desktop first; mobile must not break. When a frontend or tooling choice is open, take the default from the shoo-init-project handbook.

IDs are UUIDv7 made in the app. Dates are calendar days in the company timezone; ranges are `[valid_from, valid_to)`, null = open.

## Code conventions

1. **Request pipeline.** Every route runs, in order: input validation (zod) -> `requireSession` -> `requireRole` -> load the target record (404) -> business eligibility (409/422) -> controller. All checks pass before the controller runs. The controller calls one service and returns. Known conflicts are typed errors mapped to RFC 9457 Problem Details by one error boundary. Races are stopped by database constraints and locks in the query layer, never by repeating checks in controllers.
2. **Services** are arrow-function factories with explicit dependencies, e.g. `createRuleService({ ruleQueries, jobQueries, clock })`. No classes unless a library needs one.
3. **Queries** live in `apps/api/src/db/queries/<table>.queries.ts`, one file per table, reused across services. Routes never contain SQL. Every query takes `companyId`.
4. **Request context.** Middleware sets `requestId`, `user`, `companyId`, `role` with `c.set`; types declared once in `apps/api/src/api/context.ts`.
5. **Request IDs.** From incoming `X-Request-Id` or generated; returned in the `X-Request-Id` header and in every error body (`requestId`); in every log line.
6. **Migrations only through tooling.** `drizzle-kit generate` for tables, `drizzle-kit generate --custom` for exclusion constraints and partial indexes, the better-auth CLI for auth tables, `drizzle-kit migrate` to apply. No `push`. No hand-made migration files.
7. **Every table has `created_at` and `updated_at`.** `updated_at` is set on every write, including jobs. Append-only tables keep it equal to `created_at`.
8. **Style.** ES2015+, `const` by default, `let` only for reassignment, never `var`; named arrow functions (`export const resolve = (...) => ...`). Pure functions for calculations (the Resolver, `tenureMonths`, `changedFrom`); I/O only in query modules. Pass typed objects, not boolean flags. Do not delete existing logs or comments; remove dead code your change creates.
9. **Module boundaries** (paths under `apps/api/`). `src/resolver/` is pure (no Hono, no Drizzle). `src/derive/` is the only loader that builds a Resolver input for (employee, date); Recompute, previews and reads all use it. `src/recompute/` is the only writer of `policy_assignments` and `assignment_changes`. `src/api/` holds routes and middleware. `src/db/` holds schema and queries.
10. **Web app.** Calls the API only through one fetch wrapper that rejects non-2xx responses and keeps the Problem Details `code` and `requestId`; errors never land in TanStack Query's success cache. Request and response types come from `packages/contracts`. Query keys include the full list state.
11. **List endpoints** take `query` (keyword search over named fields), filters as named query params, `sortBy`/`sortOrder` (ID as tie-breaker), `cursor`/`limit` (max 500). Unknown fields are refused by the schema.

## Build workflow (per issue)

Roles: the **CTO** (the main Claude session) assigns each issue to an **Opus tech lead** with a brief and, for the hard parts (Resolver, derive, Recompute diffing, fingerprints), a small design note. The tech lead splits the issue into tasks and hands each to a **worker**. Backend workers were `pi` runs on DeepSeek flash for Steps 1-8 (`pi -p --no-session --model opencode-go/deepseek-v4.1-flash --thinking max "<task>"`); from 7 Dec they are Claude agents (Sonnet for well-specified tasks, Opus for hard ones). Frontend workers are Opus agents spawned by the CTO from the lead's task list. The lead reviews every worker's output (itself, or with a second worker as reviewer) and fixes or re-delegates until its own gate run passes. The CTO verifies the finished step, not the individual worker tasks.

1. Read the issue, its LLD section and its cases in `docs/working-notes/qa-checklist.md`. Write the failing tests for those cases first.
2. Implement through workers, one task per worker, each task naming the files it may touch. Leads and workers never commit, push, switch branches or touch GitHub.
3. **Gate**, run by the lead before reporting and again by the CTO, never trusted from a report: `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build`.
4. The CTO reviews the diff against the issue, the LLD and these conventions, then commits: small, coherent commits; one issue per branch `step/<n>-<slug>`, PR into `main`, merge after the gate. Commit messages say what changed and why.
5. The CTO updates `docs/working-notes/qa-checklist.md` (pass / fail / deferred with reason) and closes the issue with a short report: what works, what was deferred, findings outside the step (reported, not fixed).
6. Ask the user before anything that changes the design, the scope, or is hard to undo (force-push, deleting data, changing the LLD).

## Run-time decisions

- **Demo clock.** `npm start` pins "today" to `2026-12-06` (env `FORESIGHT_TODAY`); `FORESIGHT_TODAY=real` uses the system date in the company timezone. Everything reads today through the injected `clock`, never `new Date()` directly. `POST /admin/nightly {date}` moves the pinned date forward.
- **Port.** Default `8787` (env `PORT`).
- **`pay_type`** (`salaried` / `hourly`) is an employee-version column and a rule field.

## Testing

- **Level 1 (default):** vitest. Unit tests for pure code (Resolver, `tenureMonths`, `changedFrom`, segment merge). API tests call the Hono app with `app.request()` against a fresh PGlite database per test file.
- **Test state by script.** Fixtures build the exact state a case needs (e.g. "Sam hired 2024-12-07"); never build state through long chains of API calls.
- Each case covers the main path, the obvious wrong input, and a repeat (re-running a job writes nothing; a retried write does not double-apply).
- A known unfixed bug stays as `it.fails` with a link to its issue.
- **Level 3 (exploratory):** after the build, an agent (e.g. `pi` with `opencode-go/deepseek-v4.1-flash`) tries to break the running API; every bug it finds becomes a level 1 test when fixed.
- **Proof:** API transcripts (request, status, trimmed response). `scripts/demo.ts` walks the full story against a running server and doubles as the smoke test, README walkthrough and demo-video script.
- **Web:** typecheck and build are in the gate. A Playwright smoke (`apps/web/e2e/`) walks the main journeys at 1440x900, and each screen is checked at 390x844 for horizontal overflow and clipped controls; screenshots of each journey are the proof.
- **Clean-clone check before submission:** fresh clone, `pnpm install && npm start`, then `scripts/demo.ts` passes.

## Out of scope (do not build)

payroll maths and retro adjustments; allowance caps; custom fields; draft rule versions; webhooks; keep/priority/migrate overlap flow (a tie at rule ID returns 422 `priority_required`); employee change requests; stored notifications table; parent/child jobs; upcoming-changes endpoint; versioning of `policy_assignments`; GitHub Actions CI; "Next:" pointer comments.
