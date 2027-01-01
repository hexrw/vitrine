// One title per session (docs/web.md, "One title"): the server sends the title given to a session
// Vitrine runs beside Claude Code's (tests/given-titles.test.ts); here the pages draw it. The
// seeded checkout session's answers carry a given title, as they would were it run in Vitrine
// under one, and the board's card, the palette, its session page and To
// do all name it by that title, never by Claude Code's. Then Rename on a session's own page, by
// mouse and by keys, for a session only on the board and one Vitrine runs: the page, the board and
// the Sessions list say the new name, and an empty one brings back the automatic title.
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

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
      // Unchanged since the page last asked (web/src/api/client.ts): an answer with no body, and the
      // page goes on with the one it was given here.
      if (res.status() === 304) return route.fulfill({ response: res });
      await route.fulfill({ response: res, json: give(await res.json()) });
    });
  }
}

test('a session given a title is named by it on the board, the palette, its page and To do', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await withGivenTitle(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/everything?group=sessions');
  const card = page.locator(`main a[data-entry="s:${ID}"]`);
  await expect(card).toContainText(GIVEN);
  await expect(card).not.toContainText(SESSIONS.checkout.name);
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

test('renamed on its page by mouse and by keys: the page, the board and the Sessions list say it', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await page.setViewportSize({ width: 1440, height: 900 });
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  const { search } = SESSIONS;
  const heading = page.getByRole('heading', { level: 1 });
  const button = page.getByRole('button', { name: 'Rename', exact: true });
  const field = page.getByRole('textbox', { name: 'Rename' });
  const restore = (id: string) =>
    page.request.put(`/api/sessions/${id}/title`, { data: { title: null } });

  try {
    // A session only on the board, opened from its card.
    await page.goto('/everything?group=sessions');
    const card = page.locator(`main a[data-entry="s:${search.id}"]`);
    await card.click();
    await expect(heading).toContainText(search.name);

    // By mouse: the button beside the title. The field says what an empty name brings back.
    await button.click();
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute('placeholder', search.name);
    await field.fill('Search, renamed by mouse');
    await field.press('Enter');
    await expect(heading).toContainText('Search, renamed by mouse');
    await expect(button).toBeFocused();

    // By keys: R opens it with the name chosen; Esc puts it back, Enter saves.
    await page.keyboard.press('r');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Search, renamed by mouse');
    await page.keyboard.type('Never saved');
    await page.keyboard.press('Escape');
    await expect(heading).toContainText('Search, renamed by mouse');
    await page.keyboard.press('r');
    await page.keyboard.type('Search, renamed by keys');
    await page.keyboard.press('Enter');
    await expect(heading).toContainText('Search, renamed by keys');

    // The board, without a reload.
    await page.keyboard.press('u');
    await expect(card).toContainText('Search, renamed by keys');
    await expect(card).not.toContainText(search.name);

    // The palette offers Rename while the page shows; emptied, Claude Code's title comes back.
    await card.click();
    await expect(heading).toContainText('Search, renamed by keys');
    await page.keyboard.press(`${mod}+k`);
    const palette = page.getByRole('dialog');
    await expect(palette.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('rename');
    const offered = palette.locator('[cmdk-group]', {
      has: page.locator('[cmdk-group-heading]', { hasText: 'Search, renamed by keys' }),
    });
    await offered.getByRole('option', { name: /^Rename/ }).click();
    await expect(field).toBeFocused();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await expect(heading).toContainText(search.name);
    await expect(heading).not.toContainText('renamed');
  } finally {
    await restore(search.id);
  }

  // A session Vitrine runs, renamed from its page's menu: the Sessions list names it so.
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  const claudeId = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === session.id)?.claudeSessionId ?? null;
  await expect.poll(claudeId).not.toBeNull();
  const sid = (await claudeId()) ?? '';
  await expect
    .poll(async () => (await page.request.get(`/api/sessions/${sid}`)).status())
    .toBe(200);
  try {
    await page.goto(`/s/${sid}`);
    await page.getByRole('button', { name: 'More for this session' }).click();
    const onPage = page.getByRole('menuitem', { name: 'Rename' });
    await expect(onPage).toHaveAttribute('aria-keyshortcuts', 'r');
    await onPage.click();
    await expect(field).toBeFocused();
    await page.keyboard.type('Hosted, renamed on its page');
    await page.keyboard.press('Enter');
    await expect(heading).toContainText('Hosted, renamed on its page');

    // Sessions, without a reload: its row, then its bar once it is open.
    await page.keyboard.press('g');
    await page.keyboard.press('c');
    const row = page.locator(`[data-session-row="${session.id}"]`);
    await expect(row).toContainText('Hosted, renamed on its page');
    await row.getByRole('link').first().click();
    const barTitle = page.locator('[data-terminal-title]');
    await expect(barTitle).toHaveText('Hosted, renamed on its page');

    // The bar's menu has Rename, with its key.
    await page
      .locator('[data-terminal-bar]')
      .getByRole('button', { name: 'Hosted, renamed on its page: more' })
      .click();
    const entry = page.getByRole('menuitem', { name: 'Rename' });
    await expect(entry).toHaveAttribute('aria-keyshortcuts', 'r');
    await entry.click();
    await expect(field).toBeFocused();
    await page.keyboard.type('Hosted, renamed in the bar');
    await page.keyboard.press('Enter');
    await expect(barTitle).toHaveText('Hosted, renamed in the bar');
    await expect(row).toContainText('Hosted, renamed in the bar');

    // R on its row renames it there; emptied, the automatic title again.
    await row.getByRole('link').first().focus();
    await page.keyboard.press('r');
    await expect(row.getByRole('textbox', { name: 'Rename' })).toBeFocused();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await expect(row).not.toContainText('Hosted, renamed');
    await expect(barTitle).not.toContainText('Hosted, renamed');
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
  expect(problems).toEqual([]);
});
