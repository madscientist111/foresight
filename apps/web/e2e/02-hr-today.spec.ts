import { expect, test, type Page } from '@playwright/test'
import { apiAs, checkMobile, signIn, snap } from './helpers.ts'

// U1: HR's home on the seed date (2026-12-06): what needs attention, today's changes, updates.

const tile = (page: Page, label: string) =>
  page.getByRole('region', { name: 'Needs you' }).getByRole('button', { name: new RegExp(label) })

test('U1: HR sees what needs attention today', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/today')
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
  await expect(page.getByText('Sun 6 Dec 2026').first()).toBeVisible()

  // Every tile is shown, zero ones too.
  for (const label of [
    'No policy',
    'Needs a priority',
    'Updates that failed',
    'HR setting no longer needed',
    'On company default',
  ]) {
    await expect(tile(page, label)).toBeVisible()
  }

  // "No policy": Lukas Weber has no holiday calendar.
  const gaps = tile(page, 'No policy')
  await expect(gaps).toContainText('1')
  await gaps.click()
  await expect(page).toHaveURL(/[?&]show=gaps/)
  const list = page.getByRole('heading', { name: /^No policy ·/ }).locator('..')
  const lukas = list.getByRole('listitem').filter({ hasText: 'Lukas Weber' })
  await expect(lukas).toContainText('Holiday calendar')
  await expect(lukas.getByRole('link', { name: 'Lukas Weber' })).toHaveAttribute(
    'href',
    /\/people\/[^?]+\?date=2026-12-06$/,
  )

  // "HR setting no longer needed" shows whatever the report counts (see the report for the seed).
  const report = await apiAs(page).get('/api/reports/attention?date=2026-12-06')
  expect(report.ok()).toBe(true)
  const { counts } = (await report.json()) as { counts: { stalePins: number } }
  await expect(tile(page, 'HR setting no longer needed')).toContainText(String(counts.stalePins))

  // No policy changes take effect on the seed date.
  const changes = page.getByRole('region', { name: 'Changes today' })
  await expect(changes.getByText('No changes today')).toBeVisible()
  await expect(
    changes.getByText(
      'Policies change here when someone is hired, moves, or a rule starts or ends.',
    ),
  ).toBeVisible()

  await expect(page.getByRole('region', { name: 'Updating' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run nightly update' })).toBeEnabled()

  await snap(page, 'today')
  await checkMobile(page, 'today')
})

test('U1: the selected list survives a reload and "Why?" opens the explanation', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/today?show=gaps')
  await expect(tile(page, 'No policy')).toHaveAttribute('aria-pressed', 'true')
  const lukas = page
    .getByRole('heading', { name: /^No policy ·/ })
    .locator('..')
    .getByRole('listitem')
    .filter({ hasText: 'Lukas Weber' })
  await lukas.getByRole('link', { name: 'Why?' }).click()
  await expect(page).toHaveURL(/\/people\/[^/?]+\?date=2026-12-06&why=[^&]+$/)
})

test('U1: clicking the selected tile again closes its list', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/today?show=onDefault')
  await expect(page.getByRole('heading', { name: /^On company default ·/ })).toBeVisible()
  await tile(page, 'On company default').click()
  await expect(page).not.toHaveURL(/show=/)
  await expect(page.getByRole('heading', { name: /^On company default ·/ })).toHaveCount(0)
})
