import { expect, test } from '@playwright/test'
import { checkMobile, signIn, snap } from './helpers.ts'

// The demo clock: running the nightly update moves "today" on the shared server, so this spec
// runs last. Sam Lee reaches 24 months on 2026-12-07 and moves from 15 to 20 vacation days.

test('the nightly update moves today and shows the changes it made', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/today')
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()

  const demo = page.getByRole('region', { name: 'Demo' })
  await demo.getByLabel('Run up to').fill('2026-12-07')
  await demo.getByRole('button', { name: 'Run nightly update' }).click()
  await expect(demo.getByRole('status')).toContainText('Caught up to Mon 7 Dec 2026')

  const header = page.getByRole('heading', { level: 1, name: 'Today' }).locator('..')
  await expect(header.getByText('Mon 7 Dec 2026')).toBeVisible()

  const changes = page.getByRole('region', { name: 'Changes today' })
  const sam = changes.getByRole('listitem').filter({ hasText: 'Sam Lee' }).first()
  await expect(sam).toContainText('Vacation')
  await expect(sam).toContainText('15 days')
  await expect(sam).toContainText('20 days')
  await expect(sam.getByRole('link', { name: 'Sam Lee' })).toHaveAttribute(
    'href',
    /\?date=2026-12-07$/,
  )

  await snap(page, 'today-after-nightly')

  // Again for the same date: nothing left to run.
  await demo.getByLabel('Run up to').fill('2026-12-07')
  await demo.getByRole('button', { name: 'Run nightly update' }).click()
  await expect(demo.getByRole('status')).toContainText('Already up to date for Mon 7 Dec 2026.')

  await checkMobile(page, 'today-after-nightly')
})
