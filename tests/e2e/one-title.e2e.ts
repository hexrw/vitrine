// One title per session (docs/web.md, "One title"): the server sends the title given to a session
// Vitrine runs beside Claude Code's (tests/given-titles.test.ts); here the pages draw it. The
// seeded checkout session's answers carry a given title, as they would were it run in Vitrine
// under one, and the board's card, the sidebar's Needs you, the palette, its session page and To
// do all name it by that title, never by Claude Code's.
import { expect, type Page, test } from '@playwright/test';
import { SESSIONS } from './fixture.ts';

const GIVEN = 'Gift message, as named by hand';
const ID = SESSIONS.checkout.id;

/** The server's answers, with the checkout session's given title in them. */
async function withGivenTitle(page: Page) {
  const give = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(give);
    if (!value || typeof value !== 'object') return value;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = give(v);
    if (out.id === ID && 'name' in out) out.givenTitle = GIVEN;
    return out;
  };
  for (const path of ['**/api/sessions', `**/api/sessions/${ID}`, '**/api/todo?*']) {
    await page.route(path, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: give(await res.json()) });
    });
  }
}

test('a session given a title is named by it on the board, the sidebar, the palette, its page and To do', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await withGivenTitle(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/?group=sessions');
  const card = page.locator(`main a[data-entry="s:${ID}"]`);
  await expect(card).toContainText(GIVEN);
  await expect(card).not.toContainText(SESSIONS.checkout.name);
  // It waits on the owner: the sidebar's Needs you names it the same.
  const sidebar = page.locator('[data-sidebar="sidebar"]').first();
  await expect(sidebar.getByText(GIVEN)).toBeVisible();
  await expect(sidebar.getByText(SESSIONS.checkout.name)).toHaveCount(0);

  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+k`);
  const palette = page.getByRole('dialog');
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.type('as named by hand');
  await expect(palette.getByRole('option', { name: new RegExp(GIVEN) })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto(`/s/${ID}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(GIVEN);

  await page.goto('/todo');
  await expect(page.getByRole('main').getByText(GIVEN).first()).toBeVisible();
  await expect(page.getByRole('main').getByText(SESSIONS.checkout.name)).toHaveCount(0);
  expect(problems).toEqual([]);
});
