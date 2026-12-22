// The phone layout (docs/web.md, "On a phone") at 390x844 with touch and a phone's agent string,
// on the chromium project: the bottom bar and its counts, Sessions as home with its filter, a row
// opening the chat, the header's one menu holding the views, a row's menu as a sheet, no sideways
// scroll on the pages the simple mode has, 16 px fields, a page on the Mac keeping its streams
// through a hide and show (the paired device's reconnect is lib/reconnect.test.ts's), and the
// terminal's key row (its bytes reach the fake claude; Fit to this phone is a paired device's, held
// by tests/terminal-bridge.test.ts).
import { expect, type Page, test } from '@playwright/test';
import type { HostedSessionResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { SESSIONS } from './fixture.ts';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  userAgent: IPHONE,
  launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] },
});

async function api(page: Page) {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  return {
    start: async (title: string) => {
      const res = await page.request.post('/api/hosted-sessions', {
        headers,
        data: { cwd: shop, title, cols: 100, rows: 30 },
      });
      expect(res.status()).toBe(201);
      return ((await res.json()) as HostedSessionResponse).session;
    },
    remove: (id: string) => page.request.delete(`/api/hosted-sessions/${id}`, { headers }),
  };
}

/** How far the page reaches past the window's width (0: no sideways scroll). */
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const bar = (page: Page) => page.locator('nav[data-phone-bar]');

test('the bar replaces the sidebar: Sessions, To do and the Inbox with their counts, More', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/sessions$/);
  await expect(page.locator('html')).toHaveAttribute('data-phone', '');
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).locator('[data-bar-entry]')).toHaveCount(4);
  // No sidebar and no toggle on a phone.
  await expect(page.locator('[data-sidebar="trigger"]')).toHaveCount(0);
  await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);
  const sessions = bar(page).locator('[data-bar-entry="sessions"]');
  await expect(sessions).toHaveAttribute('aria-current', 'page');
  // Each entry is at least 44 px tall.
  for (const entry of await bar(page).locator('[data-bar-entry]').all()) {
    const box = await entry.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  // The seeded store has an open question: To do carries its count.
  await expect(bar(page).locator('[data-bar-entry="todo"]')).toContainText(/\d+/);
  const inboxCount = bar(page).locator('[data-bar-entry="inbox"] [data-inbox-count]');
  if ((await inboxCount.count()) > 0) {
    const unread = await inboxCount.getAttribute('data-inbox-count');
    await expect(inboxCount).toContainText(unread ?? '');
  }
  // The bar sits at the bottom of the window.
  const box = await bar(page).boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThanOrEqual(844 - 1);

  await bar(page).locator('[data-bar-entry="todo"]').tap();
  await expect(page).toHaveURL(/\/todo/);
  await expect(bar(page).locator('[data-bar-entry="todo"]')).toHaveAttribute(
    'aria-current',
    'page',
  );

  // More: a sheet with New session, Search, Settings and Refresh; Settings opens its page.
  await bar(page).locator('[data-bar-entry="more"]').tap();
  const more = page.locator('[data-phone-more]');
  await expect(more).toBeVisible();
  for (const id of ['newSession', 'search', 'settings', 'refresh']) {
    await expect(more.locator(`[data-more-entry="${id}"]`)).toBeVisible();
  }
  await more.locator('[data-more-entry="settings"]').tap();
  await expect(page).toHaveURL(/\/settings/);
  await expect(more).toHaveCount(0);
  await expect(bar(page).locator('[data-bar-entry="more"]')).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('Sessions is home: the list full width with its filter and New session; a row opens the chat', async ({
  page,
}) => {
  const s = await api(page);
  const made = await s.start('Phone row');
  try {
    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    await expect(nav).toBeVisible();
    const width = (await nav.boundingBox())?.width ?? 0;
    expect(width).toBeGreaterThan(340);
    await expect(page.locator('[data-new-session]')).toBeVisible();
    // The quick filter, from the list's own function.
    const needs = page.locator('[data-quick="needs"]');
    await needs.tap();
    await expect(needs).toHaveAttribute('data-state', 'on');
    await page.locator('[data-quick="all"]').tap();

    await nav.locator(`[data-session-link][href$="/${made.id}"]`).tap();
    await expect(page).toHaveURL(new RegExp(`/sessions/${made.id}`));
    const head = page.locator('[data-terminal-bar]');
    await expect(head).toBeVisible();
    // The header: Back, the title, one menu; the views are in the menu, not in the bar.
    await expect(head.getByRole('group')).toHaveCount(0);
    const menuButton = head.locator('[data-session-menu]');
    await expect(menuButton).toBeVisible();
    await menuButton.tap();
    const sheet = page.locator('[data-sheet-menu]');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-sheet-entry="chat"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(sheet.locator('[data-sheet-entry="terminal"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    // The chat's box: 16 px, so the browser does not zoom on focus; focused, the bar hides.
    const input = page.locator('[data-chat-input]');
    if ((await input.count()) > 0) {
      expect(await input.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
      await input.focus();
      await expect(bar(page)).toBeHidden();
      await input.blur();
      await expect(bar(page)).toBeVisible();
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  } finally {
    await s.remove(made.id);
  }
});

test('a row’s menu is a bottom sheet, from its "more" button and from a long press', async ({
  page,
}) => {
  const s = await api(page);
  const made = await s.start('Sheet row');
  try {
    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const item = nav.locator('li', {
      has: page.locator(`[data-session-link][href$="/${made.id}"]`),
    });
    await item.getByRole('button', { name: 'Sheet row: more' }).tap();
    const sheet = page.locator('[data-sheet-menu]');
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute('role', 'dialog');
    await expect(page.getByRole('menu')).toHaveCount(0);
    for (const entry of await sheet.locator('[data-sheet-entry]').all()) {
      const box = await entry.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    // A long press on the row opens the same sheet.
    const link = item.locator('[data-session-link]');
    const at = await link.boundingBox();
    if (!at) throw new Error('no row');
    const point = { clientX: at.x + 20, clientY: at.y + at.height / 2 };
    await link.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, ...point });
    await page.waitForTimeout(700);
    await link.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, ...point });
    await expect(sheet).toBeVisible();
  } finally {
    await s.remove(made.id);
  }
});

test('the header’s menu on a session’s page is a sheet', async ({ page }) => {
  await page.goto(`/s/${SESSIONS.cart.id}`);
  const menu = page.locator('header[data-app-header] [data-session-menu]');
  await expect(menu).toBeVisible();
  await expect(page.locator('header[data-app-header] [data-header-back]')).toBeVisible();
  await expect(page.locator('header[data-app-header] [data-pin-session]')).toHaveCount(0);
  await menu.tap();
  const sheet = page.locator('[data-sheet-menu]');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-sheet-entry="pin"]')).toBeVisible();
  await expect(sheet.locator('[data-sheet-entry="copyLink"]')).toBeVisible();
});

test('no page the simple mode has scrolls sideways at 390 px', async ({ page }) => {
  const s = await api(page);
  const made = await s.start('Wide check');
  try {
    for (const path of [
      '/everything',
      '/sessions',
      `/s/${SESSIONS.cart.id}`,
      `/sessions/${made.id}?pane=chat`,
      '/todo',
      '/inbox',
      '/settings',
    ]) {
      await page.goto(path);
      await expect(page.locator('#main')).toBeVisible();
      await page.waitForTimeout(300);
      expect(await sideways(page), path).toBeLessThanOrEqual(0);
    }
  } finally {
    await s.remove(made.id);
  }
});

test('fields are 16 px on a phone', async ({ page }) => {
  await page.goto('/search');
  const field = page.locator('#main input').first();
  await expect(field).toBeVisible();
  expect(await field.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
});

test('the reconnect after a hide and show: a page on the Mac keeps its streams as they were', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Real = window.EventSource;
    const made: EventSource[] = [];
    (window as unknown as { __streams: EventSource[] }).__streams = made;
    window.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        made.push(this);
      }
    };
  });
  await page.goto('/sessions');
  await expect(bar(page)).toBeVisible();
  const streams = () =>
    page.evaluate(() =>
      (window as unknown as { __streams: EventSource[] }).__streams.map((s) => s.readyState),
    );
  await expect.poll(async () => (await streams()).length).toBeGreaterThan(0);
  const before = await streams();
  // Hidden, then shown again, as a phone's browser says it.
  await page.evaluate(() => {
    const say = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => state === 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    say('hidden');
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    say('visible');
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await page.waitForTimeout(300);
  const after = await streams();
  // A page on the Mac (not a paired device) neither closed nor opened a stream.
  expect(after.length).toBe(before.length);
  expect(after.filter((state) => state === 2)).toHaveLength(before.filter((s) => s === 2).length);
});

/** The terminal's text as drawn, a line per row (xterm draws spaces as no-break spaces). */
const screen = (page: Page) =>
  page.evaluate(() => {
    const rows = document.querySelector<HTMLElement>('.xterm-rows');
    // biome-ignore lint/performance/useDomNodeTextContent: the rows' line breaks come from layout
    return rows?.innerText.replace(/\u00a0/g, ' ') ?? '';
  });

const shows = async (page: Page, text: string | RegExp, timeout = 15_000) =>
  expect.poll(() => screen(page), { timeout }).toMatch(text);

test('the terminal’s key row: above the bar, each key the desk’s bytes, a sticky Ctrl, the sheet of more keys', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { start, remove } = await api(page);
  const made = await start('Keys on a phone');
  try {
    await page.goto(`/sessions/${made.id}?pane=terminal`);
    await shows(page, /fake claude \S+ ready/);
    const row = page.locator('[data-key-row]');
    await expect(row).toBeVisible();
    await expect(row.locator('[data-key]')).toHaveCount(9);
    // Each key 44 px tall and at least 40 px wide (so Esc to the arrows fit at 390 px); the row
    // above the bar; it scrolls inside itself, the page not at all.
    const sizes = await row
      .locator('[data-key]')
      .evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect()).map((r) => [r.width, r.height]),
      );
    for (const [width, height] of sizes) {
      expect(width).toBeGreaterThanOrEqual(40);
      expect(height).toBeGreaterThanOrEqual(44);
    }
    // Esc to the four arrows fit without a swipe, and More keys stays at the row's right edge,
    // scrolled or not.
    const fits = await row.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const at = (key: string) => el.querySelector(`[data-key="${key}"]`)?.getBoundingClientRect();
      const more = at('more');
      const arrow = at('right');
      el.scrollLeft = el.scrollWidth;
      const scrolled = at('more');
      el.scrollLeft = 0;
      return [
        Boolean(more && arrow && arrow.right <= more.left && more.right <= box.right),
        Boolean(scrolled && scrolled.right <= box.right && scrolled.left >= box.left),
      ];
    });
    expect(fits).toEqual([true, true]);
    const rowBox = await row.boundingBox();
    const barBox = await bar(page).boundingBox();
    if (!rowBox || !barBox) throw new Error('no row or no bar');
    expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(barBox.y + 1);
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    // A tap on the terminal gives it the keys.
    const textarea = page.locator('.xterm-helper-textarea');
    await page.locator('.terminal-screen').tap();
    await expect(textarea).toBeFocused();
    await page.keyboard.type('keys');
    await page.keyboard.press('Enter');
    await shows(page, 'keys: on');

    // The fake's `keys` mode prints each read in hex as "keys <n>: ..". Every key is followed by
    // "a" (61): what arrived up to that "a" is what the key sent (as tests/e2e/terminal.e2e.ts).
    let seen = 0;
    const sent = async (act: () => Promise<void>): Promise<string> => {
      await act();
      await page.waitForTimeout(100);
      await textarea.focus();
      await page.keyboard.press('a');
      let reads: [number, string][] = [];
      await expect
        .poll(async () => {
          reads = [...(await screen(page)).matchAll(/keys (\d+): ([0-9a-f ]*)/g)]
            .map((m): [number, string] => [Number(m[1]), (m[2] ?? '').trim()])
            .filter(([n]) => n > seen);
          return reads.map(([, hex]) => hex).join(' ');
        })
        .toMatch(/(^| )61$/);
      seen = Math.max(...reads.map(([n]) => n));
      return reads
        .map(([, hex]) => hex)
        .join(' ')
        .replace(/ ?61$/, '');
    };

    expect(await sent(() => row.locator('[data-key="esc"]').tap())).toBe('1b');
    expect(await sent(() => row.locator('[data-key="up"]').tap())).toBe('1b 5b 41');
    // Ctrl is sticky: tapped, the next key typed goes with it (c: 0x03), then it lets go.
    const ctrl = row.locator('[data-key="ctrl"]');
    await ctrl.tap();
    await expect(ctrl).toHaveAttribute('aria-pressed', 'true');
    expect(
      await sent(async () => {
        await textarea.focus();
        await page.keyboard.type('c');
      }),
    ).toBe('03');
    await expect(ctrl).toHaveAttribute('aria-pressed', 'false');

    // "more" opens the sheet of the other keys; this page is not a paired device's, so Fit to
    // this phone is not among them.
    await row.locator('[data-key="more"]').tap();
    const sheet = page.locator('[data-sheet-menu]');
    await expect(sheet).toBeVisible();
    for (const id of ['ctrlC', 'ctrlD', 'ctrlL', 'ctrlR', 'shiftTab', 'home', 'end', 'paste']) {
      await expect(sheet.locator(`[data-sheet-entry="${id}"]`)).toBeVisible();
    }
    await expect(sheet.locator('[data-sheet-entry="fitPhone"]')).toHaveCount(0);
    expect(await sent(() => sheet.locator('[data-sheet-entry="pageUp"]').tap())).toBe(
      '1b 5b 35 7e',
    );
    await expect(sheet).toHaveCount(0);
  } finally {
    await remove(made.id);
  }
});
