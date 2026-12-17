import { expect, test } from '@playwright/test';

// Captures documentation evidence when SCREENSHOTS=1. Map tiles need internet access to OpenStreetMap.
test.skip(!process.env.SCREENSHOTS, 'screenshots only on demand');
const pages: [string, string, string][] = [
  ['dispatcher', '/dashboard', 'dashboard'], ['dispatcher', '/shipments', 'shipments'], ['dispatcher', '/dispatch', 'dispatch'], ['dispatcher', '/routes', 'routes'],
  ['dispatcher', '/tracking', 'tracking'], ['dispatcher', '/assistant', 'assistant'], ['dispatcher', '/agents', 'agents'], ['admin', '/analytics', 'analytics'],
  ['admin', '/incidents', 'incidents'], ['admin', '/settings', 'settings'], ['admin', '/admin/users', 'users'], ['admin', '/fleet', 'fleet'], ['admin', '/maintenance', 'maintenance'],
  ['warehouse', '/warehouse', 'warehouse'], ['driver', '/tasks', 'driver-tasks'], ['customer', '/track', 'customer-track'],
];
for (const [who, path, name] of pages) {
  test(`screenshot ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await page.getByLabel('Email').fill(`${who}@routesphere.dev`);
    await page.getByLabel('Password').fill('Demo@12345');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(800);
    if (name === 'agents') { await page.getByRole('button', { name: 'Run agent' }).click(); await page.getByText('Proposed action').or(page.getByText('Escalated')).first().waitFor(); }
    if (name === 'assistant') { await page.getByRole('button', { name: 'Which shipments are delayed and why?', exact: true }).click(); await page.getByText(/source/).first().waitFor(); }
    await page.screenshot({ path: `../../docs/screenshots/${name}.png`, fullPage: false });
  });
}
