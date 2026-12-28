// The simple mode against the e2e server (docs/web.md, "Simple mode and Advanced mode"). The seed
// is an install already in use, so it runs in Advanced mode (SEEDED_SETTINGS); each test here takes
// the setting back to its default, off, which is what a new install's store holds, and the seed's
// settings are put back after. A new install opens simple: the column shows Sessions, To do, the
// Inbox, Usage, Search and Settings, and Everything is offered nowhere; a hidden page opened by its
// address still works, with one line and the switch; the switch shows every page; a phone is
// simple whatever the setting, while a narrow desktop window follows it.
import { type APIRequestContext, devices, expect, type Page, test } from '@playwright/test';
import type { SettingsResponse } from '../../src/shared/types.ts';
import { column } from './column.ts';
import { SEEDED_SETTINGS } from './fixture.ts';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

/** The setting as a new install's store has it: no row, so its default, off. */
async function freshInstall(request: APIRequestContext) {
  const res = await request.post('/api/settings/reset', { data: { keys: ['advancedMode'] } });
  expect(res.ok()).toBe(true);
}

async function installSetting(request: APIRequestContext): Promise<boolean | undefined> {
  const res = await request.get('/api/settings');
  return ((await res.json()) as SettingsResponse).settings.advancedMode;
}

test.beforeEach(async ({ request }) => {
  await freshInstall(request);
});

test.afterEach(async ({ request }) => {
  const res = await request.patch('/api/settings', { data: SEEDED_SETTINGS });
  expect(res.ok()).toBe(true);
});

const icon = (page: Page, name: string) => column(page).locator(`[data-column-icon="${name}"]`);

/**
 * Whether the column offers a page: its icon in a row, or an entry in one of the More menus that
 * take what a row has no room for (at 1440 px in Advanced mode, Projects among them).
 */
async function offered(page: Page, name: string): Promise<boolean> {
  if ((await icon(page, name).count()) > 0) return true;
  const path = name === 'board' ? '/everything' : `/${name}`;
  const mores = column(page).getByRole('button', { name: 'More pages', exact: true });
  for (let i = 0; i < (await mores.count()); i++) {
    await mores.nth(i).click();
    const list = page.getByRole('list', { name: 'More pages' });
    await expect(list).toBeVisible();
    const found = (await list.locator(`a[href="${path}"]`).count()) > 0;
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    if (found) return true;
  }
  return false;
}

/** The simple mode's pages in the column, and those it hides. */
const SIMPLE_PAGES = ['sessions', 'todo', 'inbox', 'usage', 'search', 'guide', 'settings'];
const HIDDEN_PAGES = [
  'board',
  'days',
  'projects',
  'skills',
  'routines',
  'improvements',
  'calendar',
  'master',
  'data',
  'storage',
  'trash',
];

test('a new install opens simple: the column’s pages, and Everything offered nowhere', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page).toHaveURL(/\/sessions/);
  for (const name of SIMPLE_PAGES) await expect(icon(page, name)).toHaveCount(1);
  for (const name of HIDDEN_PAGES) await expect(icon(page, name)).toHaveCount(0);
  // The foot's switch says the mode: off.
  const toggle = column(page).locator('[data-mode-switch]');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  // The first screen names no page this mode hides.
  const list = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
  await expect(list).toContainText('Sessions you start or resume show here');
  await expect(list).not.toContainText(/board|Everything/);

  // The palette: no Everything, but the switch.
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog');
  await palette.getByRole('combobox').fill('Everything');
  await expect(palette.getByRole('option', { name: 'Everything', exact: true })).toHaveCount(0);
  await palette.getByRole('combobox').fill('Advanced mode');
  await expect(palette.getByRole('option', { name: /Turn on Advanced mode/ })).toBeVisible();
  await page.keyboard.press('Escape');

  // g b, the way to Everything, does nothing here.
  await page.keyboard.press('g');
  await page.keyboard.press('b');
  await expect(page).not.toHaveURL(/\/everything/);

  // Settings: the Mode group first, the groups a newcomer needs, not the rest.
  await page.goto('/settings');
  const main = page.getByRole('main');
  const group = (name: string) => main.getByRole('heading', { level: 2, name, exact: true });
  await expect(group('Mode')).toBeVisible();
  const index = page.getByRole('navigation', { name: 'Groups of settings' });
  for (const name of ['Mode', 'Appearance', 'Sessions', 'Inbox']) {
    await expect(index.getByRole('link', { name, exact: true })).toBeVisible();
  }
  for (const name of ['Terminal', 'Layout', 'Everything', 'Usage', 'Scheduling']) {
    await expect(index.getByRole('link', { name, exact: true })).toHaveCount(0);
  }
  await index.getByRole('link', { name: 'Appearance', exact: true }).click();
  // How times and dates are written is a look, so a newcomer finds it too.
  const look = main.getByRole('region', { name: 'Appearance', exact: true });
  for (const label of ['Clock', 'Date format']) {
    await expect(look.getByText(label, { exact: true })).toBeVisible();
  }
});

test('a hidden page opened by its address works, with one line and the switch', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/days');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const line = page.locator('[data-hidden-page]');
  await expect(line).toContainText('This page is part of Advanced mode.');
  await line.getByRole('button', { name: 'Turn on Advanced mode' }).click();
  await expect(line).toHaveCount(0);
  // Every page shows now, in this browser: the install's setting is unchanged.
  await expect.poll(() => offered(page, 'board')).toBe(true);
  for (const name of HIDDEN_PAGES) expect(await offered(page, name), name).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('vitrine.mode'))).toBe('advanced');
  expect(await installSetting(page.request)).toBe(false);
});

test('the Master page opened by its address opens at its top, its line under the header and in reach', async ({
  page,
}) => {
  const line = page.locator('[data-hidden-page]');
  for (const size of [
    { width: 393, height: 852 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(size);
    await page.goto('/master');
    await expect(line).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // As tall as the window with the line counted: nothing to scroll past it.
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
        ),
      )
      .toBeLessThanOrEqual(1);
    const header = await page.locator('header').first().boundingBox();
    const at = await line.boundingBox();
    expect(at?.y ?? 0).toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0) - 1);
  }
  await line.getByRole('button', { name: 'Turn on Advanced mode' }).click();
  await expect(line).toHaveCount(0);
});

test('Settings, Sessions: what a newcomer looks for, the rest behind More in Advanced mode and in the search', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?group=sessions');
  const group = page.locator('#settings-sessions');
  const row = (key: string) => group.locator(`[data-setting~="${key}"]`);
  await expect(row('sessionDefaultView')).toBeVisible();
  await expect(row('sessionNotifications')).toBeVisible();
  await expect(row('sessionSleepAfterHours')).toBeVisible();
  await expect(row('voiceLanguages')).toHaveCount(0);
  const height = (await group.boundingBox())?.height ?? 0;
  expect(height).toBeLessThan(900);

  // The search finds a setting left out, in the simple mode.
  const search = page.getByRole('main').getByRole('searchbox');
  await search.fill('Voice languages');
  await expect(row('voiceLanguages')).toBeVisible();
  await search.fill('');

  const more = group.locator('[data-more-settings]');
  await expect(more).toContainText('More in Advanced mode');
  await expect(more).toContainText('Voice');
  await more.getByRole('button', { name: 'Turn on Advanced mode' }).click();
  await expect(row('voiceLanguages')).toBeVisible();
  await expect(more).toHaveCount(0);
  await expect(group.getByRole('heading', { level: 2, name: 'Sessions' })).toBeFocused();
});

test('Settings’ search names the group only Advanced mode has, and shows it once that is on', async ({
  page,
}) => {
  await page.goto('/settings');
  const main = page.getByRole('main');
  const search = main.getByRole('searchbox');
  await search.fill('github');
  const line = main.locator('[data-hidden-matches]');
  await expect(line).toContainText('Found in Advanced mode: ');
  await expect(line).toContainText('Pull requests and tickets');
  await expect(main.getByText('No setting matches')).toHaveCount(0);
  // The column of the groups, empty now, does not go to the search.
  await page.setViewportSize({ width: 1440, height: 900 });
  expect((await search.boundingBox())?.width).toBeGreaterThan(300);
  await search.fill('zzz nothing');
  await expect(main.getByText('No setting matches “zzz nothing”.')).toBeVisible();
  await expect(line).toHaveCount(0);
  await search.fill('github');
  await line.getByRole('button', { name: 'Turn on Advanced mode' }).click();
  await expect(
    main.getByRole('heading', { level: 2, name: 'Pull requests and tickets', exact: true }),
  ).toBeVisible();
  await expect(line).toHaveCount(0);
  await expect(search).toBeFocused();
});

test('the switch: the column’s foot for this browser, Settings for the install', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sessions');
  const toggle = column(page).locator('[data-mode-switch]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => offered(page, 'board')).toBe(true);
  // Back again: the browser's choice matches the install's and is dropped.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(icon(page, 'board')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('vitrine.mode'))).toBeNull();

  // Settings' switch is the install's: kept by the server, still on after a reload.
  await page.goto('/settings');
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
  );
  await page.getByRole('main').getByRole('switch', { name: 'Advanced mode', exact: true }).click();
  await saved;
  expect(await installSetting(page.request)).toBe(true);
  await page.reload();
  await expect.poll(() => offered(page, 'board')).toBe(true);
  await expect(
    page
      .getByRole('navigation', { name: 'Groups of settings' })
      .getByRole('link', { name: 'Terminal', exact: true }),
  ).toBeVisible();
});

test('a phone at 390 px is simple whatever the setting; a narrow desktop window follows it', async ({
  browser,
  page,
  request,
}) => {
  const on = await request.patch('/api/settings', { data: { advancedMode: true } });
  expect(on.ok()).toBe(true);

  // A desktop window made narrow is no phone: Advanced mode, no line on a page it would hide.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/days');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[data-hidden-page]')).toHaveCount(0);

  // A phone: a touch pointer without hover, and an agent string that names a phone.
  const phone = await browser.newContext({
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    baseURL: test.info().project.use.baseURL,
  });
  try {
    const tab = await phone.newPage();
    // As on a new install: nothing waits on the owner yet.
    await tab.route(/\/api\/todo(\?|$)/, async (route) => {
      const response = await wholeAnswer(route);
      await route.fulfill({
        response,
        json: { ...(await response.json()), items: [], dialogs: [] },
      });
    });
    await tab.goto('/');
    await expect(tab).toHaveURL(/\/sessions/);
    // No session yet: the first screen's title, its line and the way to the guide stand in the list.
    const list = tab.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    await expect(list.getByText('No session runs in Vitrine yet')).toBeVisible();
    await expect(list.getByText('Start Claude Code in a folder of yours')).toBeVisible();
    await expect(
      list.getByRole('link', { name: 'New to Vitrine? Read Start here in the guide' }),
    ).toBeVisible();
    await expect(list.getByRole('button', { name: 'New session' })).toHaveCount(1);
    await tab.goto('/days');
    const line = tab.locator('[data-hidden-page]');
    await expect(line).toContainText('This page is part of Advanced mode.');
    await expect(line).toContainText('A phone always shows the simple view.');
    await expect(line.getByRole('button')).toHaveCount(0);
    // The bar and its More sheet (the phone's column) list the simple pages only, and no switch.
    await expect(tab.locator('[data-bar-entry="sessions"]')).toBeVisible();
    await tab.locator('[data-bar-entry="more"]').click();
    const more = tab.locator('[data-phone-more]');
    await expect(more.locator('[data-more-entry="usage"]')).toBeVisible();
    await expect(more.locator('[data-more-entry="board"]')).toHaveCount(0);
    await expect(tab.locator('[data-mode-switch]')).toHaveCount(0);
  } finally {
    await phone.close();
  }
});
