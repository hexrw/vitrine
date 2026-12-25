// Composio's apps in Settings (docs/composio.md, "Apps"), against the e2e server's fake Composio
// (tests/composio-stub.ts, VITRINE_COMPOSIO_API): the key saved, Connect an app through the tab the
// click reserved, the fake's sign-in page allowed, the page's poll saying connected, Mode, a
// toolkit Vitrine keeps as its own refused, Remove. The spec ends with Composio off and no key, as
// the store starts.
import { expect, test } from '@playwright/test';
import { COMPOSIO_KEY } from './fixture.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

test.afterEach(async ({ page }) => {
  await page.request.patch('/api/settings', { data: { composio: false } });
});

test('composio apps: connect through the reserved tab, change the mode, remove', async ({
  page,
}) => {
  test.setTimeout(90_000);
  expect((await page.request.patch('/api/settings', { data: { composio: true } })).ok()).toBe(true);
  await page.goto('/settings?q=Composio');
  const entry = page.locator('#composio');
  await entry.getByLabel('Project API key').fill(COMPOSIO_KEY);
  await entry.getByRole('button', { name: 'Save', exact: true }).click();
  const apps = page.locator('[data-composio-apps]');
  await expect(apps).toContainText('No app is connected yet.');

  // A toolkit Vitrine keeps as its own is listed but refused, and opens no tab.
  await apps.getByRole('button', { name: 'Connect an app' }).click();
  const connect = page.getByRole('dialog', { name: 'Connect an app' });
  await connect.getByPlaceholder('Search Composio’s apps').fill('github');
  const github = connect.locator('[data-toolkit="github"]');
  await expect(github).toContainText('Vitrine’s own connection');
  await github.click();
  await expect(connect).toContainText('Settings, Connections');

  // Gmail: the tab opens on the click, then goes to the fake's sign-in page; Allow finishes it.
  await connect.getByPlaceholder('Search Composio’s apps').fill('gmail');
  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    connect.locator('[data-toolkit="gmail"]').click(),
  ]);
  await tab.waitForURL(/\/link\/lk_/);
  await tab.getByRole('button', { name: 'Allow' }).click();
  await expect(tab.getByText('Signed in.')).toBeVisible();
  await tab.close();
  await expect(page.locator('[data-composio-signin="connected"]')).toContainText(
    'Gmail is connected',
    { timeout: 15_000 },
  );
  await page.getByRole('button', { name: 'Done' }).click();

  const row = apps.locator('[data-composio-app="gmail"]');
  await expect(row).toHaveAttribute('data-state', 'active');
  await expect(row).toContainText('agents@example.com');
  await expect(row).toContainText('All projects · Read only');

  // Mode: all tools, said with what it lets a session do.
  await row.getByRole('button', { name: 'Mode…' }).click();
  const mode = page.getByRole('dialog', { name: 'What Gmail may do' });
  await mode.getByText('All tools', { exact: true }).click();
  await expect(mode).toContainText('send, delete and change settings');
  await mode.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row).toContainText('All projects · All tools');

  // Remove: the confirmation says what happens at Composio and links Google's own page.
  await row.getByRole('button', { name: 'Remove…' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Remove Gmail?' });
  await expect(ask).toContainText('revoke');
  await expect(ask.getByRole('link', { name: 'Google’s list of connected apps' })).toBeVisible();
  await ask.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(apps).toContainText('No app is connected yet.');

  // The key goes, as the store started.
  await entry.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(entry.getByLabel('Project API key')).toBeVisible();
});
