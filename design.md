# Foresight web: design system

The contract every screen of `apps/web` follows. Read it before building a screen; if a screen needs
something this file does not define, report it instead of inventing a local variant.

Visual reference: the mock row of the design canvas (https://claude.ai/artifact/AGd1WugmYr3fnJd5LUiAP8,
"Mock 1-5"). What we take from it: numbers first, old -> new chips, rounded pill chips, white cards on a
warm grey page, one accent colour per meaning, plain words for HR. What we drop: the dark "API calls"
panels and numbered markers (mock annotations only), change requests, notifications, the
keep/rank/move overlap flow (out of scope), emoji icons.

## 1. Principles

1. **Numbers first.** A screen that answers "how many" leads with the number in display type, then the
   words, then the list.
2. **Old -> new.** Every change is shown as `ChangeChip`: what it was (grey) -> what it becomes (blue).
3. **One colour per meaning** (section 3). Colour is never the only signal: every coloured chip also
   has a word or an icon.
4. **No engine words for HR.** Use the vocabulary in section 7. Never show ids, version ids, job
   scopes, field keys (`department_id`), enum keys (`full_time`) or raw ISO dates.
5. **Every error says what happened in plain words and shows the reference** (`requestId`) in small
   print, so support can find the log line.
6. **Desktop first, never broken on a phone.** Designed at 1440x900; at 390x844 nothing scrolls
   sideways and no control is clipped.

## 2. Theme tokens

Tokens live in `apps/web/src/index.css` as CSS variables on `:root` (light) and `.dark` (dark),
mapped into Tailwind v4 with `@theme inline` so they are usable as classes (`bg-success-soft`,
`text-pin-foreground`, `border-warning-border` ...). The shadcn tokens (`--background`, `--primary`,
...) are re-pointed at the values below; nothing else in the app uses raw hex colours.

### Base

| Token                  | Light     | Dark      | Use                                    |
| ---------------------- | --------- | --------- | -------------------------------------- |
| `--background`         | `#f6f6f4` | `#121211` | page                                   |
| `--foreground`         | `#1c1c1a` | `#ededea` | text                                   |
| `--card`               | `#ffffff` | `#1c1c1b` | cards, drawers, dialogs, sidebar       |
| `--muted`              | `#f1f1ee` | `#262624` | neutral chip fill, table header, hover |
| `--muted-foreground`   | `#5f5f5a` | `#a3a39d` | secondary text (4.5:1 on card and bg)  |
| `--border`             | `#e4e4e0` | `#2e2e2b` | card and row borders                   |
| `--input`              | `#cfcfca` | `#3a3a37` | input and button borders               |
| `--primary`            | `#2457c5` | `#6b93f0` | primary buttons, links, focus ring     |
| `--primary-foreground` | `#ffffff` | `#0f1830` | text on primary                        |
| `--ring`               | `#2457c5` | `#6b93f0` | focus ring                             |
| `--radius`             | `0.75rem` | same      | cards 12px; chips are full pills       |

### Meaning tones

Each tone has four tokens: `--<tone>` (solid: bars, dots, big numbers, tile edge), `--<tone>-soft`
(chip fill), `--<tone>-foreground` (chip text, 4.5:1 on the soft fill) and `--<tone>-border`.

| Tone      | Solid (light / dark)  | Soft                  | Foreground            | Border                |
| --------- | --------------------- | --------------------- | --------------------- | --------------------- |
| `neutral` | `#8a8a84` / `#8f8f89` | `#f1f1ee` / `#262624` | `#3d3d39` / `#d6d6d1` | `#e2e2dd` / `#3a3a37` |
| `info`    | `#2457c5` / `#6b93f0` | `#eaf0fc` / `#1a2640` | `#1f449a` / `#a9c2f7` | `#cfdcf5` / `#2b3f6b` |
| `success` | `#2f9e5b` / `#4cc27a` | `#e7f5ec` / `#15301f` | `#1a6b3c` / `#8fdaa9` | `#c3e5cf` / `#24503a` |
| `warning` | `#c77a12` / `#f0a64a` | `#fff1df` / `#3a2810` | `#8a4b06` / `#f4c27f` | `#f3d4aa` / `#5c4120` |
| `danger`  | `#d04848` / `#e86b6b` | `#fdeaea` / `#3d1a1a` | `#9b2a2a` / `#f4a5a5` | `#f3c7c7` / `#6b2a2a` |
| `pin`     | `#7a5be0` / `#9c84f0` | `#efeafd` / `#251e45` | `#5236ad` / `#c7b8fb` | `#dcd2f8` / `#3e3170` |

`--destructive` = `--danger`. Dark mode follows the system (`prefers-color-scheme`) by toggling `.dark`
on `<html>`; there is no toggle in the UI.

## 3. What each colour means

| Tone      | Means                                  | Examples                                                                      |
| --------- | -------------------------------------- | ----------------------------------------------------------------------------- |
| `success` | won, done, matched                     | job done, the winning rule in "Why?", "This rule wins", condition passed      |
| `warning` | needs a decision                       | "Needs a priority", a tie in a rule preview, preview warnings                 |
| `danger`  | gap or failure                         | "No policy", failed job, errors, "Except" condition group                     |
| `pin`     | set by HR by hand                      | pinned policy ("Set by HR"), removed by HR, pin count                         |
| `neutral` | unchanged, old value, company default  | the "from" side of a change, "Company default", "HR setting no longer needed" |
| `info`    | the policy a rule gives; the new value | policy chips from rules, the "to" side of a change, running job, links        |

`info` (blue) is the brand accent, not a status: it marks "this is the value", never "good" or "bad".

## 4. Type, spacing, layout

**Font:** Geist Variable (already installed, `--font-sans`); `ui-monospace` only for the error reference.

| Role    | Size / weight / line                            | Class                                               | Use                             |
| ------- | ----------------------------------------------- | --------------------------------------------------- | ------------------------------- |
| Display | 44 / 700 / 1                                    | `text-[44px] font-bold leading-none tracking-tight` | the number in a tile or confirm |
| Number  | 28 / 700 / 1                                    | `text-[28px] font-bold leading-none`                | secondary numbers               |
| H1      | 26 / 600 / 1.2                                  | `text-[26px] font-semibold` (22px below `md`)       | page title (one per page)       |
| H2      | 16 / 600                                        | `text-base font-semibold`                           | card title                      |
| Body    | 14 / 400                                        | `text-sm`                                           | default                         |
| Small   | 13 / 400-500                                    | `text-[13px]`                                       | chips, meta                     |
| Label   | 12 / 600, uppercase, `tracking-[0.06em]`, muted | `text-xs font-semibold uppercase`                   | section labels ("NEEDS YOU")    |
| Fine    | 11 / 400, mono, muted                           | `font-mono text-[11px]`                             | `Reference: <requestId>`        |

**Spacing:** 4px grid. Page padding 32px (`md` and up) / 16px (below). Card padding 20px / 16px.
Gaps: 20px between cards, 14px inside a card, 8px between chips. Rows inside a card are separated by a
1px `border-border` top line and 12px vertical padding (the mock's list rows).

**Radius:** cards and dialogs 12px; chips `rounded-full`; square chips (condition parts, dates) and
buttons 8px.

**Touch targets:** every control is at least 36px tall on desktop and 40px below `md`
(icon-only buttons have an `aria-label`).

### Page layout

- **App shell** (`AppShell`): shadcn `Sidebar` (`collapsible="offcanvas"`) on the left at `md` and up;
  below `md` (768px) the sidebar becomes a Sheet opened from a sticky 56px top bar holding the menu
  button, the company name and the page title. The sidebar holds: company name (with the company
  switcher when the user has more than one), the navigation, and the user menu (name, role in plain
  words, "Sign out") at the bottom.
- **HR navigation:** Today (`/today`), People (`/people`), Rules (`/rules`), Setup (`/setup`).
  **Employee navigation:** My policies (`/me`).
- **Content:** `max-w-[1376px] mx-auto`, page padding as above, a `PageHeader` first.
- **Two columns:** `flex flex-wrap gap-5`; main `flex-[999_1_640px] min-w-0`, side `flex-[1_1_340px]
min-w-0`. They stack by themselves below ~1000px.
- **Tables:** shadcn `Table` inside a card on desktop. Below `md` each row renders as a stacked card
  (name first, chips under it); never a page-wide horizontal scroll. A wide table that must stay a
  table scrolls inside its own `overflow-x-auto` box.
- **Drawers:** "Why?" and other side panels are a right `Sheet`, 720px wide on desktop, full width
  below `md`.
- **Dialogs:** confirm steps are a `Dialog`, max 880px, full-screen-ish (`w-[calc(100vw-32px)]`) on a
  phone, content scrolls inside.

## 5. Shared components

All live in `apps/web/src/components/` (shadcn primitives in `components/ui/`, ours beside them) and
are built once by the foundation task. Screens compose these and shadcn primitives; they do not
restyle them. Types are from `@foresight/contracts`.

```ts
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'pin'
type Person = { id: string; name: string }
// id -> display name maps for the reference data, built by useLookups() (HR only)
type Lookups = {
  departments: Map<string, string>
  workLocations: Map<string, string>
  groups: Map<string, string>
  employees: Map<string, string>
  categories: Map<string, Category>
  policies: Map<string, Policy>
}
```

| Component         | Props                                                                                                                                                                  | Renders                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Chip`            | `{ tone?: Tone; shape?: 'pill' \| 'square'; size?: 'sm' \| 'md'; icon?: ReactNode; children; title?: string }`                                                         | the base pill (mock `.chip`): soft fill, foreground text, 1px border; `nowrap`, truncates with `title` beyond 28ch                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `PolicyChip`      | `{ name: string; source?: AssignmentSource; size?: 'sm' \| 'md' }`                                                                                                     | a policy name: `rule` -> info, `override` -> pin (with a pin icon), `default` -> neutral with "(default)" suffix                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ChangeChip`      | `{ from: string[]; to: string[]; emptyLabel?: string }`                                                                                                                | `from` chips neutral, an arrow (`aria-label="changes to"`), `to` chips info. An empty side shows `emptyLabel` (default "No policy") in danger. Wraps on a phone                                                                                                                                                                                                                                                                                                                                                                                   |
| `ReasonChips`     | `{ view: CategoryView; lookups?: Lookups; max?: number }` and `{ decision: CategoryDecision; policyNames: Record<string,string>; lookups?: Lookups }`                  | why a category has its value, in words: per winning policy, `source: 'override'` -> pin "Set by HR"; `'default'` -> neutral "Company default"; `'rule'` -> info chip with the rule name + up to `max` (2) neutral chips for the winner's passed include conditions ("State is CA"), then "+N". Outcome `gap` -> danger "No policy"; `winnerIsArbitrary` -> warning "Needs a priority"; each `blocked` policy -> pin "Removed by HR: <name>". Without `lookups` (employee view) an id-valued condition shows the field only ("Department matches") |
| `CountTile`       | `{ label: string; count: number; tone: Tone; total?: number; people?: Person[]; action?: { label: string; onClick?: () => void; to?: string }; selected?: boolean }`   | a card with a 5px left edge in the tone, the count in display type coloured by tone (neutral when 0), the label, an optional bar `count/total`, an optional `AvatarStack`, an optional small button. Clickable as a whole when `action` is set                                                                                                                                                                                                                                                                                                    |
| `CountBar`        | `{ segments: { value: number; tone: Tone; label: string }[]; height?: 8 \| 14 \| 18 }`                                                                                 | the mock's stacked bar with a key underneath (`label` + value). Used for "matches today" and the confirm screen                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `AvatarStack`     | `{ people: Person[]; max?: number; size?: 'sm' \| 'md'; total?: number }`                                                                                              | overlapping initials avatars (colour picked from the id, 5 colours), then "+N" (from `total` when the list is a sample); `aria-label` lists the names; tooltip per avatar                                                                                                                                                                                                                                                                                                                                                                         |
| `DecisionStepper` | `{ decision: CategoryDecision; cardinality: Cardinality; policyNames: Record<string,string>; lookups?: Lookups }`                                                      | the "Why?" ladder, section 6                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PageHeader`      | `{ title: string; meta?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }`                                                                       | optional back link, the page's only `h1`, a chip row (`meta`), actions on the right (wrap under the title below `md`)                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `EmptyState`      | `{ title: string; description?: string; action?: ReactNode; icon?: ReactNode }`                                                                                        | shadcn `Empty` in a card: muted icon, title, one sentence, optional action                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `ErrorNote`       | `{ error: unknown; onRetry?: () => void; variant?: 'inline' \| 'block' }`                                                                                              | danger-toned alert: the plain sentence from `errorCopy(code)` (section 8), the server's `detail` only for codes marked "+ detail", field errors as a list, a "Try again" button when `onRetry`, and `Reference: <requestId>` in fine print. Works for any thrown value (non-API errors show the `internal_error` copy without a reference)                                                                                                                                                                                                        |
| `DateField`       | `{ label: string; value: string; onChange: (iso: string) => void; min?: string; max?: string; required?: boolean; description?: string; error?: string; id?: string }` | shadcn `Field` + `<input type="date">` (ISO `YYYY-MM-DD` in and out), with the plain date ("Sun 6 Dec 2026") as the description when set                                                                                                                                                                                                                                                                                                                                                                                                          |
| `JobProgress`     | `{ jobId: string; label?: string; onDone?: (job: Job) => void }`                                                                                                       | polls `GET /api/jobs/{id}` every second while `queued`/`running`; shows the status chip (section 7), a bar `done/(queued+running+done+failed)` when the job has batches, else an indeterminate bar; `done` -> success "Done", `failed` -> danger "Update failed" + `ErrorNote`-style reference to the job error; calls `onDone` once                                                                                                                                                                                                              |
| `PersonLink`      | `{ id: string; name: string; date?: string }`                                                                                                                          | link to `/people/:id` (with `?date=`), avatar + name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `LoadingBlock`    | `{ rows?: number }`                                                                                                                                                    | skeleton rows in a card, used for every first load                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

`ConditionChips` (`{ field, operator, values, lookups?, fields? }`, square chips: field, operator,
value) is shared too, because the "Why?" drawer and the rule editor both show conditions.

## 6. The "Why?" stepper

`DecisionStepper` reads one `CategoryDecision` and draws the resolution order as numbered steps, top
to bottom. Each step is a circle (number), a title, and a status chip:

| #   | Step title (HR words) | When it decides                                  | Body                                                                                                                              |
| --- | --------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Set by HR             | `outcome === 'pinned'`                           | the pinned policy (pin chip)                                                                                                      |
| 2   | Removed by HR         | never decides; shows when `blocked` is not empty | each blocked policy (pin chip "Removed")                                                                                          |
| 3   | Matching rules        | `outcome === 'all_matches'` (many categories)    | each candidate rule as a card: rule name, policy chip, passed conditions                                                          |
| 4   | More specific rule    | `decidedAt === 'specificity'`                    | winner card vs the candidates with `lostAt === 'specificity'`; "3 conditions" vs "1 condition"                                    |
| 5   | Higher priority       | `decidedAt === 'priority'`                       | winner vs losers at `priority`; "Priority 1" (lower number wins) vs "Priority 10" / "No priority"                                 |
| 6   | Started earlier       | `decidedAt === 'effective_date'`                 | winner vs losers; "since 1 Jan 2020"                                                                                              |
| 7   | Created first         | `decidedAt === 'rule_id'`                        | winner vs losers; plus the warning "Needs a priority: these rules tie and the older one wins by default" when `winnerIsArbitrary` |
| 8   | Company default       | `outcome === 'default'`                          | the default policy (neutral)                                                                                                      |
| -   | No policy             | `outcome === 'gap'` or `'none'`                  | danger chip "No policy" + "No rule matches and the category has no company default"                                               |

Status chips: the deciding step gets success "Decided here" (warning "Needs a priority" when
`winnerIsArbitrary`); steps before it get neutral "No"; steps after it are drawn at 55% opacity with
"Not needed". The winner card has a 2px success border and soft fill; losers are plain cards. Candidates
that lost to a pin (`lostAt === 'pin'`) are listed under step 1 as "Overruled by HR". For `many`
categories the ladder is steps 2, 3 (and "No policy" when nothing matched).

## 7. Plain-language vocabulary

One module, `src/lib/vocabulary.ts`, owns these strings; screens never spell an engine term.

| Engine term                                             | HR sees                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------ |
| outcome `gap` / `none`                                  | No policy                                                                |
| outcome / source `default`                              | Company default                                                          |
| outcome `pinned`, source `override` (kind pin)          | Set by HR                                                                |
| override kind `block`, `blocked`                        | Removed by HR                                                            |
| outcome `picked` / `all_matches`                        | (the rule's name)                                                        |
| `specificity`                                           | More specific rule                                                       |
| `priority`                                              | Higher priority                                                          |
| `effective_date`                                        | Started earlier                                                          |
| `rule_id`                                               | Created first                                                            |
| `winnerIsArbitrary`                                     | Needs a priority                                                         |
| `lostAt: 'pin'`                                         | Overruled by HR                                                          |
| stale pin                                               | HR setting no longer needed                                              |
| arbitrary winners (report)                              | Needs a priority                                                         |
| on default (report)                                     | On company default                                                       |
| failed jobs (report)                                    | Updates that failed                                                      |
| cardinality `one` / `many`                              | One per person / Any number                                              |
| `computed: 'resolved'`                                  | Forecast (from today's records)                                          |
| `computed: 'stored'`                                    | (nothing; it is the normal case)                                         |
| `employed: false`                                       | Not employed on this date                                                |
| status `employed` / `not_started` / `ended`             | Employed / Starts <date> / Left                                          |
| job `queued` / `running` / `done` / `failed` / `merged` | Waiting / Updating / Done / Update failed / Combined with another update |
| rule preview overlap `wins` / `loses` / `tie`           | This rule wins / The other rule wins / Tie: needs a priority             |
| preview / fingerprint                                   | (never shown) "Check the impact", "out of date"                          |
| include group / exclude group                           | "People who match" (groups joined by "or") / "Except"                    |
| rule version `vN`                                       | Version N                                                                |
| `validFrom` / `validTo` (exclusive)                     | From <date> / Until <validTo - 1 day>; open end -> "no end date"         |

**Fields** (rule fields and employee attributes): `employment_type` Employment type, `pay_type` Pay
type, `position_type` Role type, `position_level` Level, `work_mode` Work mode, `country` Country,
`state` State, `department_id` Department, `work_location_id` Location, `group` Group, `tenure_months`
Time at company, `manages_anyone` Manages people, `manager_id` Manager, `hire_date` Hire date.

**Values:** `full_time` Full time, `part_time` Part time, `contractor` Contractor, `intern` Intern,
`salaried` Salaried, `hourly` Hourly, `ic` Individual contributor, `manager` Manager, `remote` Remote,
`office` Office, `hybrid` Hybrid; countries through `Intl.DisplayNames` ("United States"); booleans
Yes/No; `tenure_months` 24 -> "2 years", 18 -> "18 months".

**Operators:** `is` is, `is_not` is not, `any_of` is any of, `none_of` is none of, `gte` at least,
`lt` under, `before` before, `on_or_after` on or after.

**Dates:** `formatDate('2026-12-06')` -> "6 Dec 2026"; `formatDateLong` -> "Sun 6 Dec 2026". Parsed as a
calendar day (no time zone shift). Ranges are `[validFrom, validTo)`: show "1 Mar 2024 - 30 Jun 2026"
(end = `validTo` minus one day) or "from 1 Mar 2024". "Today" always comes from the server
(`GET /api/health` `today`), never from `new Date()`.

**Roles:** `owner` Owner, `hr_admin` HR admin, `employee` Employee.

## 8. Error copy

`src/lib/error-copy.ts` maps a Problem Details `code` to one plain sentence. `ErrorNote` adds the
reference line. "+ detail" means the server's `detail` is shown under the sentence (it names a rule or
a field in words).

| Code                                                      | Status | Copy                                                                                                                     |
| --------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------ |
| `unauthenticated`                                         | 401    | Your session has ended. Sign in again. (the app redirects to sign-in)                                                    |
| `no_active_company`                                       | 403    | Pick a company to continue.                                                                                              |
| `forbidden`                                               | 403    | You don't have access to this. Ask an HR admin.                                                                          |
| `not_found`                                               | 404    | We couldn't find that. It may have been removed.                                                                         |
| `no_employee_record`                                      | 404    | Your login isn't linked to an employee record in this company.                                                           |
| `validation_error`                                        | 422    | Some fields need fixing. (+ field errors next to the fields; `path` `body.attributes.country` -> field `country`)        |
| `invalid_json`, `bad_request`                             | 400    | That request didn't go through. Try again.                                                                               |
| `duplicate`                                               | 409    | That name or email is already in use.                                                                                    |
| `overlap`                                                 | 409    | These dates overlap dates that are already set. Change the dates and try again.                                          |
| `override_conflict`                                       | 409    | This person already has an HR setting for this policy or category on these dates.                                        |
| `version_conflict`                                        | 409    | Someone saved a newer version of this rule while you were editing. Reload it, then make your change again.               |
| `stale_preview`                                           | 409    | This preview is out of date: something changed since you opened it. Here is a fresh one; check it and confirm again.     |
| `policy_in_use`                                           | 409    | This policy is still used by a rule, an HR setting or a company default. End those first.                                |
| `priority_required`                                       | 422    | This rule ties with another rule for some people and nothing decides between them. Give this rule a priority. (+ detail) |
| `invalid_rule`                                            | 422    | Some conditions need fixing. (+ field errors)                                                                            |
| `two_policies_one_category`                               | 422    | A person can have only one policy in this category. Pick one.                                                            |
| `block_on_one_category`                                   | 422    | Everyone needs exactly one policy in this category, so it can't be removed. Set a different one instead.                 |
| `default_on_many_category`                                | 422    | Company defaults are only for categories where each person has exactly one policy.                                       |
| `policy_not_in_category`                                  | 422    | That policy belongs to another category.                                                                                 |
| `unknown_reference`                                       | 422    | Something you picked no longer exists. Reload and pick again.                                                            |
| `invalid_range`                                           | 422    | The end date must be after the start date.                                                                               |
| `manager_cycle`                                           | 422    | That manager reports to this person, directly or further up. Pick another manager.                                       |
| `not_employed`                                            | 422    | This person isn't employed on that date.                                                                                 |
| `group_archived`                                          | 422    | This group is archived, so nobody can be added to it.                                                                    |
| `date_in_future`                                          | 422    | That date hasn't happened yet.                                                                                           |
| `internal_error`                                          | 500    | Something went wrong on our side. Try again; if it keeps happening, send us the reference below.                         |
| `network_error` (client)                                  | -      | Can't reach Foresight. Check your connection and try again.                                                              |
| sign-in failure (better-auth `INVALID_EMAIL_OR_PASSWORD`) | 401    | Email or password is wrong.                                                                                              |
| any other code                                            | -      | Something went wrong. Try again; if it keeps happening, send us the reference below.                                     |

## 9. Data rules for every screen

- The API is called only through `src/lib/api.ts` (`api.get/post/patch`), which rejects every non-2xx
  answer with an `ApiError` carrying `status`, `code`, `requestId`, `detail`, `errors`, and parses
  every 2xx body with the contract schema it is given. Auth calls go through the better-auth client
  in `src/lib/auth.ts`, nothing else.
- Server state lives in TanStack Query; keys come from `src/lib/query-keys.ts` and include the full
  list state (query, filters, sort, page size, date). Forms use TanStack Form. Zustand only for state
  that is neither server state nor form state (none is planned).
- Every query has a loading state (`LoadingBlock`), an empty state (`EmptyState`) and an error state
  (`ErrorNote` with retry).
- Writes that return a `jobId` show `JobProgress` and invalidate the affected queries when it is done.
