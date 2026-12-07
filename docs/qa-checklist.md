# QA checklist

Each case: given / when / then. Level 1 = vitest (unit or API test). Status: `todo`, `pass`, `fail`, `deferred (reason)`. Issue = the build step that must make it pass.

| ID | Given | When | Then | Level | Issue | Status |
|---|---|---|---|---|---|---|
| R1 | Priya: US, CA, salaried. Rules: California semi-monthly (US, CA, salaried), US bi-weekly (US, priority 10) | Resolve 2026-12-06 | Semi-monthly; `decidedAt = specificity`; US bi-weekly `lostAt = specificity` | 1 | #14 | pass |
| R2 | Two rules, equal specificity, equal priority, same `valid_from` | Save the second rule | 422 `priority_required` | 1 | #16 | todo |
| R3 | Two rules, equal specificity and priority, different `valid_from` | Resolve | Earlier `valid_from` wins; `decidedAt = effective_date` | 1 | #14 | pass |
| R4 | A pin on someone a rule's exception leaves out | Resolve | The pin wins; exceptions only stop their own rule | 1 | #14 | pass |
| R5 | `many` category: rule gives Figma; HR blocks Figma for Sam | Resolve Sam | No Figma; `outcome = none`, `blocked` lists Figma | 1 | #14 | pass |
| R6 | `many` category: Figma both pinned and given by a rule | Resolve | One assignment, `source = override` | 1 | #14 | pass |
| R7 | `one` category, no rule matches | Resolve | Default policy with `source = default`; without a default, a gap | 1 | #14 | pass |
| R8 | Hire 2024-01-31; rule `tenure_months gte 1` | Resolve 2024-02-28 and 2024-02-29 | Not matched on 28 Feb; matched on 29 Feb; Recompute boundary is 29 Feb | 1 | #14 | pass |
| C1 | Sam hired 2024-12-07; rule tenure >= 24 months -> 20 days | Nightly for 2026-12-07 | 15-day row ends, 20-day row starts on 2026-12-07; one `assignment_changes` row dated 2026-12-07 | 1 | #19 | todo |
| C2 | Priya's state entered as TX from 1 Jul; really CA | Correction (`mode: correction`) | TX rows superseded; assignments from 1 Jul rewritten; `GET /employees/:id?knownAt=` before the fix shows TX | 1 | #16, #17 | todo (#17 output pass: worker.test.ts C2; correction route and knownAt are #16/#18) |
| C3 | Dana is Ana's only report; Ana has manager training via `manages_anyone` | Offboard Dana | Dana and Ana recomputed; Ana loses the training from Dana's last day | 1 | #17 | pass (#17 output: worker.test.ts C3; the offboard route is #16) |
| C4 | Rule version starting 2027-01-01 saved in December | Save | Job writes nothing new; no stored row starts after today; nightly on 1 Jan applies it | 1 | #17, #19 | todo (#17 pass: worker.test.ts C4 writes nothing; nightly on 1 Jan is #19) |
| C5 | Sam's pin is shortened to end today | `PATCH /overrides/:id` | Recompute from today; pin no longer applies today | 1 | #17 | pass (#17 output: worker.test.ts C5; the PATCH route is #16) |
| C6 | Any job | Run it twice | Second run writes nothing (no rows, no change rows) | 1 | #17 | pass |
| C7 | Category default changes from 1 Mar | Save default | `cat:` job from 1 Mar; rows before 1 Mar untouched | 1 | #16, #17 | todo (#17 output pass: worker.test.ts C7; the save-default route is #16) |
| C8 | Worker crashes mid-batch | Lock older than 5 minutes | Batch re-queued (or merged into a queued one); finished employees write nothing on rerun | 1 | #17 | pass |
| A1 | Two HR admins save the same rule at once | Both commit | One merged job; the stale save without the new `expectedVersion` gets 409 `version_conflict` | 1 | #16 | todo |
| A2 | HR previews; another input changes; HR confirms | Confirm | 409 `stale_preview` | 1 | #16 | todo |
| A3 | New hire starting 2027-01-05 | `POST /employees/preview`, then read 2026-12-20 after creation | Preview shows their policies; read on 2026-12-20 shows none | 1 | #16, #18 | todo |
| A4 | Two overlapping pins in a `one` category | Second `POST /overrides` | 409 `override_conflict` | 1 | #13, #16 | DB level pass (#13: `overrides_one_pin_per_category`, test/db-constraints.test.ts); API 409 pending #16 |
| A5 | A block override on a `one` category | `POST /overrides` | 422 `block_on_one_category` | 1 | #16 | todo |
| A6 | User of company A | Reads an employee of company B by ID | 404 | 1 | #15 | pass |
| A7 | Employee role | Calls an HR route | 403; `/me/policies` returns only their own record | 1 | #15, #18 | todo |
| A8 | Any error response | | Has `X-Request-Id` header and `requestId` in the Problem Details body | 1 | #12 | pass (`apps/api/test/errors.test.ts`) |
| F1 | A consumer polls the change feed while a batch is committing | Read `/assignment-changes` | Rows newer than 30 s are held back; no row is ever skipped | 1 | #18 | todo |
| F2 | Stored and on-demand answers | Compare `derive`+Resolver vs stored rows on fixture dates | Identical | 1 | #18 | todo |
| U1 | Seeded HR admin | Signs in on the web app | Lands on HR today with attention tiles and today's changes | 1 (Playwright) | #21 | todo |
| U2 | Priya on 2026-12-06 | HR opens her page, then "Why?" on pay schedule | Semi-monthly with reason chips; drawer shows the stepper with California semi-monthly winning on specificity over US bi-weekly | 1 (Playwright) | #21 | todo |
| U3 | HR fills the new-hire form (US, CA, salaried, Engineering) | Before saving | Live list shows the policies they will get; after save they appear in People | 1 (Playwright) | #21 | todo |
| U4 | HR edits a rule | Preview, then confirm | "Affects N" with old -> new for each person; after confirm the job progress reaches done and the employee page shows the new policy | 1 (Playwright) | #21 | todo |
| U5 | Someone changes an input between preview and confirm | HR confirms | Plain-language "this preview is out of date" message and a fresh preview; no save | 1 (Playwright) | #21 | todo |
| U6 | Every screen above | Viewed at 390x844 | No horizontal scroll; no clipped buttons; every main section reachable | 1 (Playwright) | #21 | todo |
| E1 | Running server with seed data | `scripts/demo.ts` | Every step returns the expected status and body | 1 | #20 | todo |
| E2 | Fresh clone | `pnpm install && npm start` then E1 | Passes with nothing else installed | 1 | #20 | todo |
| X1 | Running server | Exploratory agent tries to break the API | Findings filed; fixed ones become level 1 tests | 3 | #20 | todo |
