import { expect, test } from '@playwright/test'
import { checkMobile, signIn, snap } from './helpers.ts'

// Setup: the reference data HR keeps. Seed on 2026-12-06: Ethan Brooks is in Security champions,
// Priya Sharma (US/CA salaried) gets Semi-monthly, Pay schedule defaults to Monthly, and Slack is
// given by the "Everyone basics" rule. This spec creates and archives a department "Design";
// nothing else it touches is changed.

// Each case signs in and loads several lists; on a busy dev server that can pass a minute.
test.slow()

test('a new department appears, a second one with the same name is refused, archiving hides it', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/setup?tab=departments')
  await expect(page.getByRole('heading', { level: 1, name: 'Setup' })).toBeVisible()
  const table = page.getByRole('table', { name: 'Departments' })
  await expect(table.getByText('Engineering', { exact: true })).toBeVisible()

  const form = page.getByRole('form', { name: 'Add a department' })
  await form.getByLabel('Name').fill('Design')
  await form.getByRole('button', { name: 'Add' }).click()
  await expect(table.getByText('Design', { exact: true })).toBeVisible()
  await expect(form.getByLabel('Name')).toHaveValue('')

  await form.getByLabel('Name').fill('Design')
  await form.getByRole('button', { name: 'Add' }).click()
  const nameField = form.getByRole('group').filter({ has: page.getByLabel('Name') })
  await expect(nameField.getByText('That name or email is already in use.')).toBeVisible()
  await expect(form.getByLabel('Name')).toHaveAttribute('aria-invalid', 'true')
  await expect(table.getByText('Design', { exact: true })).toHaveCount(1)
  await snap(page, 'setup-departments')
  await checkMobile(page, 'setup-departments')

  await form.getByLabel('Name').fill('')
  await table.getByRole('button', { name: 'Archive Design' }).click()
  const dialog = page.getByRole('dialog', { name: 'Archive Design?' })
  await dialog.getByRole('button', { name: 'Archive', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(table.getByText('Design', { exact: true })).toHaveCount(0)

  await page.getByLabel('Show archived').click()
  await expect(page).toHaveURL(/archived=1/)
  const archivedRow = table.getByRole('row').filter({ hasText: 'Design' })
  await expect(archivedRow.getByText('Archived')).toBeVisible()
  await expect(archivedRow.getByRole('button', { name: /Archive/ })).toHaveCount(0)
})

test('Groups: Security champions lists Ethan Brooks', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/setup?tab=groups')
  await page.getByRole('button', { name: 'Members of Security champions' }).first().click()
  const sheet = page.getByRole('dialog', { name: 'Security champions' })
  const members = sheet.getByRole('list', { name: 'Members' })
  await expect(members.getByRole('link', { name: /Ethan Brooks/ })).toBeVisible()
  await expect(members.getByText('from 1 Mar 2025')).toBeVisible()
  await expect(sheet.getByRole('form', { name: 'Add member' })).toBeVisible()
  await snap(page, 'setup-group-members')
  await checkMobile(page, 'setup-group-members')
})

test('Policies: "Who has it" for Semi-monthly lists Priya Sharma', async ({ page }) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/setup?tab=policies')
  const pay = page.getByRole('region', { name: 'Pay schedule' })
  await expect(pay.getByText('One per person')).toBeVisible()
  await expect(
    page.getByRole('region', { name: 'App access' }).getByText('Any number'),
  ).toBeVisible()
  await snap(page, 'setup-policies')
  await checkMobile(page, 'setup-policies')

  await pay.getByRole('button', { name: 'Who has Semi-monthly' }).click()
  const sheet = page.getByRole('dialog', { name: 'Who has Semi-monthly' })
  await expect(sheet.getByRole('link', { name: /Priya Sharma/ })).toBeVisible()
  await snap(page, 'setup-policy-holders')
})

test('Policies: archiving a policy a rule still uses is refused in plain words', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/setup?tab=policies')
  await page
    .getByRole('region', { name: 'App access' })
    .getByRole('button', { name: 'Archive Slack' })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Archive Slack?' })
  await dialog.getByRole('button', { name: 'Archive', exact: true }).click()
  await expect(
    dialog.getByText('This policy is still used by a rule, an HR setting or a company default.', {
      exact: false,
    }),
  ).toBeVisible()
  await expect(dialog.getByText(/^Reference: /)).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(
    page.getByRole('region', { name: 'App access' }).getByRole('listitem', { name: 'Slack' }),
  ).not.toContainText('Archived')
})

test('Company defaults: Pay schedule falls back to Monthly; Any number categories have none', async ({
  page,
}) => {
  await signIn(page, 'hr@acme.test')
  await page.goto('/setup?tab=defaults')
  const pay = page.getByRole('region', { name: 'Pay schedule' })
  const today = pay.getByTestId('default-row').filter({ hasText: 'In use today' })
  await expect(today).toContainText('Monthly (default)')
  await expect(page.getByRole('region', { name: 'Holiday calendar' })).toContainText(
    'No company default',
  )
  await expect(page.getByRole('region', { name: 'App access' })).toHaveCount(0)

  await pay.getByRole('button', { name: 'Change default for Pay schedule' }).click()
  await expect(pay.getByRole('form', { name: 'Change the Pay schedule default' })).toBeVisible()
  await expect(pay.getByLabel('From')).toHaveValue('2026-12-06')
  await snap(page, 'setup-defaults')
  await checkMobile(page, 'setup-defaults')
  await pay.getByRole('button', { name: 'Cancel' }).click()
})
