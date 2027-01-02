// The owner's settings against the e2e server: appearance (theme, accent, density, text size)
// applied at once, before first paint after a reload and in another tab without one, and kept
// while an older read is answered; the contrast of text on every accent in both themes, by
// computed colours; a terminal's font size
// changing while it is open; the sidebar's pages reordered from the keyboard and hidden; the
// start page; the search; a setting and a group reset; every group of the registry, the
// helper's with its owner-only settings; the page at 390 px. Every test starts and
// ends with every setting at its default, so the specs after this one see the seeded store.
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { SETTING_GROUPS, SETTINGS } from '../../src/shared/settings-registry.ts';
import { SDK_OFF } from '../../src/shared/start-options.ts';
import type {
  HostedSessionResponse,
  KeepAwakeResponse,
  MachineResponse,
  ProjectsResponse,
  SettingsResponse,
} from '../../src/shared/types.ts';
import { SEEDED_SETTINGS } from './fixture.ts';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

const baseURL = () => String(test.info().project.use.baseURL);

/** Every setting back to the seed's: its default, or what the seed set (fixture.ts). */
const resetAll = async (request: APIRequestContext) => {
  const res = await request.post('/api/settings/reset', { data: {} });
  expect(res.ok()).toBe(true);
  const seeded = await request.patch('/api/settings', { data: SEEDED_SETTINGS });
  expect(seeded.ok()).toBe(true);
};

const patch = async (request: APIRequestContext, data: Record<string, unknown>) => {
  const res = await request.patch('/api/settings', { data });
  expect(res.ok()).toBe(true);
};

/** Picks a choice on the Settings page and waits for the server to keep it. */
async function choose(page: Page, setting: string, option: string) {
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
  );
  await page
    .getByRole('main')
    .getByRole('radiogroup', { name: setting, exact: true })
    .getByRole('radio', { name: option, exact: true })
    .click();
  await saved;
}

/** What the root says of the look now. */
const look = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    const style = getComputedStyle(root);
    return {
      dark: root.classList.contains('dark'),
      accent: root.getAttribute('data-accent'),
      primary: style.getPropertyValue('--primary').trim(),
      rootFont: style.fontSize,
      bodyFont: getComputedStyle(document.body).fontSize,
      background: getComputedStyle(document.body).backgroundColor,
    };
  });

/** The height of the sidebar's first page icon, in px. */
const rowHeight = (page: Page) =>
  page.evaluate(
    () => document.querySelector('[data-column-icon]')?.getBoundingClientRect().height ?? 0,
  );

let problems: string[] = [];
test.beforeEach(async ({ page, request }) => {
  problems = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
  });
  await resetAll(request);
});
test.afterEach(async ({ request }) => {
  await resetAll(request);
  expect(problems).toEqual([]);
});

test('appearance: at once, after a reload before first paint, and in another tab', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?group=appearance');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const before = await look(page);
  const comfortable = await rowHeight(page);
  expect(before).toMatchObject({ accent: 'blue', rootFont: '16px', bodyFont: '13px' });

  // Another browser, open on the board: it hears of each change without a reload.
  const other = await browser.newContext({ baseURL: baseURL() });
  const tab = await other.newPage();
  await tab.goto('/everything');
  await expect(tab.locator('[data-slot="sidebar-content"]')).toBeVisible();

  await choose(page, 'Theme', 'Dark');
  await choose(page, 'Accent', 'Pink');
  await choose(page, 'Density', 'Compact');
  await choose(page, 'Text size', 'Largest');
  const after = await look(page);
  expect(after).toMatchObject({
    dark: true,
    accent: 'pink',
    // A filled button is ink whatever the accent.
    primary: '#f0f0f3',
    rootFont: '20px',
    bodyFont: '16.25px',
    background: 'rgb(28, 28, 30)',
  });
  // The rail's first page: 44 px; the larger text grows it, and Compact leaves the rail as it is.
  expect(comfortable).toBe(44);
  await expect.poll(() => rowHeight(page)).toBeCloseTo(44 * 1.25, 0);

  // The other tab asks for the first change at once and for those right after it in one round, up
  // to ten seconds later (change-rounds.ts, ROUND_MS): the last of the four may take all of that.
  await expect
    .poll(() => look(tab), { timeout: 15_000 })
    .toMatchObject({
      dark: true,
      accent: 'pink',
      rootFont: '20px',
    });
  await other.close();

  // A reload paints the kept look before the app's script runs: held here, it never does.
  const fresh = await page.context().newPage();
  let held = 0;
  await fresh.route(/\/assets\/index-[^/]+\.js$/, () => {
    held += 1; // never answered: the page stays as the HTML and the stylesheet paint it
  });
  await fresh.goto('/settings', { waitUntil: 'commit' });
  await expect.poll(() => held).toBe(1);
  await expect
    .poll(() => look(fresh))
    .toMatchObject({
      dark: true,
      accent: 'pink',
      rootFont: '20px',
      background: 'rgb(28, 28, 30)',
    });
  await fresh.close();

  // And the app keeps it after a full reload.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  expect(await look(page)).toMatchObject({ dark: true, accent: 'pink', rootFont: '20px' });

  // A setting back to its default; then the whole group, after a confirmation.
  await page.getByRole('button', { name: 'Reset Text size to Default' }).click();
  await expect.poll(() => look(page)).toMatchObject({ rootFont: '16px' });
  await page.getByRole('button', { name: 'Reset all Appearance settings' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm.getByText('Accent')).toBeVisible();
  await confirm.getByRole('button', { name: 'Reset all' }).click();
  await expect.poll(() => look(page)).toMatchObject({ dark: false, accent: 'blue' });
  await expect(page.getByRole('button', { name: 'Reset all Appearance settings' })).toHaveCount(0);
});

test('a change stays on the page while a read from before it is answered', async ({
  page,
  request,
}) => {
  await page.goto('/settings?group=appearance');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  let send = () => {};
  const sent = new Promise<void>((resolve) => {
    send = resolve;
  });
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() === 'PATCH') await sent;
    await route.continue();
  });
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH',
  );
  await page
    .getByRole('main')
    .getByRole('radiogroup', { name: 'Text size', exact: true })
    .getByRole('radio', { name: 'Largest', exact: true })
    .click();
  await expect.poll(() => look(page)).toMatchObject({ rootFont: '20px' });
  // Every size the page has from here on, also one of a moment.
  const sizes = await page.evaluateHandle(() => {
    const seen: string[] = [];
    new MutationObserver(() =>
      seen.push(getComputedStyle(document.documentElement).fontSize),
    ).observe(document.documentElement, { attributes: true });
    return seen;
  });
  // Another program's change has the page ask again while its own write is under way.
  const read = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'GET',
  );
  await patch(request, { accent: 'pink' });
  expect(((await (await read).json()) as SettingsResponse).settings.accent).toBe('pink');
  send();
  await saved;
  await expect.poll(() => look(page)).toMatchObject({ rootFont: '20px', accent: 'pink' });
  expect((await sizes.jsonValue()).filter((size) => size !== '20px')).toEqual([]);
});

test('text on every accent holds its contrast in light and dark, by computed colours', async ({
  page,
}) => {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const ratios = await page.evaluate(() => {
    const parse = (css: string): [number, number, number, number] => {
      const m = css.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
      return [m[0] ?? 0, m[1] ?? 0, m[2] ?? 0, m[3] ?? 1];
    };
    const over = (top: string, under: [number, number, number]): [number, number, number] => {
      const [r, g, b, a] = parse(top);
      return [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a)];
    };
    const lum = ([r, g, b]: [number, number, number]) => {
      const f = (v: number) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a: [number, number, number], b: [number, number, number]) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    const probe = document.createElement('div');
    probe.className = 'bg-card';
    probe.innerHTML =
      '<span data-p="button" class="bg-primary text-primary-foreground">A</span>' +
      '<span data-p="tint" class="bg-tint text-tint-ink">A</span>' +
      '<span data-p="link" class="text-link">A</span>';
    document.body.append(probe);
    const root = document.documentElement;
    const out: Record<string, number> = {};
    for (const dark of [false, true]) {
      root.classList.toggle('dark', dark);
      for (const accent of ['blue', 'teal', 'pink', 'graphite']) {
        root.setAttribute('data-accent', accent);
        const s = (p: string) =>
          getComputedStyle(probe.querySelector(`[data-p="${p}"]`) as Element);
        const card = parse(getComputedStyle(probe).backgroundColor).slice(0, 3) as [
          number,
          number,
          number,
        ];
        const page = parse(getComputedStyle(document.body).backgroundColor).slice(0, 3) as [
          number,
          number,
          number,
        ];
        const name = `${dark ? 'dark' : 'light'} ${accent}`;
        out[`${name} button`] = ratio(
          parse(s('button').color).slice(0, 3) as [number, number, number],
          over(s('button').backgroundColor, card),
        );
        out[`${name} chosen`] = ratio(
          parse(s('tint').color).slice(0, 3) as [number, number, number],
          over(s('tint').backgroundColor, card),
        );
        out[`${name} link on card`] = ratio(
          parse(s('link').color).slice(0, 3) as [number, number, number],
          card,
        );
        out[`${name} link on page`] = ratio(
          parse(s('link').color).slice(0, 3) as [number, number, number],
          page,
        );
      }
    }
    probe.remove();
    return out;
  });
  expect(Object.keys(ratios)).toHaveLength(32);
  for (const [what, value] of Object.entries(ratios)) {
    expect(value, what).toBeGreaterThanOrEqual(4.5);
  }
});

test('the terminal takes a new font size while open, keeping what it shows', async ({ page }) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const cwd = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!cwd) throw new Error('no shop folder');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd, title: 'Font check', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  try {
    await page.goto(`/sessions/${session.id}`);
    const rows = page.locator('.xterm-rows');
    await expect(rows).toContainText(/fake claude \S+ ready/, { timeout: 15_000 });
    const fontSize = () => rows.evaluate((el) => getComputedStyle(el).fontSize);
    expect(await fontSize()).toBe('13px');
    // Changed elsewhere (the command, another tab): this terminal follows, its screen kept.
    await patch(page.request, { terminalFontSize: 15 });
    await expect.poll(fontSize).toBe('15px');
    // And again right after: within the settings' own short round (2 s), not the lists' 10 s.
    await patch(page.request, { terminalFontSize: 17, terminalCursor: 'bar' });
    await expect.poll(fontSize, { timeout: 6000 }).toBe('17px');
    await expect(rows).toContainText(/fake claude \S+ ready/);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
});

test('the sidebar: a page moved from the keyboard and one hidden; the start page', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?group=layout');
  // The rail, by its icons' names: the main pages, in the owner's order once there is one.
  const pages = () =>
    page
      .locator('[data-slot="sidebar-header"] [data-column-icon]')
      .evaluateAll((icons) => icons.map((icon) => icon.getAttribute('aria-label') ?? ''));
  const firstThree = async () => (await pages()).slice(0, 3);
  await expect.poll(firstThree).toEqual(['Sessions', 'Map', 'To do']);

  // To do one place up, from the keyboard, on its handle.
  const handle = page.getByRole('button', { name: 'Move To do' });
  await handle.focus();
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
  );
  const frames = () =>
    page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
  // dnd-kit says each step in its live region; the drop waits until it has taken the move.
  const said = page.locator('[id^="DndLiveRegion"]').filter({ hasText: 'To do:' });
  await page.keyboard.press('Space');
  await expect(said).toContainText('place 3');
  await frames();
  await page.keyboard.press('ArrowUp');
  await expect(said).toContainText('To do: over place 2');
  await frames();
  await page.keyboard.press('Space');
  await saved;
  await expect.poll(firstThree).toEqual(['To do', 'Inbox', 'Sessions']);

  // Day by day hidden; Settings cannot be: it is not in the lists, it stays at the sidebar's foot.
  await page.getByRole('switch', { name: 'Show Day by day in the sidebar' }).click();
  await expect(
    page.locator('[data-slot="sidebar-header"]').getByRole('link', { name: 'Day by day' }),
  ).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Show Settings in the sidebar' })).toHaveCount(0);
  await expect(
    page.locator('[data-slot="sidebar-footer"]').getByRole('link', { name: 'Settings' }),
  ).toBeInViewport();

  // `/` opens the start page the owner chose.
  const kept = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && !!r.request().postData()?.includes('startPage'),
  );
  await choose(page, 'Opens on', 'To do');
  expect((await kept).ok()).toBe(true);
  const context = await browser.newContext({ baseURL: baseURL() });
  const fresh = await context.newPage();
  await fresh.goto('/');
  await expect(fresh).toHaveURL(/\/todo$/);
  await context.close();
});

test('the search finds settings by name and description; the page fits 390 px', async ({
  page,
}) => {
  await page.goto('/settings');
  const search = page.getByRole('searchbox', {
    name: 'Search the settings by name or description',
  });
  await search.fill('cursor');
  const main = page.getByRole('main');
  await expect(main.getByRole('radiogroup', { name: 'Cursor', exact: true })).toBeVisible();
  await expect(main.getByText('Blinking cursor', { exact: true })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Appearance' })).toBeHidden();
  await search.fill('focus ring');
  await expect(main.getByRole('radiogroup', { name: 'Accent', exact: true })).toBeVisible();
  await search.fill('zzz nothing');
  await expect(main.getByText('No setting matches “zzz nothing”.')).toBeVisible();
  await search.fill('');

  // A phone, at the largest text and compact: nothing wider than the screen.
  await patch(page.request, { textSize: 'largest', uiDensity: 'compact' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  expect(await look(page)).toMatchObject({ rootFont: '20px' });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(390);
});

test('every group of the registry shows; the helper’s settings change here', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  const main = page.getByRole('main');
  const shownTitles = main.locator('section[data-group] h2').filter({ visible: true });
  // One group at a time, each from its line in the index.
  const index = page.getByRole('navigation', { name: 'Groups of settings' });
  for (const group of SETTING_GROUPS) {
    await index.getByRole('link', { name: group.label, exact: true }).click();
    await expect(shownTitles).toHaveText([group.label]);
  }
  await index.getByRole('link', { name: 'Helper', exact: true }).click();
  // Only the owner may change the helper's model (the helper's own tool may not): here they can.
  await choose(page, 'Helper model', 'Sonnet');
  const read = async () =>
    ((await (await page.request.get('/api/settings')).json()) as SettingsResponse).settings;
  expect((await read()).helperModel).toBe('sonnet');
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
  );
  await main.getByRole('switch', { name: 'Helper', exact: true }).click();
  await saved;
  expect((await read()).helper).toBe(false);
});

test('each setting of the registry stands on the page once, in its own group', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  await expect(page.getByRole('main').locator('[data-setting]').first()).toBeAttached();
  // Every group is drawn, all but the chosen one hidden: count each key's rows, and their group.
  const rows = await page
    .getByRole('main')
    .locator('[data-setting]')
    .evaluateAll((all) =>
      all.flatMap((row) =>
        (row.getAttribute('data-setting') ?? '')
          .split(' ')
          .map((key) => `${row.closest('[data-group]')?.id ?? 'no group'} ${key}`),
      ),
    );
  // Glass does nothing any more: its key stays, its row went.
  const drawn = SETTINGS.filter((s) => s.key !== 'glass');
  expect(rows.sort()).toEqual(drawn.map((s) => `settings-${s.group} ${s.key}`).sort());
});

test('Usage: the plan’s limits under a heading, the accounts file short with a way to the guide', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?group=usage');
  const group = page.getByRole('main').getByRole('region', { name: 'Usage', exact: true });
  await expect(group.getByRole('heading', { level: 3 })).toHaveText([
    'Heavy use and cost',
    'How long it is kept',
    'Plan limits',
  ]);
  await expect(
    group.getByRole('switch', { name: 'Show every subscription an account switcher knows' }),
  ).toBeChecked();
  const file = group.locator('[data-setting="planLimitsAccountsFile"]');
  await expect(file.getByRole('textbox', { name: 'Accounts file' })).toHaveAttribute(
    'placeholder',
    '/Users/me/switcher/usage.json',
  );
  await file.getByRole('link', { name: 'What the file must hold' }).click();
  await expect(page.getByRole('main').getByText('five_hour').first()).toBeVisible();
});

test('two settings changed at once both stand, though the first answer knows only its own', async ({
  page,
}) => {
  await page.goto('/settings?group=appearance');
  const main = page.getByRole('main');
  const pick = (setting: string, option: string) =>
    main
      .getByRole('radiogroup', { name: setting, exact: true })
      .getByRole('radio', { name: option, exact: true });
  // The first write's answer comes once the second is under way; the second's a while later.
  let writes = 0;
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    writes += 1;
    const nth = writes;
    const headers = { ...route.request().headers(), 'sec-fetch-site': 'same-origin' };
    if (nth === 2) await new Promise((done) => setTimeout(done, 1200));
    const response = await route.fetch({ headers });
    if (nth === 1) await new Promise((done) => setTimeout(done, 400));
    await route.fulfill({ response });
  });
  await pick('Theme', 'Dark').click();
  await pick('Density', 'Compact').click();
  await expect.poll(() => writes).toBe(2);
  // Past the first answer, before the second: neither choice has gone back.
  await page.waitForTimeout(700);
  await expect(pick('Theme', 'Dark')).toBeChecked();
  await expect(pick('Density', 'Compact')).toBeChecked();
  // The second answer, too: it holds both.
  await page.unrouteAll({ behavior: 'wait' });
  await expect(pick('Theme', 'Dark')).toBeChecked();
  await expect(pick('Density', 'Compact')).toBeChecked();
});

test('the shortcut for the needs-you panel is the combination pressed in its field', async ({
  page,
}) => {
  await page.goto('/settings?group=desktop');
  const group = page.getByRole('region', { name: 'Desktop app', exact: true });
  await expect(group.getByText('Used by Vitrine’s own app on this computer')).toBeVisible();
  const field = group.getByRole('textbox', { name: 'Shortcut for the needs-you panel' });
  const reset = group.getByRole('button', { name: /^Reset to Ctrl/ });
  const kept = async () =>
    ((await (await page.request.get('/api/settings')).json()) as SettingsResponse).settings
      .panelShortcut;
  await expect(field).toHaveValue('');
  await expect(field).toHaveAccessibleDescription(/^Pick a combination no other program uses/);
  await expect(reset).toHaveCount(0);
  await field.focus();
  await page.keyboard.press('Control+Shift+F9');
  await expect(field).toHaveValue('Ctrl+Shift+F9');
  await expect.poll(kept).toBe('Ctrl+Shift+F9');
  // One that is none says why, and it, like Escape, leaves the one there.
  for (const everyday of ['Shift+F9', 'Control+c']) {
    await page.keyboard.press(everyday);
    await expect(group.getByRole('alert')).toContainText(
      'Not saved: hold two of Ctrl, Option, Shift and Command',
    );
    await expect(field).toHaveValue('Ctrl+Shift+F9');
  }
  await page.keyboard.press('Escape');
  await expect(group.getByRole('alert')).toHaveCount(0);
  expect(await kept()).toBe('Ctrl+Shift+F9');
  await page.keyboard.press('Backspace');
  await expect(field).toHaveValue('');
  await expect.poll(kept).toBe('');
  await page.keyboard.press('Control+Shift+F9');
  await reset.click();
  await expect.poll(kept).toBe('');
  // The server holds to the same rule.
  const refused = await page.request.patch('/api/settings', {
    data: { panelShortcut: 'Command+C' },
  });
  expect(refused.status()).toBe(400);
});

test('the desktop app’s notifications: Turn on has the system ask, once; a browser has no such line', async ({
  page,
}) => {
  await page.goto('/settings?group=notifications');
  const group = page.getByRole('region', { name: 'Notifications', exact: true });
  const switchOf = (name: string) => group.getByRole('switch', { name, exact: true });
  await expect(group.getByRole('heading', { level: 3 })).toHaveText([
    'Where they show',
    'Notify me about',
    'How they come',
  ]);
  // Each kind is a row of its own, with its own way back.
  await switchOf('Routines').click();
  await expect(switchOf('Routines')).toBeChecked();
  await group.getByRole('button', { name: 'Reset Routines to Off' }).click();
  await expect(switchOf('Routines')).not.toBeChecked();
  await expect(switchOf('Notifications from the desktop app')).toBeChecked();
  await expect(switchOf('Answer in a notification')).toBeEnabled();
  await expect(group.locator('[data-desktop-notices]')).toHaveCount(0);
  // In the app: its bridge, as its start script puts it in the page (desktop/src-tauri/src/start.js).
  await page.addInitScript(() => {
    let state = 'not-asked';
    Object.assign(window, {
      __VITRINE_DESKTOP_BRIDGE__: {
        noticesState: async () => state,
        askNotices: async () => {
          state = 'allowed';
          return state;
        },
      },
    });
  });
  await page.reload();
  await expect(group.getByText('Not on yet. The system asks you once')).toBeVisible();
  await group.getByRole('button', { name: 'Turn on', exact: true }).click();
  await expect(group.getByText('On: the system lets Vitrine’s app notify.')).toBeVisible();
  await expect(group.getByRole('button', { name: 'Turn on', exact: true })).toHaveCount(0);
  // Hidden, a notification has no buttons to choose.
  const said = (name: string) =>
    group
      .getByRole('radiogroup', { name: 'What the session said', exact: true })
      .getByRole('radio', { name, exact: true });
  await said('Hidden').click();
  await expect(said('Hidden')).toBeChecked();
  await expect(switchOf('Answer in a notification')).toBeDisabled();
  await said('Shown').click();
  await expect(switchOf('Answer in a notification')).toBeEnabled();
});

test('the classifier’s and the vault’s switches show; the last group ends with Uninstall', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?group=vault');
  const main = page.getByRole('main');
  const vault = main.getByRole('region', { name: 'Vault', exact: true });
  await expect(vault.getByRole('switch', { name: 'Vault', exact: true })).toBeVisible();
  await page.goto('/settings?group=sessions');
  const classifier = main.getByRole('switch', { name: 'Task-type classifier', exact: true });
  await expect(classifier).toBeChecked();
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
  );
  await classifier.click();
  await saved;
  const settings = (await (await page.request.get('/api/settings')).json()) as SettingsResponse;
  expect(settings.settings.classifier).toBe(false);
  const groups = page.getByRole('navigation', { name: 'Groups of settings' });
  await groups.getByRole('link').last().click();
  const uninstall = main.locator('[data-uninstall]');
  await expect(uninstall.getByRole('button')).toBeVisible();
  await expect(main.getByText('vitrine uninstall', { exact: true })).toBeVisible();
  // A copy the browser refuses says so, with the text to copy by hand.
  await page.evaluate(() => {
    document.execCommand = () => false;
    navigator.clipboard.writeText = () => Promise.reject(new Error('refused'));
  });
  await uninstall.getByRole('button').click();
  const refused = page.locator('[data-sonner-toast]').filter({ hasText: 'refused the clipboard' });
  await expect(refused).toContainText('vitrine uninstall');
});

test('the group index: every group, a jump by mouse and by key lands in the group', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  const index = page.getByRole('navigation', { name: 'Groups of settings' });
  const links = index.locator('a[data-index-group]');
  await expect(links.first()).toBeVisible();
  // Every group of the page is in it, under five headings, in the page's order; the page shows one.
  await expect(index.getByRole('list')).toHaveCount(5);
  expect(Math.round((await index.boundingBox())?.width ?? 0)).toBe(200);
  expect(Math.round((await links.first().boundingBox())?.height ?? 0)).toBe(28);
  const headings = await page
    .getByRole('main')
    .locator('section[data-group] h2')
    .evaluateAll((h) => h.map((x) => x.textContent ?? ''));
  await expect(links).toHaveText(headings);
  const shown = page.getByRole('main').locator('section[data-group]').filter({ visible: true });
  await expect(shown).toHaveCount(1);
  await expect(index.locator('[aria-current]')).toHaveText(headings[0] ?? '');
  // Its title stands above its card, over the words of its settings, 13 px in from the card's edge.
  const title = await shown.locator('h2').boundingBox();
  const panel = await shown.locator('[data-group-card]').first().boundingBox();
  expect(Math.abs((title?.x ?? 0) - (panel?.x ?? 99) - 13)).toBeLessThan(1);
  const words = await shown.locator('[data-setting] label, [data-setting] p').first().boundingBox();
  expect(Math.abs((title?.x ?? 0) - (words?.x ?? 99))).toBeLessThan(1);
  expect((title?.y ?? 999) + (title?.height ?? 0)).toBeLessThanOrEqual(panel?.y ?? 0);
  for (const group of SETTING_GROUPS)
    await expect(links.getByText(group.label, { exact: true })).toHaveCount(1);

  // First in the page's tab order (where the skip link leads): the search, then the index.
  await page.locator('#main').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(index.getByRole('link').first()).toBeFocused();

  // A click shows that group alone and its heading takes the focus; the address names it.
  const lastGroup = headings.at(-1) ?? '';
  await links.getByText(lastGroup, { exact: true }).click();
  const heading = (name: string) =>
    page.getByRole('main').getByRole('heading', { level: 2, name, exact: true });
  await expect(heading(lastGroup)).toBeFocused();
  await expect(heading(lastGroup)).toBeInViewport();
  await expect(shown).toHaveCount(1);
  await expect(page).toHaveURL(/\/settings\?group=[a-z-]+$/);
  await expect(index.locator('[aria-current]')).toHaveText(lastGroup);
  // [ and ] step through the groups; the overlay lists them.
  await page.keyboard.press('[');
  const before = headings.at(-2) ?? '';
  await expect(heading(before)).toBeFocused();
  await expect(index.locator('[aria-current]')).toHaveText(before);
  await page.keyboard.press(']');
  await expect(heading(lastGroup)).toBeFocused();
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog').getByText('Next group of settings')).toBeVisible();
  await page.keyboard.press('Escape');

  // A narrow window: the chooser at the top, the same jump.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  const chooser = page.getByRole('combobox', { name: 'Groups of settings' });
  await chooser.click();
  await page.getByRole('option', { name: before, exact: true }).click();
  await expect(heading(before)).toBeFocused();
  await expect(chooser).toHaveText(before);
});

test('a changed setting has a bar in the gutter; Changed lists them all; a long help has More', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await patch(page.request, { chatWidth: 'wider', helperModel: 'sonnet' });
  await page.goto('/settings?group=appearance');
  const main = page.getByRole('main');
  const row = main.locator('[data-setting="chatWidth"]');
  await expect(row.locator('[data-changed-mark]')).toBeVisible();
  await expect(main.locator('[data-setting="theme"] [data-changed-mark]')).toHaveCount(0);
  // One line of help, cut, the rest behind More.
  expect((await row.boundingBox())?.height ?? 99).toBeLessThanOrEqual(52);
  await row.getByRole('button', { name: 'More about Chat width' }).click();
  await expect(row.getByRole('button', { name: 'Less about Chat width' })).toBeVisible();
  expect((await row.boundingBox())?.height ?? 0).toBeGreaterThan(52);

  // The index's first entry: what is changed in every group, and nothing else.
  const index = page.getByRole('navigation', { name: 'Groups of settings' });
  await index.getByRole('link').first().click();
  await expect(page).toHaveURL(/\/settings\?group=changed$/);
  await expect(main.getByRole('heading', { level: 2, name: 'Changed' })).toBeFocused();
  const rows = main.locator('[data-setting]').filter({ visible: true });
  await expect(main.locator('[data-setting="helperModel"]')).toBeVisible();
  await expect(row).toBeVisible();
  expect(await rows.count()).toBe(await rows.locator('[data-changed-mark]').count());
  // Reset, and it leaves the list.
  await row.getByRole('button', { name: 'Reset Chat width to Wide' }).click();
  await expect(row).toBeHidden();
});

test('the search shows the matching rows alone, then the whole group; one clear button', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?group=appearance');
  const search = page.getByRole('searchbox', {
    name: 'Search the settings by name or description',
  });
  await search.fill('wait first');
  const main = page.getByRole('main');
  const group = main.getByRole('region', { name: 'Permission prompts' });
  // The row it finds under its group's name, its words marked; the group's others are left out.
  await expect(group.getByText('Wait first', { exact: true })).toBeVisible();
  await expect(group.locator('mark').first()).toBeVisible();
  await expect(group.locator('[data-setting]').filter({ visible: true })).toHaveCount(1);
  await expect(group.getByText('For which sessions', { exact: true })).toBeHidden();
  // The rest of the group is one press away, and the focus goes to the group's name.
  await group.getByRole('button', { name: 'Show the whole group: Permission prompts' }).click();
  for (const label of ['Accept by themselves', 'For which sessions', 'Never accept']) {
    await expect(group.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(group.getByRole('heading', { level: 2 })).toBeFocused();
  await expect(group.getByRole('button', { name: /^Show the whole group/ })).toHaveCount(0);
  // A search in two words is short: both words in one setting, and no whole groups around it.
  await search.fill('permission mode');
  await expect(main.locator('[data-setting~="startPermissionMode"]')).toBeVisible();
  await expect(group).toBeHidden();
  const tall = () => page.locator('[data-settings]').evaluate((e) => e.scrollHeight);
  expect(await tall()).toBeLessThan(900);
  // A group's own name shows all of it.
  await search.fill('Permission prompts');
  await expect(group.getByText('For which sessions', { exact: true })).toBeVisible();
  // Groups the search does not find are left out, in the page and in its index.
  await expect(main.getByRole('heading', { level: 2, name: 'Appearance' })).toBeHidden();
  const index = page.getByRole('navigation', { name: 'Groups of settings' });
  await expect(index.getByRole('link', { name: 'Permission prompts' })).toBeVisible();
  await expect(index.getByRole('link', { name: 'Appearance' })).toHaveCount(0);
  // One clear button: the page's own. A search-type field would get the browser's too.
  expect(await search.evaluate((input) => (input as HTMLInputElement).type)).toBe('text');
  await expect(page.getByRole('button', { name: 'Clear the search' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear the search' }).click();
  await expect(search).toHaveValue('');
  await expect(main.getByRole('heading', { level: 2, name: 'Appearance' })).toBeVisible();
});

test('the search finds the page’s own sections by their rows and common names, rows marked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  const search = page.getByRole('searchbox', {
    name: 'Search the settings by name or description',
  });
  const main = page.getByRole('main');
  const heavy = main.getByRole('region', { name: 'Heavy commands' });
  // What people call it, not only its title.
  await search.fill('slot');
  await expect(heavy.getByText('Coordinate heavy commands', { exact: true })).toBeVisible();
  await expect(heavy.locator('[data-match]').first()).toBeVisible();
  // One of its rows by its own words: that row is marked.
  await search.fill('dev servers');
  await expect(heavy).toBeVisible();
  await expect(heavy.locator('[data-match]', { hasText: 'Dev servers' })).toBeVisible();
  const providers = main.getByRole('region', { name: 'Pull requests and tickets' });
  await search.fill('github cli');
  await expect(providers).toBeVisible();
  await expect(providers.locator('[data-match]', { hasText: 'GitHub CLI' })).toBeVisible();
});

test('the search finds the desktop app’s Actions and what sessions may do here, each alone', async ({
  page,
}) => {
  await page.goto('/settings');
  const search = page.getByRole('searchbox', {
    name: 'Search the settings by name or description',
  });
  const actions = page.getByRole('region', { name: 'Actions', exact: true });
  const rules = page.getByRole('region', { name: 'What sessions may do here', exact: true });
  await search.fill('applescript');
  await expect(actions.getByRole('button', { name: 'New action' })).toBeVisible();
  await expect(rules).toBeHidden();
  await search.fill('allow list');
  await expect(rules).toBeVisible();
  await expect(actions).toBeHidden();
  // Neither stands under a setting of the group that the search found.
  await search.fill('start at login');
  await expect(page.getByRole('switch', { name: 'Start at login' })).toBeVisible();
  await expect(actions).toBeHidden();
  await expect(rules).toBeHidden();
});

test('a saved action’s editor by keys: Escape gives the focus back to what opened it', async ({
  page,
}) => {
  await page.goto('/settings?group=desktop');
  const add = page.getByRole('button', { name: 'New action' });
  await add.focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('dialog', { name: 'New action' });
  await expect(editor.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(add).toBeFocused();
});

test('a link to a setting: its group, or the search with its row in view', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const main = page.getByRole('main');
  const shown = main.locator('section[data-group]').filter({ visible: true });
  // By the group's id, and by the hash older links carry.
  for (const link of ['/settings?group=chat-hooks', '/settings#settings-chat-hooks']) {
    await page.goto(link);
    await expect(shown).toHaveCount(1);
    await expect(shown).toHaveAttribute('id', 'settings-chat-hooks');
  }
  // By a setting's name (the palette's, the helper's), deep in a long group: its row is in view.
  await page.goto(`/settings?q=${encodeURIComponent('Task-type classifier')}`);
  await expect(
    main.getByRole('switch', { name: 'Task-type classifier', exact: true }),
  ).toBeInViewport();
});

test('Chat hooks: both in place show their states alone, the rest under one line; one missing shows all of it', async ({
  page,
}) => {
  let state = 'here';
  await page.route('**/api/chat/hooks', async (route) => {
    const response = await wholeAnswer(route);
    const body = await response.json();
    const hooks = ['MessageDisplay', 'PermissionRequest'].map((event) => ({
      event,
      state: event === 'MessageDisplay' ? state : 'here',
      url: null,
    }));
    await route.fulfill({ response, json: { ...body, hooks, refused: null } });
  });
  await page.goto('/settings?group=chat-hooks');
  const group = page.locator('#settings-chat-hooks');
  await expect(group.locator('[data-chat-hook][data-state="here"]')).toHaveCount(2);
  const install = group.getByRole('button', { name: 'Install the chat hooks' });
  const causes = group.getByText('If a reply still comes a block at a time', { exact: true });
  await expect(install).toHaveCount(0);
  await expect(causes).toHaveCount(0);
  const more = group.getByRole('button', { name: /^Install them again/ });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(install).toBeVisible();
  await expect(causes).toBeVisible();

  state = 'missing';
  await page.reload();
  await expect(group.locator('[data-chat-hook][data-state="missing"]')).toHaveCount(1);
  await expect(install).toBeVisible();
  await expect(causes).toBeVisible();
  await expect(more).toHaveCount(0);
});

test('the group index: hovering a group looks unlike the current one', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  const index = page.getByRole('navigation', { name: 'Groups of settings' });
  const current = index.locator('[aria-current]');
  await expect(current).toHaveCount(1);
  const other = index.locator('a[data-index-group]:not([aria-current])').nth(2);
  await other.hover();
  const look = (link: typeof other) =>
    link.evaluate((el) => {
      const style = getComputedStyle(el);
      return { background: style.backgroundColor, color: style.color };
    });
  const chosen = await look(current);
  // Once the hover's colour has come in (its transition), compared with the current group's.
  await expect.poll(async () => (await look(other)).background).not.toBe('rgba(0, 0, 0, 0)');
  await page.waitForTimeout(300);
  const hovered = await look(other);
  expect(hovered.background).not.toBe(chosen.background);
  expect(hovered.color).not.toBe(chosen.color);
});

test('Settings stays in view at the sidebar’s foot at 1440 by 900', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/everything');
  const foot = page.locator('[data-slot="sidebar-footer"]');
  await expect(foot.getByRole('link', { name: 'Settings' })).toBeInViewport();
  await expect(foot.getByRole('button', { name: /Ask the helper/ })).toBeInViewport();
  await expect(
    page.locator('[data-slot="sidebar-content"]').getByRole('link', { name: 'Settings' }),
  ).toHaveCount(0);
  await foot.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
});

test('new sessions’ start options: their rows, the folders checked here, the defaults the dialog reads', async ({
  page,
}) => {
  try {
    await page.goto('/settings?group=sessions');
    const main = page.getByRole('main');
    for (const label of [
      'New sessions: permissions',
      'New sessions: effort',
      'New sessions: other folders',
    ]) {
      await expect(main.getByText(label, { exact: true }).first()).toBeVisible();
    }
    // The e2e server's daemon is this build's: no line asks for a restart.
    await expect(
      main.getByText(/These apply once the session daemon has been restarted/),
    ).toHaveCount(0);
    // A folder that is not absolute is refused here, in words; an absolute one is saved.
    const field = main.getByRole('textbox', { name: 'Add to New sessions: other folders' });
    await field.fill('relative/docs');
    await field.press('Enter');
    await expect(main.getByRole('alert').filter({ hasText: 'relative/docs' })).toBeVisible();
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
    );
    await field.fill('/Users/me/shared-docs');
    await field.press('Enter');
    await saved;
    const settings = ((await (await page.request.get('/api/settings')).json()) as SettingsResponse)
      .settings;
    expect(settings.startAddDirs).toEqual(['/Users/me/shared-docs']);
    expect(settings.startPermissionMode).toBe('default');
    // A mode set here is what the New session dialog is prefilled with.
    await patch(page.request, { startPermissionMode: 'plan' });
    const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
      token: string;
    };
    const info = await (
      await page.request.get('/api/hosted-sessions/start-options', {
        headers: { 'X-Vitrine-Token': token },
      })
    ).json();
    expect(info).toEqual({
      applies: true,
      defaults: { permissionMode: 'plan', addDirs: ['/Users/me/shared-docs'] },
      sdk: { applies: false, why: SDK_OFF, startBacking: 'terminal' },
    });
  } finally {
    await resetAll(page.request);
  }
});

test('carry on after the Mac slept: three choices in Scheduling, the cache’s one chosen by default', async ({
  page,
}) => {
  await resetAll(page.request);
  await page.goto('/settings?group=scheduling');
  const main = page.getByRole('main');
  const chooser = main.getByRole('combobox', { name: 'Carry on after the Mac slept', exact: true });
  await chooser.scrollIntoViewIfNeeded();
  await expect(chooser).toHaveText('Only while the cache is still valid');
  await chooser.click();
  const options = page.getByRole('option');
  await expect(options).toHaveText(['Never', 'Only while the cache is still valid', 'Always']);
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
  );
  await page.getByRole('option', { name: 'Always', exact: true }).click();
  await saved;
  await expect(chooser).toHaveText('Always');
  const read = async () =>
    ((await (await page.request.get('/api/settings')).json()) as SettingsResponse).settings;
  expect((await read()).afterSleep).toBe('always');
  await resetAll(page.request);
  expect((await read()).afterSleep).toBe('cache');
});

test('a long group stands in titled sections; their names in the index jump to each', async ({
  page,
}) => {
  // A low window: at 900 px several sections show at once.
  await page.setViewportSize({ width: 1440, height: 560 });
  await page.goto('/settings?group=sessions');
  const main = page.getByRole('main');
  const links = main.getByRole('list', { name: 'Sections of Sessions' });
  await expect(links.getByRole('link').first()).toBeVisible();
  // The list names every section, in the page's order.
  const titles = await main.locator('[data-group="settings-sessions"] h3').allTextContents();
  expect(titles.length).toBeGreaterThan(5);
  await expect(links.getByRole('link')).toHaveText(titles);
  const sleep = main.getByRole('heading', { level: 3, name: 'Sleep and archive', exact: true });
  await expect(sleep).not.toBeInViewport();
  await links.getByRole('link', { name: 'Sleep and archive', exact: true }).click();
  await expect(sleep).toBeInViewport();
  await expect(sleep).toBeFocused();
  await expect(main.getByText('Sleep when idle for', { exact: true })).toBeInViewport();
  // A search shows the rows it finds, without the list of the sections.
  await main
    .getByRole('searchbox', { name: 'Search the settings by name or description' })
    .fill('Task-type classifier');
  await expect(links).toHaveCount(0);
  await expect(
    main.getByRole('switch', { name: 'Task-type classifier', exact: true }),
  ).toBeVisible();
  // The index fits the window, however long the group's list of sections is.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?group=sessions');
  const index = page.getByRole('navigation', { name: 'Groups of settings' });
  const at = await index.boundingBox();
  expect((at?.y ?? 0) + (at?.height ?? 999)).toBeLessThanOrEqual(900);
  // A phone has the headings; the list of them is for a wide window.
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/settings?group=sessions');
  await expect(sleep).toHaveCount(1);
  await expect(links).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(393);
});

test('instructions for Claude: full, short or off, in Sessions; the choice is kept', async ({
  page,
}) => {
  await page.goto('/settings?group=sessions');
  const main = page.getByRole('main');
  const form = main.getByRole('radiogroup', { name: 'Instructions for Claude', exact: true });
  await expect(form.getByRole('radio')).toHaveText(['Full', 'Short', 'Off']);
  await expect(form.getByRole('radio', { name: 'Full', exact: true })).toBeChecked();
  await choose(page, 'Instructions for Claude', 'Short');
  await expect(form.getByRole('radio', { name: 'Short', exact: true })).toBeChecked();
  const read = async () =>
    ((await (await page.request.get('/api/settings')).json()) as SettingsResponse).settings;
  expect((await read()).instructions).toBe('short');
  await page.reload();
  await expect(form.getByRole('radio', { name: 'Short', exact: true })).toBeChecked();
  // What a session started elsewhere is told is a choice of its own, under the first.
  const outside = main.getByRole('radiogroup', {
    name: 'Sessions started outside Vitrine',
    exact: true,
  });
  await expect(outside.getByRole('radio')).toHaveText(['Pointer', 'Full', 'Off']);
  await expect(outside.getByRole('radio', { name: 'Pointer', exact: true })).toBeChecked();
  await choose(page, 'Sessions started outside Vitrine', 'Off');
  await expect(outside.getByRole('radio', { name: 'Off', exact: true })).toBeChecked();
  expect((await read()).instructionsOutside).toBe('off');
  await resetAll(page.request);
  expect((await read()).instructions).toBe('full');
  expect((await read()).instructionsOutside).toBe('pointer');
});

test('voice input: three ways, the page says where the audio goes; languages added as tags', async ({
  page,
}) => {
  await page.goto('/settings?group=sessions');
  const main = page.getByRole('main');
  const chooser = main.getByRole('combobox', { name: 'Voice input', exact: true });
  const where = main.locator('[data-voice-where]');
  await chooser.scrollIntoViewIfNeeded();
  await expect(chooser).toHaveText('On this device');
  await expect(where).toContainText('only where the browser recognises speech on this device');
  await chooser.click();
  await expect(page.getByRole('option')).toHaveText([
    'On this device',
    'Also the browser’s own service',
    'Off',
  ]);
  await page.getByRole('option', { name: 'Also the browser’s own service', exact: true }).click();
  await expect(where).toContainText('may send what you say to its maker');

  const languages = main.getByRole('list', { name: 'Voice languages' });
  const field = main.getByPlaceholder('Such as en-US');
  await field.fill('English, please');
  await field.press('Enter');
  await expect(main.getByText('is not a language tag')).toBeVisible();
  await field.fill('cs-CZ');
  await field.press('Enter');
  await expect(languages).toContainText('cs-CZ');
  const read = async () =>
    ((await (await page.request.get('/api/settings')).json()) as SettingsResponse).settings;
  await expect.poll(async () => (await read()).voiceLanguages).toEqual(['cs-CZ']);
  expect((await read()).voiceInput).toBe('browser');
});

test('keep this Mac awake: its explanation, its conditions, when it ends and the line, with the fake hold', async ({
  page,
}) => {
  await resetAll(page.request);
  await page.goto('/settings?group=sessions');
  const main = page.getByRole('main');
  const chooser = main.getByRole('combobox', { name: 'Keep this Mac awake', exact: true });
  await chooser.scrollIntoViewIfNeeded();
  await expect(chooser).toHaveText('Off');
  // Its conditions show once one counts.
  const battery = main.getByRole('switch', {
    name: 'Keep this Mac awake on battery too',
    exact: true,
  });
  const until = main.getByRole('combobox', { name: 'Keep it awake until', exact: true });
  await expect(battery).toHaveCount(0);
  await expect(until).toHaveCount(0);
  const line = main.locator('[data-keep-awake-state]');
  await expect(line).toHaveText('Off: Vitrine does not keep the Mac awake.');
  await chooser.click();
  await expect(page.getByRole('option')).toHaveText([
    'Off',
    'While sessions work',
    'Always',
    'While sessions work or remote access is on',
    'While remote access is on',
  ]);
  // The explanation never stands over the open list, nor over the page once one is chosen.
  const tip = page.getByRole('tooltip');
  await expect(tip).toHaveCount(0);
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
  );
  await page.getByRole('option', { name: 'Always', exact: true }).click();
  await saved;
  // The e2e server's fake hold (VITRINE_AWAKE_BIN) on its fake mains power (VITRINE_PMSET_BIN).
  await expect(line).toHaveText('Awake now.');
  const read = async () =>
    ((await (await page.request.get('/api/settings/keep-awake')).json()) as KeepAwakeResponse)
      .keepAwake;
  expect(await read()).toMatchObject({ choice: 'always', holding: true, why: 'always' });
  await expect(chooser).toBeFocused();
  await expect(tip).toHaveCount(0);

  // The "i" says what it does, does not and costs, and what it does now; Escape closes it.
  const about = main.getByRole('button', { name: 'About Keep this Mac awake', exact: true });
  await about.click();
  await expect(tip).toContainText('the Mac does not go to sleep by itself');
  await expect(tip).toContainText('closed lid');
  await expect(tip).toContainText('Awake now.');
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);

  // The floor counts only on battery.
  const floor = main.getByRole('spinbutton', { name: 'Let it sleep under' });
  await expect(floor).toHaveCount(0);
  await expect(battery).not.toBeChecked();
  await battery.click();
  await expect(floor).toBeEnabled();
  await expect(floor).toHaveValue('20');

  // For two hours: the line says when it ends, and No end takes that back.
  await until.click();
  await page.getByRole('option', { name: 'For 2 hours', exact: true }).click();
  await expect(line).toContainText('Awake now; ends ');
  await expect(until).toContainText('Until ');
  await until.click();
  await page.getByRole('option', { name: 'No end', exact: true }).click();
  await expect(line).toHaveText('Awake now.');
  await resetAll(page.request);
  await expect(line).toHaveText('Off: Vitrine does not keep the Mac awake.');
  expect(await read()).toMatchObject({ holding: false, why: 'off', pid: null });
});

test('This computer says what was detected under it, and a server is nobody’s', async ({
  page,
}) => {
  await resetAll(page.request);
  // The route itself, on whatever machine the tests run: answered, by the setting.
  const read = async () =>
    ((await (await page.request.get('/api/machine')).json()) as MachineResponse).machine;
  expect(await read()).toMatchObject({ choice: 'auto' });
  // The page's words, on a laptop somebody uses now: the setting's answer is the server's own.
  await page.route('**/api/machine', async (route) => {
    const machine = await read();
    const laptop = { detected: 'own', why: 'battery', lid: 'open', locked: false, idleSeconds: 12 };
    const word = machine.choice === 'server' ? 'nobody' : 'here';
    await route.fulfill({ json: { machine: { ...machine, ...laptop, word } } });
  });
  await page.goto('/settings?group=sessions');
  const main = page.getByRole('main');
  const chooser = main.getByRole('combobox', { name: 'This computer', exact: true });
  await chooser.scrollIntoViewIfNeeded();
  await expect(chooser).toHaveText('Decide by itself');
  const line = main.locator('[data-machine-state]');
  await expect(line).toHaveText('Detected: your own computer. You are here, last input 12 s ago.');
  await chooser.click();
  await expect(page.getByRole('option')).toHaveText([
    'Decide by itself',
    'My own computer',
    'A server',
  ]);
  await page.getByRole('option', { name: 'A server', exact: true }).click();
  await expect(line).toHaveText(
    'Set to a server, so nobody is taken to sit at it. Detected: your own computer.',
  );
  expect(await read()).toMatchObject({ choice: 'server', kind: 'server', word: 'nobody' });
  // On a phone's width the line wraps inside the page.
  await page.setViewportSize({ width: 390, height: 844 });
  await line.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await resetAll(page.request);
});
