// The session daemon's restart at a quiet moment on the Settings page (docs/sessions.md). The seeded
// server's daemon is run by no service, so asking for real is refused, in words; what the page shows
// of one that waits is answered here in the server's place, and nothing is restarted.
import { expect, test } from '@playwright/test';
import type { DaemonRestartResponse } from '../../src/shared/types.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const DAEMON = '**/api/session-daemon';
const RESTART = '**/api/session-daemon/restart';

test('a daemon no service runs is not restarted, and the page says why', async ({ page }) => {
  await page.goto('/settings?q=Restart+the+session+daemon');
  const row = page.getByRole('main').locator('[data-session-daemon]');
  await expect(row).toContainText('It runs');
  const refused = page.waitForResponse(
    (r) => r.url().endsWith('/api/session-daemon/restart') && r.status() === 409,
  );
  await page.getByRole('button', { name: 'When nothing works', exact: true }).click();
  await refused;
  await expect(page.getByText('The restart could not be changed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel restart', exact: true })).toHaveCount(0);
});

test('one that waits says for what, and is called off, also on a phone', async ({ page }) => {
  const now = Date.now();
  let waits = false;
  let asked: unknown = null;
  const answer = (): DaemonRestartResponse => ({
    daemon: { startedAt: now - 3_600_000, older: true, lacks: ['sdk-files'] },
    request: waits
      ? {
          id: 'r1',
          by: 'owner',
          sessionId: null,
          title: null,
          askedAt: now,
          until: now + 12 * 3_600_000,
        }
      : null,
    state: waits ? 'waits' : null,
    waits: waits ? [{ why: 'working', count: 2, names: ['Shop', 'Docs'] }] : [],
    last: null,
  });
  await page.route(DAEMON, (route) => route.fulfill({ json: answer() }));
  await page.route(RESTART, (route) => {
    waits = route.request().method() === 'POST';
    if (waits) asked = route.request().postDataJSON();
    return route.fulfill({ json: answer() });
  });
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/settings?q=Restart+the+session+daemon');
  const line = page.getByRole('main').locator('[data-session-daemon]');
  await expect(line).toHaveText('It runs an older version than the one installed.');

  await page.getByRole('combobox', { name: 'How long the restart may wait' }).click();
  await page.getByRole('option', { name: 'Within 12 hours', exact: true }).click();
  await page.getByRole('button', { name: 'When nothing works', exact: true }).click();
  await expect(line).toContainText('2 sessions are working (Shop, Docs)');
  expect(asked).toEqual({ byMs: 12 * 3_600_000 });
  // Nothing reaches past the phone's edge.
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBe(0);

  await page.getByRole('button', { name: 'Cancel restart', exact: true }).click();
  await expect(line).toHaveText('It runs an older version than the one installed.');
});
