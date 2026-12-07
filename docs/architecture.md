# Architecture

One Node process serves the web app and the API (Hono), runs the recompute workers and, with the real clock, the nightly scheduler. Postgres (or embedded PGlite) holds everything, including the job queue. Paths below are under `apps/api/src/`.

## Modules and data flow

```mermaid
flowchart LR
  web["Web SPA<br/>apps/web"]
  consumers["Downstream systems<br/>(change feed)"]

  subgraph api["API: api/ (routes, route-kit pipeline)"]
    pipe["validate (zod) -> requireSession -> requireRole<br/>-> load record (404) -> eligibility (409/422) -> controller"]
  end

  subgraph define["define/"]
    services["rule, employee-write, override,<br/>category-default, membership services"]
    record["record-change.ts<br/>inputs + event + job, one transaction"]
  end

  subgraph core["shared core"]
    derive["derive/<br/>the only input loader"]
    resolver["resolver/<br/>pure: employee + date -> decisions"]
  end

  subgraph db["db/ (one query module per table)"]
    inputs[("inputs: employee_versions, group_memberships,<br/>rule_versions + conditions, overrides, category_defaults")]
    events[("events")]
    jobs[("recompute_jobs")]
    outputs[("policy_assignments<br/>assignment_changes")]
  end

  recompute["recompute/worker.ts<br/>the only writer of outputs"]
  nightly["nightly/<br/>run.ts, scheduler.ts"]
  read["read/<br/>policies, explain, feed, audit, attention"]

  web --> pipe
  pipe -->|writes, previews| services
  services --> record
  record --> inputs
  record --> events
  record --> jobs
  nightly -->|date boundaries| jobs
  jobs --> recompute
  recompute --> outputs
  pipe -->|reads| read
  read --> outputs
  read --> web
  outputs -->|GET /api/assignment-changes| consumers

  services -. previews .-> derive
  recompute -. segments .-> derive
  read -. future dates .-> derive
  derive --> resolver
  derive --> inputs
```

- **Define** never touches the outputs. It writes input rows (superseding, never updating), one audit event and the jobs in one transaction (`define/record-change.ts`). Jobs for the same scope merge while queued.
- **Derive + Resolver** are the shared core. Previews, recompute and future-date reads all build their input through `derive/`, so the three cannot disagree. `resolver/` imports no framework or database code (a test checks the imports).
- **Recompute** (`recompute/worker.ts`) claims a job with `FOR UPDATE SKIP LOCKED`. A `rule:` or `cat:` job finds the affected employees (`recompute/affected.ts`) and splits into batches of 500. Each employee runs in its own transaction under an advisory lock: resolve every segment from `from` to today, diff with the stored rows (`recompute/plan.ts`), write only the difference.
- **Nightly** (`nightly/`) turns calendar boundaries (tenure anniversaries, version starts and ends) into jobs. It writes no assignment itself.
- **Read** (`read/`) answers dates up to today from `policy_assignments` and later dates from `derive` + Resolver. The change feed holds rows back for 30 seconds so a late commit is never skipped.

## Saving a rule

```mermaid
sequenceDiagram
  actor HR
  participant API as rules.routes.ts
  participant Svc as define/rule.service.ts
  participant DB as Postgres
  participant W as recompute/worker.ts

  HR->>API: POST /api/rules/preview { ruleId?, draft }
  API->>Svc: preview
  Svc->>DB: load company context + employee timelines (derive/)
  Svc-->>HR: matchCount, changes (old -> new), overlaps, fingerprint
  HR->>API: POST /api/rules/{id}/versions { draft, fingerprint, expectedVersion }
  API->>Svc: saveVersion
  Svc->>DB: BEGIN; lock the rule row
  Svc->>Svc: expectedVersion = latest? else 409 version_conflict
  Svc->>Svc: recompute preview + fingerprint, match? else 409 stale_preview
  Svc->>Svc: tie only rule id separates? 422 priority_required
  Svc->>DB: supersede old versions, insert new ones, events row, rule:<id> job
  Svc->>DB: COMMIT
  Svc-->>HR: 201 { ruleId, versionId, jobId }
  W->>DB: claim job, find affected employees, queue batches
  W->>DB: per employee: resolve segments, diff, write rows + assignment_changes
  HR->>API: GET /api/jobs/{jobId}
  API-->>HR: status done, batches { done: n }
```

A new rule (`POST /api/rules`) follows the same path without the row lock and `expectedVersion`. If two admins save at once, the row lock orders them; the second one's `expectedVersion` is now stale and it gets 409 `version_conflict`. A later save with the new version number merges into the same queued `rule:<id>` job.
