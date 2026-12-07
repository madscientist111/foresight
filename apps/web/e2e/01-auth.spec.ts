import { expect, test } from '@playwright/test'
import { apiAs, checkMobile, signIn, snap } from './helpers.ts'

// U1 (sign-in half) and the company switch: sign-in lands each role on its home, the guard keeps
// employees out of HR screens and sends a signed-out visitor back where they wanted to go.

test('HR signs in and lands on Today inside the shell', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await expect(page).toHaveURL(/\/today$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
  await expect(page.getByTestId('company-name')).toHaveText('Acme Inc')
  await expect(page.getByRole('link', { name: 'People' })).toBeVisible()
  await snap(page, 'today')
  await checkMobile(page, 'today')

  // At phone width the menu opens as a sheet and every nav link is reachable.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Open menu' }).click()
  const menu = page.getByRole('dialog')
  for (const name of ['Today', 'People', 'Rules', 'Setup']) {
    await expect(menu.getByRole('link', { name })).toBeVisible()
  }
  await checkMobile(page, 'today-menu')
})

test('an employee lands on My policies and cannot open HR screens', async ({ page }) => {
  await signIn(page, 'priya@acme.test')
  await expect(page).toHaveURL(/\/me$/)
  await expect(page.getByRole('heading', { level: 1, name: 'My policies' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'People' })).toHaveCount(0)

  await page.goto('/people')
  await expect(page).toHaveURL(/\/me$/)
  await expect(page.getByRole('heading', { level: 1, name: 'My policies' })).toBeVisible()
})

test('a wrong password says so and stays on sign-in', async ({ page }) => {
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill('hr@acme.test')
  await page.getByLabel('Password').fill('not-the-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('Email or password is wrong.')).toBeVisible()
  await expect(page).toHaveURL(/\/sign-in/)
  await snap(page, 'sign-in')
  await checkMobile(page, 'sign-in')
})

test('a signed-out visitor is sent to sign-in and returns to the page they asked for', async ({
  page,
}) => {
  await page.goto('/people')
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fpeople$/)
  await page.getByLabel('Email').fill('hr@acme.test')
  await page.getByLabel('Password').fill('foresight-demo')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/people$/)
  await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible()

  // Signed in, /sign-in goes home.
  await page.goto('/sign-in')
  await expect(page).toHaveURL(/\/today$/)
})

test('a two-company HR user switches company, then signs out', async ({ page }) => {
  await signIn(page, 'multi@acme.test')
  await expect(page.getByTestId('company-name')).toHaveText('Acme Inc')

  await page.getByRole('button', { name: /Switch company/ }).click()
  await page.getByRole('menuitem', { name: 'Globex' }).click()
  await expect(page.getByTestId('company-name')).toHaveText('Globex')
  await expect(page).toHaveURL(/\/today$/)

  const me = await apiAs(page).get('/api/me')
  expect(me.ok()).toBe(true)
  expect(await me.json()).toMatchObject({ company: { name: 'Globex' }, role: 'hr_admin' })

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
  const after = await apiAs(page).get('/api/me')
  expect(after.status()).toBe(401)
})

test('the design-system gallery renders every shared component', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/_gallery')
  await expect(page.getByRole('heading', { level: 1, name: 'Design system' })).toBeVisible()
  await expect(page.getByText('Needs a priority: these rules tie')).toBeVisible()
  await expect(page.getByText('This preview is out of date')).toBeVisible()
  await snap(page, 'gallery')
  await checkMobile(page, 'gallery')
})
