import { expect, test } from '@playwright/test'

// Tooling check: the server Playwright starts serves the SPA and the API, and better-auth accepts
// a sign-in from the page's origin (in both E2E modes).
test('the SPA and the API are served and sign-in works from the page origin', async ({
  page,
  request,
  baseURL,
}) => {
  const health = await request.get('/api/health')
  expect(health.ok()).toBe(true)
  expect(await health.json()).toMatchObject({ today: '2026-12-06' })

  await page.goto('/')
  await expect(page).toHaveTitle('Foresight')

  const signIn = await request.post('/api/auth/sign-in/email', {
    headers: { origin: baseURL ?? '' },
    data: { email: 'hr@acme.test', password: 'foresight-demo' },
  })
  expect(signIn.ok()).toBe(true)
  const me = await request.get('/api/me')
  expect(await me.json()).toMatchObject({ role: 'hr_admin', company: { name: 'Acme Inc' } })
})
