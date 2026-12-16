import { Buffer } from 'node:buffer'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  HealthResponse,
  ProblemDetails,
  RuleDraft,
  RulePreviewResponse,
} from '@foresight/contracts'
import { getCategoryByKey } from '../src/db/queries/categories.queries.js'
import { listLivePoliciesForCategory } from '../src/db/queries/policies.queries.js'
import { GLOBEX_COMPANY_ID, SEED_COMPANY_ID, SEED_PASSWORD } from '../src/db/seed-data.js'
import { seed } from '../src/db/seed.js'
import { createSilentLogger } from '../src/lib/logger.js'
import { uuidv7 } from '../src/lib/uuid.js'
import { createRecompute, enqueueStartupJobs } from '../src/recompute/index.js'
import { createTestApp, type TestApp } from './helpers/app.js'
import { asUser, signIn } from './helpers/auth.js'

// Level 1 regressions for the level 3 findings in docs/working-notes/exploratory-findings.md (#1, #2, #3, #5,
// #10). Every case runs against the seeded demo company, as the exploratory run did.

type Caller = ReturnType<typeof asUser>

const TODAY = '2026-12-06'

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const bodyOf = async <T>(res: Response): Promise<T> => (await res.json()) as T

/** A hand-made cursor: base64url of the JSON tuple, exactly as a client could forge one. */
const forgedCursor = (tuple: unknown): string =>
  Buffer.from(JSON.stringify(tuple), 'utf8').toString('base64url')

/** The seeded demo app: seed inputs, the first recompute and no open jobs. */
const seededApp = async (): Promise<{ t: TestApp; asHr: Caller }> => {
  const t = await createTestApp()
  await seed({ db: t.db, clock: t.clock, logger: createSilentLogger(), auth: t.auth })
  await enqueueStartupJobs({
    db: t.db,
    clock: t.clock,
    companyIds: [SEED_COMPANY_ID, GLOBEX_COMPANY_ID],
  })
  await createRecompute({ db: t.db, clock: t.clock, logger: createSilentLogger() }).drain()
  const asHr = asUser(t.app, await signIn(t.app, 'hr@acme.test', SEED_PASSWORD))
  return { t, asHr }
}

const policyIdOf = async (t: TestApp, categoryKey: string, name: string): Promise<string> => {
  const category = await getCategoryByKey(t.db, SEED_COMPANY_ID, categoryKey)
  if (category === undefined) throw new Error(`exploratory-b: no ${categoryKey} category`)
  const policies = await listLivePoliciesForCategory(t.db, SEED_COMPANY_ID, category.id)
  const policy = policies.find((row) => row.name === name)
  if (policy === undefined) throw new Error(`exploratory-b: no ${name} policy`)
  return policy.id
}

const todayOf = async (t: TestApp): Promise<string> =>
  (await bodyOf<HealthResponse>(await t.app.request('/api/health'))).today

describe('exploratory findings, part B', () => {
  let t: TestApp
  let asHr: Caller

  beforeAll(async () => {
    ;({ t, asHr } = await seededApp())
  }, 180_000)

  afterAll(async () => {
    await t.close()
  })

  describe('#1 tenure thresholds no date can reach', () => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- reads `t`, which beforeAll assigns
    const tenureDraft = async (months: number): Promise<RuleDraft> => ({
      name: `Tenure ${months}`,
      policyIds: [await policyIdOf(t, 'trainings', 'Manager training')],
      validFrom: TODAY,
      groups: [
        {
          kind: 'include',
          conditions: [{ field: 'tenure_months', operator: 'gte', values: [months] }],
        },
      ],
    })

    it.each([30000, 1e308, 2 ** 53, 1201])(
      'refuses tenure_months gte %s in a preview and a save with 422 invalid_rule',
      async (months) => {
        const draft = await tenureDraft(months)

        const preview = await asHr('/api/rules/preview', postJson({ draft }))
        expect(preview.status).toBe(422)
        expect((await bodyOf<ProblemDetails>(preview)).code).toBe('invalid_rule')

        const save = await asHr('/api/rules', postJson({ draft, fingerprint: '0'.repeat(64) }))
        expect(save.status).toBe(422)
        expect((await bodyOf<ProblemDetails>(save)).code).toBe('invalid_rule')
      },
    )

    it('still accepts 1200 months (100 years), the cap itself', async () => {
      const preview = await asHr('/api/rules/preview', postJson({ draft: await tenureDraft(1200) }))
      expect(preview.status).toBe(200)
      await bodyOf<RulePreviewResponse>(preview)
    })
  })

  describe('#5 hand-made cursors', () => {
    const someUuid = uuidv7()

    it.each(['/api/departments', '/api/employees', '/api/events', '/api/rules', '/api/jobs'])(
      'refuses a cursor whose id is not a UUID on %s with 422 query.cursor',
      async (path) => {
        const res = await asHr(`${path}?cursor=${forgedCursor(['x', 'notuuid'])}`)

        expect(res.status).toBe(422)
        const problem = await bodyOf<ProblemDetails>(res)
        expect(problem.code).toBe('validation_error')
        expect(problem.errors?.[0]?.path).toBe('query.cursor')
      },
    )

    it.each(['/api/departments', '/api/employees', '/api/rules'])(
      'refuses a number where %s sorts on text, and resumes after a text value',
      async (path) => {
        const number = await asHr(`${path}?cursor=${forgedCursor([1e300, someUuid])}`)
        expect(number.status).toBe(422)
        expect((await bodyOf<ProblemDetails>(number)).code).toBe('validation_error')

        const text = await asHr(`${path}?cursor=${forgedCursor(['zz', someUuid])}`)
        expect(text.status).toBe(200)
      },
    )

    // Known gap, docs/working-notes/exploratory-findings.md #5: the events cursor is decoded in
    // src/read/audit.service.ts, which has to pass the 'timestamp' kind to decodeCursor.
    it.each([
      ['a word', 'zz'],
      ['a huge number', 1e300],
    ])('refuses %s as the events timestamp cursor with 422', async (_label, value) => {
      const res = await asHr(`/api/events?cursor=${forgedCursor([value, someUuid])}`)

      expect(res.status).toBe(422)
    })

    it('never answers 500 to a forged cursor in POST /api/resolve', async () => {
      const res = await asHr(
        '/api/resolve',
        postJson({ date: TODAY, cursor: forgedCursor(['a', 'b']) }),
      )

      expect(res.status).toBe(422)
      expect((await bodyOf<ProblemDetails>(res)).code).toBe('validation_error')
    })
  })

  describe('known gaps', () => {
    // Known gap, docs/working-notes/exploratory-findings.md #3
    it.fails(
      'refuses a retried create of a rule whose policies are all in many categories',
      async () => {
        const draft: RuleDraft = {
          name: 'GB security basics',
          policyIds: [await policyIdOf(t, 'trainings', 'Security basics')],
          validFrom: TODAY,
          groups: [
            { kind: 'include', conditions: [{ field: 'country', operator: 'is', values: ['GB'] }] },
          ],
        }
        const preview = await bodyOf<RulePreviewResponse>(
          await asHr('/api/rules/preview', postJson({ draft })),
        )

        const first = await asHr(
          '/api/rules',
          postJson({ draft, fingerprint: preview.fingerprint }),
        )
        expect(first.status).toBe(201)

        const retry = await asHr(
          '/api/rules',
          postJson({ draft, fingerprint: preview.fingerprint }),
        )
        expect(retry.status).toBe(409)
        expect((await bodyOf<ProblemDetails>(retry)).code).toBe('stale_preview')
      },
    )

    // Known gap, docs/working-notes/exploratory-findings.md #10
    it.fails('refuses an employee email that differs only in case', async () => {
      const departments = await bodyOf<{ items: { id: string }[] }>(await asHr('/api/departments'))
      const attributes = {
        employmentType: 'full_time',
        payType: 'salaried',
        country: 'US',
        state: 'CA',
        departmentId: departments.items[0]?.id,
        positionType: 'ic',
        positionLevel: 50,
        workMode: 'office',
      }
      const preview = await bodyOf<{ fingerprint: string }>(
        await asHr('/api/employees/preview', postJson({ attributes, validFrom: '2027-01-05' })),
      )

      const res = await asHr(
        '/api/employees',
        postJson({
          fullName: 'Sam Lee Again',
          email: 'SAM@acme.test',
          attributes,
          validFrom: '2027-01-05',
          fingerprint: preview.fingerprint,
        }),
      )

      expect(res.status).toBe(409)
      expect((await bodyOf<ProblemDetails>(res)).code).toBe('duplicate')
    })
  })

  // The two nightly cases run last: they move the pinned today the cases above rely on.
  describe('#2 a failed nightly leaves the pinned clock alone', () => {
    it('keeps today when the run rolls back, and moves it when the retry commits', async () => {
      // Any write of the run failing rolls the whole transaction back; a check no row can pass
      // makes the last write (the nightly_runs rows) fail after discovery has run.
      await t.db.execute(sql`alter table nightly_runs add constraint boom check (false) not valid`)

      const failed = await asHr('/api/admin/nightly', postJson({ date: '2026-12-07' }))
      expect(failed.status).toBe(500)
      expect(await todayOf(t)).toBe(TODAY)

      await t.db.execute(sql`alter table nightly_runs drop constraint boom`)

      const retried = await asHr('/api/admin/nightly', postJson({ date: '2026-12-07' }))
      expect(retried.status).toBe(200)
      expect((await bodyOf<{ today: string }>(retried)).today).toBe('2026-12-07')
      expect(await todayOf(t)).toBe('2026-12-07')
    })
  })

  describe('#1 a stored threshold no hire date can reach', () => {
    it('runs the nightly instead of answering 500', async () => {
      // A rule saved before the draft cap existed: the condition row holds the huge value as is.
      await t.db.execute(
        sql`update rule_conditions set "values" = '[30000]'::jsonb where field = 'tenure_months'`,
      )

      const res = await asHr('/api/admin/nightly', postJson({ date: '2026-12-08' }))

      expect(res.status).toBe(200)
      expect(await todayOf(t)).toBe('2026-12-08')
    })
  })
})
