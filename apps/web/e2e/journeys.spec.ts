import { expect, type Page, test } from '@playwright/test';

async function login(page: Page, who: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(`${who}@routesphere.dev`);
  await page.getByLabel('Password').fill('Demo@12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('dispatcher creates a shipment end to end', async ({ page }) => {
  await login(page, 'dispatcher');
  await expect(page.getByRole('heading', { name: /Good (morning|afternoon)/ })).toBeVisible();
  await page.getByRole('link', { name: 'New shipment' }).first().click();
  await page.getByRole('button', { name: 'Create shipment' }).click();
  await expect(page.getByText(/Describe the contents/)).toBeVisible(); // client validation first
  await page.getByLabel('Customer').selectOption({ label: 'Meera Textiles' });
  await page.getByLabel('Contents').fill('E2E test cartons');
  await page.getByLabel('Weight (kg)').fill('42');
  await page.locator('#stops\\.0\\.address').fill('Industrial Area, Chandigarh');
  await page.locator('#stops\\.1\\.address').fill('Sector 22 Market');
  await page.getByRole('button', { name: 'Create shipment' }).click();
  await expect(page.getByRole('heading', { name: /^RS/ })).toBeVisible();
  await expect(page.getByText('E2E test cartons')).toBeVisible();
  await expect(page.getByText('Created', { exact: true }).first()).toBeVisible();
});

test('customer sees only customer navigation and cannot open dispatch data', async ({ page }) => {
  await login(page, 'customer');
  await expect(page.getByRole('heading', { name: 'Track a shipment' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Dispatch' })).toHaveCount(0);
  await page.goto('/dispatch');
  await expect(page.getByText('You do not have permission for this action').first()).toBeVisible();
});

test('driver sees the active trip', async ({ page }) => {
  await login(page, 'driver');
  await expect(page.getByRole('heading', { name: 'My tasks' })).toBeVisible();
  await expect(page.getByText(/Trip on/)).toBeVisible();
});

test('AI copilot answers with grounded sources', async ({ page }) => {
  await login(page, 'dispatcher');
  await page.getByRole('link', { name: 'AI copilot' }).click();
  await page.getByRole('button', { name: 'Which shipments are delayed and why?', exact: true }).click();
  await expect(page.getByText('Grounded')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/source/).first()).toBeVisible();
});
