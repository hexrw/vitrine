// The phone layout (docs/web.md, "On a phone") at 390x844 with touch and a phone's agent string,
// on the chromium project: the bottom bar and its counts, Sessions as home with its filter, a row
// opening the chat, the header's one menu holding the views, a row's menu as a sheet, no sideways
// scroll on the pages the simple mode has, 16 px fields, a page on the Mac keeping its streams
// through a hide and show (the paired device's reconnect is lib/reconnect.test.ts's), and the
// terminal's key row (its bytes reach the fake claude; Fit to this phone is a paired device's, held
// by tests/terminal-bridge.test.ts). A row's swipe on To do and in the Inbox, with its Undo. Last, the chat's prompt row at 393x852 (web/src/lib/phone-box.ts):
// three controls, a one-line box that grows to six lines, the + sheet, Interrupt at the right or on
// the state line as Claude works; and the desk's row unchanged at 1440x900.
// A phone on its side (844x390) gives a session the whole screen. What waits on the owner comes as a
// sheet over the chat (web/src/lib/card-sheet.ts) and is put away to a line above the box; at a
// desk the cards stay inline (chat-cards.e2e.ts).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type APIResponse, expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  RecordResponse,
  RemoteDevicesResponse,
} from '../../src/shared/types.ts';
import { showInList } from './column.ts';
import { ACTIONS, OPEN_QUESTION, SESSIONS, WORK_ITEMS } from './fixture.ts';
import { startThread } from './hosted.ts';
import { resetState } from './reset.ts';
import { todoLine } from './todo-frame.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  userAgent: IPHONE,
  launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] },
});

/**
 * A long press on a row: its sheet opens while the finger is still down (lifted sooner, it is no
 * long press) and stays once it lifts.
 */
async function longPress(page: Page, row: Locator) {
  const at = await row.boundingBox();
  // Held as the element: with the sheet open the page under it has no role to find it by.
  const held = await row.elementHandle();
  if (!at || !held) throw new Error('no row');
  const finger = {
    pointerType: 'touch',
    isPrimary: true,
    clientX: at.x + 20,
    clientY: at.y + at.height / 2,
  };
  const sheet = page.locator('[data-sheet-menu]');
  await held.dispatchEvent('pointerdown', finger);
  await expect(sheet).toBeVisible();
  await held.dispatchEvent('pointerup', finger);
  await expect(sheet).toBeVisible();
}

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

/**
 * Waits until nothing on the page moves: a page's cross-fade (a view transition of 200 to 350 ms
 * after a load covers it, and takes what is scrolled or pressed), a sheet sliding in or out. Still
 * for five frames in a row, since a fade starts a frame or two after the page it shows is drawn.
 * What never ends (a spinner) and what follows a scroll is not waited for.
 */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let still = 0;
        const look = () => {
          const moving = document
            .getAnimations()
            .some(
              (a) =>
                a.playState === 'running' &&
                a.timeline === document.timeline &&
                a.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY,
            );
          still = moving ? 0 : still + 1;
          if (still >= 5) resolve();
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );

/**
 * How far the page reaches past the window's width (0: no sideways scroll): the document, and the
 * page's scrolling region, which holds the page on a phone and hides a sideways overflow.
 */
const sideways = (page: Page) =>
  page.evaluate(() => {
    const boxes = Array.from(document.querySelectorAll('[data-page-scroll]'));
    const widths = boxes.map((el) => el.scrollWidth - el.clientWidth);
    return Math.max(document.documentElement.scrollWidth - window.innerWidth, ...widths);
  });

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
  // Pages first, then actions; Settings in the first screen; Close takes a finger 14 px off it.
  await expect(more.getByRole('list', { name: 'Pages' })).toBeVisible();
  await expect(more.getByRole('list', { name: 'Actions' })).toBeVisible();
  await expect(more.locator('[data-more-entry]').nth(1)).toHaveAttribute(
    'data-more-entry',
    'settings',
  );
  await settled(page);
  const cross = await more.getByRole('button', { name: 'Close' }).boundingBox();
  if (!cross) throw new Error('the sheet has no Close');
  await page.touchscreen.tap(cross.x - 12, cross.y + cross.height + 12);
  await expect(more).toHaveCount(0);
  await bar(page).locator('[data-bar-entry="more"]').tap();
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
    // The list's bar is the page's: 48 px, the page's name in it, and what the list shows.
    await expect(page.locator('header[data-app-header]')).toHaveCount(0);
    const listBar = nav.locator('[data-list-bar]');
    expect((await listBar.boundingBox())?.height).toBe(48);
    await expect(listBar.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible();
    await showInList(page, 'running');
    await expect(nav.getByRole('button', { name: 'Remove the filter Running' })).toBeVisible();
    await showInList(page, 'all');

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
    // The views are listed once: no Show the terminal under them.
    await expect(sheet.getByText('Show the terminal')).toHaveCount(0);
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

test('the list pages open with their name, large, on the ground of their lists', async ({
  page,
}) => {
  for (const path of ['/everything', '/projects', '/search', '/usage', '/trash', '/guide']) {
    await page.goto(path);
    const header = page.locator('header[data-app-header]');
    const name = header.locator('[data-page-name]');
    await expect(name, path).toBeVisible();
    await settled(page);
    await expect(name, path).toHaveCSS('font-size', '22px');
    // At the left edge of what the page lists, before the bar's buttons.
    expect((await name.boundingBox())?.x, path).toBe(16);
    // One ground from the top of the bar down: the frame's.
    const ground = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(header, path).toHaveCSS('background-color', ground);
    expect(await sideways(page), path).toBeLessThanOrEqual(0);
  }
});

test('Everything: a card’s one button stands beside its words, 44 px, with Pin in its sheet', async ({
  page,
}) => {
  await page.goto('/everything?group=sessions');
  const card = page.locator('main a[data-entry^="s:"]').first();
  await expect(card).toBeVisible();
  await settled(page);
  // No button lies on a card's picture, words, title or facts, and the pin's button is not drawn.
  const faults = await page.evaluate(() => {
    const out: string[] = [];
    for (const more of document.querySelectorAll('main [data-card-more]')) {
      const frame = more.parentElement;
      if (!frame) continue;
      const buttons = [more, frame.querySelector('[data-card-answer]')].filter(
        (b): b is Element => b !== null,
      );
      const words = frame.querySelectorAll('[data-card-frame], h3, h3 ~ div');
      for (const button of buttons) {
        const b = button.getBoundingClientRect();
        if (b.height < 44) out.push(`a button ${b.width} x ${b.height}`);
        for (const word of words) {
          const w = word.getBoundingClientRect();
          const over =
            Math.min(b.right, w.right) - Math.max(b.left, w.left) > 1 &&
            Math.min(b.bottom, w.bottom) - Math.max(b.top, w.top) > 1;
          if (over) out.push(`over ${word.tagName} "${word.textContent?.slice(0, 40)}"`);
        }
      }
    }
    return out;
  });
  expect(faults).toEqual([]);
  await expect(page.getByRole('main').getByRole('button', { name: /^(Pin|Unpin)/ })).toHaveCount(0);

  // Pin is in the card's sheet; a pinned card says so in its title.
  const id = await card.getAttribute('data-entry');
  const frame = page.locator(`main a[data-entry="${id}"]`).first().locator('xpath=..');
  await frame.locator('[data-card-more]').tap();
  const sheet = page.locator('[data-sheet-menu]');
  await sheet.getByRole('button', { name: 'Pin to the top' }).tap();
  await expect(frame.locator('[data-card-pinned]')).toBeVisible();
  await settled(page);
  await frame.locator('[data-card-more]').tap();
  await sheet.getByRole('button', { name: 'Unpin' }).tap();
  await expect(frame.locator('[data-card-pinned]')).toHaveCount(0);
});

test('Everything: one row of controls, search and Filters; the sheet holds the rest', async ({
  page,
}) => {
  await page.goto('/everything');
  const row = page.getByRole('main').getByRole('search');
  const find = row.getByRole('searchbox', { name: 'Find a session' });
  const filters = row.getByRole('button', { name: /^Filters/ });
  await expect(filters).toBeVisible();
  await settled(page);
  const height = (await row.boundingBox())?.height ?? 0;
  expect(height).toBeLessThanOrEqual(48);
  expect((await find.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect((await filters.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  await filters.tap();
  const sheet = page.locator('[data-board-filters]');
  await expect(sheet).toBeVisible();
  await settled(page);
  for (const name of ['Group by', 'Layout', 'Order cards by', 'Card density']) {
    await expect(sheet.getByRole('radiogroup', { name })).toBeVisible();
  }
  // The project's name keeps its room, and its list opens over the sheet.
  const project = sheet.getByRole('combobox', { name: /^Project/ });
  expect(
    await project.locator('.truncate').evaluate((words) => words.scrollWidth - words.clientWidth),
  ).toBe(0);
  await project.tap();
  await page.getByRole('option', { name: /^shop/ }).tap();
  await expect(project).toHaveAccessibleName('Project: shop');
  await sheet.getByRole('button', { name: 'With something to show' }).tap();
  await sheet.getByRole('radio', { name: 'List' }).tap();
  await expect(page).toHaveURL(/project=shop/);
  await expect(page).toHaveURL(/evidence=true/);
  await expect(page).toHaveURL(/layout=list/);
  await sheet.getByRole('button', { name: 'Close' }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Filters, 2 on' })).toBeVisible();
});

test('a row is 44 px, 56 with a second line, which is cut and never wrapped; its age stays', async ({
  page,
}) => {
  const s = await api(page);
  const made = await s.start('Status in full');
  // A context past the compaction reminder: the one warning before its age.
  await page.route('**/api/hosted-sessions', async (route) => {
    const res = await wholeAnswer(route);
    const body = (await res.json()) as HostedSessionsResponse;
    for (const one of body.sessions) {
      if (one.id === made.id) {
        const context = { tokens: 900_000, window: 1_000_000, at: Date.now() };
        Object.assign(one, { context, status: 'idle' });
      }
    }
    await route.fulfill({ response: res, json: body });
  });
  try {
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('/sessions');
    const row = page.locator(`[data-session-row="${made.id}"]`);
    const height = async () => Math.round((await row.boundingBox())?.height ?? 0);
    await expect(row.locator('[data-row-facts] > [data-row-warning]')).toHaveCount(1);
    await expect(row.locator('time')).toBeVisible();
    await expect.poll(height).toBe(50);

    // Working, it says what it does on a second line.
    await page.unroute('**/api/hosted-sessions');
    await page.route('**/api/hosted-sessions', async (route) => {
      const res = await wholeAnswer(route);
      const body = (await res.json()) as HostedSessionsResponse;
      for (const one of body.sessions) if (one.id === made.id) one.status = 'busy';
      await route.fulfill({ response: res, json: body });
    });
    await page.reload();
    await expect.poll(height).toBe(66);
    const state = row.locator('[data-row-state]');
    await state.evaluate((el) => {
      el.textContent = 'Rounding the totals of the export per region, one rate for every line';
    });
    await expect.poll(height).toBe(66);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  } finally {
    await page.unroute('**/api/hosted-sessions');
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
    await expect(item).toBeVisible();
    await settled(page);
    await item.getByRole('button', { name: 'Sheet row: more' }).tap();
    const sheet = page.locator('[data-sheet-menu]');
    await expect(sheet).toBeVisible();
    await settled(page);
    await expect(sheet).toHaveAttribute('role', 'dialog');
    await expect(page.getByRole('menu')).toHaveCount(0);
    // No hover under a finger: what the row leaves out is the menu's first lines.
    const about = sheet.locator('[data-row-about]');
    await expect(about).toBeVisible();
    await expect(about).toContainText(/Last active /);
    for (const entry of await sheet.locator('[data-sheet-entry]').all()) {
      const box = await entry.boundingBox();
      expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    }
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await settled(page);

    // A long press on the row opens the same sheet.
    await longPress(page, item.locator('[data-session-link]'));
  } finally {
    await s.remove(made.id);
  }
});

test('a thread folds behind a line a finger can press', async ({ page }) => {
  const HEAD = 'Phone thread the cart layout';
  const BRANCH = 'Phone thread the wide one';
  const thread = await startThread(page, 'e2e7b4ec', HEAD, [BRANCH]);
  try {
    await page.goto('/sessions');
    const fold = page.getByRole('button', { name: new RegExp(`^1 branch of ${HEAD}`) });
    await expect(fold).toHaveAttribute('aria-expanded', 'false', { timeout: 30_000 });
    expect((await fold.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await fold.tap();
    const branch = page.locator('[data-session-row]', { hasText: BRANCH });
    await expect(branch).toBeVisible();
    await fold.tap();
    await expect(branch).toHaveCount(0);
    // The bar has no room for a branch's thread: the session's sheet has the ways to it.
    await page.goto(`/sessions/${thread.branches[0]?.hosted}`);
    await page.locator('[data-session-menu]').tap();
    const sheet = page.locator('[data-sheet-menu]');
    await expect(sheet.getByText('Branched from', { exact: true })).toBeVisible();
    await sheet.locator('[data-sheet-entry="thread"]', { hasText: HEAD }).tap();
    await expect(page).toHaveURL(new RegExp(`/sessions/${thread.head.hosted}`));
  } finally {
    await thread.cleanup();
  }
});

test('Ask: in a row’s menu on a phone, a sheet from the bottom with the answer', async ({
  page,
}) => {
  const thread = await startThread(page, 'e2e7a5c2', 'Phone asks the checkout', []);
  try {
    await page.goto('/sessions');
    await page.getByRole('button', { name: 'Phone asks the checkout: more' }).tap();
    await page.locator('[data-sheet-menu] [data-sheet-entry="ask"]').tap();
    const panel = page.locator('[data-ask-panel]');
    await panel.getByLabel('Question').fill('What is left to do?');
    await panel.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(panel.locator('[data-ask="answered"] strong')).toHaveText('discount', {
      timeout: 15_000,
    });
    // At rest, on the bottom edge and as wide as the screen.
    await expect
      .poll(async () => {
        const box = await panel.boundingBox();
        const size = page.viewportSize();
        if (!box || !size) return null;
        return {
          x: box.x,
          width: size.width - box.width,
          foot: Math.round(size.height - box.y - box.height),
        };
      })
      .toEqual({ x: 0, width: 0, foot: 0 });
    const ask = await panel.getByRole('button', { name: 'Ask', exact: true }).boundingBox();
    expect(Math.round(ask?.height ?? 0)).toBeGreaterThanOrEqual(44);
  } finally {
    await thread.cleanup();
  }
});

test('Branch from here: a message’s button opens its menu as a sheet, a long press chooses text', async ({
  page,
}) => {
  const thread = await startThread(page, 'e2e7b4ee', 'Phone thread the checkout', []);
  try {
    await page.goto(`/sessions/${thread.head.hosted}?pane=chat`);
    const reply = page.locator('[data-chat-view] article', { hasText: 'Laid out.' });
    await expect(reply).toBeVisible({ timeout: 30_000 });
    const text = reply.getByText('Laid out.', { exact: true });
    const sheet = page.locator('[data-sheet-menu]');

    // A long press is the browser's, for choosing text: no menu, and nothing holds it back.
    const at = await text.boundingBox();
    if (!at) throw new Error('no text');
    const finger = {
      pointerType: 'touch',
      isPrimary: true,
      clientX: at.x + 10,
      clientY: at.y + at.height / 2,
    };
    await text.dispatchEvent('pointerdown', finger);
    // Longer than a row's long press takes (LONG_PRESS_MS).
    await page.waitForTimeout(900);
    const kept = await text.evaluate((el, init) => {
      const press = new PointerEvent('contextmenu', { bubbles: true, cancelable: true, ...init });
      return el.dispatchEvent(press) && getComputedStyle(el).userSelect !== 'none';
    }, finger);
    await text.dispatchEvent('pointerup', finger);
    expect(kept).toBe(true);
    await expect(sheet).toHaveCount(0);

    // The button: always there, a finger's size, whole inside its row and under the text's last
    // line, which has the whole width.
    const more = reply.getByRole('button', { name: 'Laid out.: more' });
    await expect(more).toHaveCSS('opacity', '1');
    // Together: a row above is drawn at a guessed height for a frame, and the rest then moves up.
    const placeOf = (el: Element) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    };
    const [button, row, words] = await Promise.all([
      more.evaluate(placeOf),
      reply.evaluate(placeOf),
      text.evaluate(placeOf),
    ]);
    expect(Math.round(button.height)).toBeGreaterThanOrEqual(44);
    expect(Math.round(button.width)).toBeGreaterThanOrEqual(44);
    expect(button.x + button.width).toBeLessThanOrEqual(row.x + row.width + 1);
    expect(button.y + button.height / 2).toBeGreaterThanOrEqual(words.y + words.height);
    expect(button.y + button.height).toBeLessThanOrEqual(row.y + row.height + 1);
    await more.tap();
    await sheet.locator('[data-sheet-entry="branchHere"]').tap();
    const dialog = page.locator('[data-branch-dialog]');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-branch-end]')).toHaveText('Up to: Laid out.');
    // From the bottom edge, as wide as the screen.
    const box = await dialog.boundingBox();
    const size = page.viewportSize();
    await expect
      .poll(async () => {
        const at = await dialog.boundingBox();
        return Math.round((at?.y ?? 0) + (at?.height ?? 0));
      })
      .toBe(size?.height ?? 0);
    expect(Math.round(box?.width ?? 0)).toBe(size?.width ?? 0);
    await dialog.getByRole('button', { name: 'Cancel' }).tap();
    await expect(dialog).toHaveCount(0);
  } finally {
    await thread.cleanup();
  }
});

test('the header’s menu on a session’s page is a sheet', async ({ page }) => {
  await page.goto(`/s/${SESSIONS.cart.id}`);
  const menu = page.locator('header[data-app-header] [data-session-menu]');
  await expect(menu).toBeVisible();
  // Back wears the name of the page it leads to, first in the bar, 44 px of it.
  const back = page.locator('header[data-app-header] [data-header-back]');
  await expect(back).toHaveText('Sessions');
  expect((await back.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect(page.locator('header[data-app-header] [data-pin-session]')).toHaveCount(0);
  await menu.tap();
  const sheet = page.locator('[data-sheet-menu]');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-sheet-entry="pin"]')).toBeVisible();
  await expect(sheet.locator('[data-sheet-entry="copyLink"]')).toBeVisible();
  // Cancel, on a card of its own at the sheet's end, in view however long the entries are.
  const cancel = sheet.getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  expect((await cancel.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await cancel.tap();
  await expect(sheet).toHaveCount(0);
  // The same menu by the thumb: More, at the bottom, leads to it while a session shows.
  await bar(page).locator('[data-bar-entry="more"]').tap();
  await page.locator('[data-phone-more] [data-more-session]').tap();
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-sheet-entry="pin"]')).toBeVisible();
});

test('a session’s page starts with what matters: no start or cache, one badge on its pull request', async ({
  page,
}) => {
  await page.goto(`/s/${SESSIONS.cart.id}`);
  const main = page.getByRole('main');
  await expect(main.getByText(/^Active /).first()).toBeVisible();
  await expect(main.getByText(/^Started /).first()).toBeHidden();
  await expect(main.locator('[data-cache-mark]:visible')).toHaveCount(0);
  const pull = main.locator('[data-answer-line] a').filter({ hasText: '#' }).first();
  await expect(pull).toBeVisible();
  // The title has more than half the line; three badges beside it left it four letters.
  expect(await pull.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(170);
  // Whether it is done stands over what the session says of itself, in the first screen.
  const proof = await main.locator('[data-answer-proof]').boundingBox();
  const told = await main.locator('[data-answer-summary]').boundingBox();
  expect(proof?.y ?? 999).toBeLessThan(told?.y ?? 0);
  expect(proof?.y ?? 999).toBeLessThan(600);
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

// Scrolling on a phone (docs/web.md, "On a phone", Scrolling): the document never scrolls; each
// page scrolls in its one region ([data-page-scroll]), which ends where the bar starts.

/**
 * The document against the window: how far it and the body reach past the window's height, where
 * the window is scrolled, and how far anything in the frame reaches under the bar (or past the
 * window's bottom while the bar hides). None of these may be over 0.
 */
const frameFit = (page: Page) =>
  page.evaluate(() => {
    const doc = document.scrollingElement ?? document.documentElement;
    const shown = document.documentElement.getAttribute('data-phone-bar') === 'shown';
    const nav = document.querySelector('nav[data-phone-bar]');
    const floor = shown && nav ? nav.getBoundingClientRect().top : window.innerHeight;
    const inset = document.querySelector('[data-slot="sidebar-inset"]');
    const bottoms = Array.from(inset?.children ?? []).map((c) => c.getBoundingClientRect().bottom);
    return {
      doc: doc.scrollHeight - window.innerHeight,
      body: document.body.scrollHeight - window.innerHeight,
      y: window.scrollY,
      under: Math.max(0, ...bottoms) - floor,
    };
  });

/** A point on the header: where a swipe on the terminal's page goes, so no key reaches it. */
const HEADER = { x: 195, y: 30 };

/** The middle of the page's scrolling region, or of the window when it has none (the chat). */
async function middleOf(page: Page): Promise<{ x: number; y: number }> {
  const region = page.locator('[data-page-scroll]');
  const box = (await region.count()) > 0 ? await region.first().boundingBox() : null;
  if (box && box.height > 0) return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const size = page.viewportSize() ?? { width: 390, height: 844 };
  return { x: size.width / 2, y: size.height / 2 };
}

/** A wheel turn, then a thumb's swipe up, at a point: whatever scrolls under it scrolls. */
async function scrollAt(page: Page, at: { x: number; y: number }) {
  // While a page's view transition runs, what is under the point is the document, not the page.
  await settled(page);
  await expect
    .poll(() => page.evaluate((p) => document.elementFromPoint(p.x, p.y)?.tagName, at))
    .not.toBe('HTML');
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, 600);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.synthesizeScrollGesture', {
    x: Math.round(at.x),
    y: Math.round(at.y),
    yDistance: -300,
    gestureSourceType: 'touch',
    speed: 1200,
  });
  await cdp.detach();
  await page.waitForTimeout(250);
}

test('scrolling: no page a phone shows scrolls the document; one region at most, ending at the bar', async ({
  page,
}) => {
  const s = await api(page);
  const made = await s.start('Scroll check');
  try {
    for (const path of [
      '/sessions',
      `/sessions/${made.id}?pane=chat`,
      `/sessions/${made.id}?pane=terminal`,
      `/s/${SESSIONS.cart.id}`,
      '/todo',
      '/inbox',
      '/settings',
      '/everything',
      '/search',
      '/usage',
      '/skills',
    ]) {
      await page.goto(path);
      await expect(page.locator('#main')).toBeVisible();
      await page.waitForTimeout(300);
      expect(await page.locator('[data-page-scroll]').count(), path).toBeLessThanOrEqual(1);
      const fit = await frameFit(page);
      expect(fit.doc, path).toBeLessThanOrEqual(0);
      expect(fit.body, path).toBeLessThanOrEqual(0);
      expect(fit.under, path).toBeLessThanOrEqual(1);
      await scrollAt(page, path.endsWith('pane=terminal') ? HEADER : await middleOf(page));
      expect((await frameFit(page)).y, path).toBe(0);
    }
  } finally {
    await s.remove(made.id);
  }
});

test('Settings: a list of groups, one group on a page of its own, Back by its name to the list', async ({
  page,
}) => {
  await page.goto('/settings');
  const list = page.getByRole('navigation', { name: 'Groups of settings' });
  const rows = list.getByRole('link');
  await expect(rows.first()).toBeVisible();
  const shown = page.getByRole('main').locator('section[data-group]').filter({ visible: true });
  await expect(shown).toHaveCount(0);
  expect((await rows.first().boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  await list.getByRole('link', { name: 'Appearance', exact: true }).click();
  await expect(shown).toHaveCount(1);
  await expect(shown.getByRole('heading', { level: 2, name: 'Appearance' })).toBeFocused();
  await expect(list).toHaveCount(0);
  await page.goBack();
  await expect(rows.first()).toBeVisible();

  await list.getByRole('link', { name: 'Appearance', exact: true }).click();
  // Its name is the page's; Back wears the name of the page it leads to, first in the bar, 44 px.
  const header = page.locator('header[data-app-header]');
  await expect(header.getByRole('heading', { level: 1, name: 'Appearance' })).toBeVisible();
  const back = header.getByRole('button', { name: 'Settings', exact: true });
  await expect(back).toContainText('Settings');
  expect((await back.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect((await back.boundingBox())?.x ?? 99).toBeLessThan(8);
  await back.click();
  await expect(list.getByRole('link', { name: 'Appearance', exact: true })).toBeFocused();
  // The list opens with its name, large.
  const name = header.getByRole('heading', { level: 1, name: 'Settings' });
  expect(await name.evaluate((el) => getComputedStyle(el).fontSize)).toBe('22px');
  // The search finds a setting in any group from the list.
  await page.getByRole('searchbox').fill('date format');
  await expect(shown.getByText('Date format', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
});

test('Settings on a phone: fields 44 px tall; Remote access, each record opens by its own tap', async ({
  page,
}) => {
  const now = Date.now();
  await page.route('**/api/remote/devices', (route) =>
    route.fulfill({
      json: {
        now,
        devices: [
          {
            id: 'd1',
            name: 'My phone',
            pairedAt: now - 86_400_000,
            lastSeenAt: now,
            revokedAt: null,
            expiresAt: now + 86_400_000,
            actions: [],
            opened: [{ at: now - 60_000, view: 'chat', sessionId: 's1', title: 'Cart total' }],
          },
        ],
      } satisfies RemoteDevicesResponse,
    }),
  );
  await page.goto(`/settings?q=${encodeURIComponent('Remote access')}`);
  const device = page.locator('[data-device="d1"]');
  await expect(device).toBeVisible();
  const [opened, did] = [
    device.locator('[data-device-records]').first(),
    device.locator('[data-device-records]').last(),
  ];
  await opened.scrollIntoViewIfNeeded();
  await settled(page);
  for (const one of [opened, did]) {
    const box = await one.boundingBox();
    if (!box) throw new Error('a record has no box');
    expect(box.height).toBeGreaterThanOrEqual(44);
    // The middle of each is its own, wherever the sections that load above it have pushed it: brought
    // to the middle of the window and measured at the same moment, clear of the bar at the bottom.
    const own = await one.evaluate((el) => {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const b = el.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return hit !== null && el.contains(hit);
    });
    expect(own).toBe(true);
  }
  await opened.tap();
  await expect(opened).toHaveAttribute('aria-expanded', 'true');
  await expect(did).toHaveAttribute('aria-expanded', 'false');

  await page.goto('/settings?group=retention');
  // The other groups are on the page too, hidden, their fields without a height.
  const fields = page.locator('[data-settings] [data-slot="input"]').filter({ visible: true });
  await expect(fields.first()).toBeVisible();
  const heights = await fields.evaluateAll((all) =>
    all.map((el) => el.getBoundingClientRect().height),
  );
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
});

test('links in rows a finger can press: a To do item’s session, a Usage session and its sort heads', async ({
  page,
}) => {
  const tall = async (link: Locator) => {
    await expect(link).toBeVisible();
    return (await link.boundingBox())?.height ?? 0;
  };
  await page.goto('/todo');
  // An item's session is the heading over it, said once.
  const list = page.getByRole('main').locator('[data-page-list]');
  expect(await tall(list.locator('h2 a[href^="/s/"]').first())).toBeGreaterThanOrEqual(44);
  // A line is taller than a finger needs. Its menu is a long press's and its page's: no button of
  // its own takes the title's room.
  expect((await list.locator('li[data-todo]').first().boundingBox())?.height).toBe(66);
  await expect(list.locator('[data-row-more]').filter({ visible: true })).toHaveCount(0);
  // Its terminal is in the row's menu, not a 14 px icon beside the link.
  await expect(list.locator('a[href^="/sessions/"]').filter({ visible: true })).toHaveCount(0);

  await page.goto('/usage');
  const top = page
    .getByRole('region', { name: /^(Most expensive sessions|Sessions using the most)$/ })
    .getByRole('link');
  expect(await tall(top.first())).toBeGreaterThanOrEqual(44);
  expect(await tall(page.locator('th[aria-sort] button').first())).toBeGreaterThanOrEqual(44);
});

test('To do: a session’s title over its items is one line that takes a finger, cut at its end', async ({
  page,
}) => {
  await page.goto('/todo');
  const list = page.getByRole('main').locator('[data-page-list]');
  const title = list.locator('h2[data-todo-session]').first();
  await expect(title).toBeVisible();
  await settled(page);
  const box = async (at: Locator) => {
    const b = await at.boundingBox();
    if (!b) throw new Error('not drawn');
    return b;
  };
  expect((await box(title)).height).toBe(44);
  const link = title.locator('a[href^="/s/"]');
  const words = link.locator('> span');
  await expect(words).toHaveCSS('text-overflow', 'ellipsis');
  await expect(words).toHaveCSS('white-space', 'nowrap');
  const area = await box(link);
  expect(area.height).toBeGreaterThanOrEqual(44);
  const href = (await link.getAttribute('href')) ?? '';
  await link.tap({ position: { x: 20, y: area.height - 3 } });
  await expect(page).toHaveURL(new RegExp(`${href}$`));
});

test('To do: a line opens its detail as a page of its own, Back returns to the line; what is written stays', async ({
  page,
}) => {
  await page.goto('/todo');
  const main = page.getByRole('main');
  const detail = main.locator('[data-todo-detail]');
  const line = todoLine(page, ACTIONS.cart.title);
  await expect(line).toBeVisible();
  await expect(detail).toHaveCount(0);
  // The list opens with the page's name, large, in a bar with no line under it; its detail does not.
  const head = page.locator('header[data-app-header]');
  const name = head.locator('[data-page-name]');
  const back = head.getByRole('button', { name: 'To do', exact: true });
  await expect(name).toHaveCSS('font-size', '22px');
  await expect(head).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');
  expect((await head.boundingBox())?.height).toBe(48);
  expect(Math.round((await name.boundingBox())?.x ?? 0)).toBe(16);
  await line.locator('[data-todo-open]').tap();
  await expect(page).toHaveURL(/item=/);
  await expect(detail).toBeVisible();
  // Back shows the page's name; the heading beside it stays for a screen reader alone.
  await expect(back).toHaveText('To do');
  await expect(name).toHaveText('To do');
  expect((await name.boundingBox())?.width).toBe(1);
  await expect(line).toBeHidden();
  for (const name of ['Mark done', 'Copy the draft']) {
    const button = detail.getByRole('button', { name });
    await expect(button).toBeVisible();
  }
  // The buttons are of one height, the link to the session's among them.
  const session = detail.getByRole('link', { name: 'Open the session' });
  expect((await session.boundingBox())?.height).toBe(
    (await detail.getByRole('button', { name: 'Mark done' }).boundingBox())?.height,
  );
  expect((await session.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  // Later and Drop are in the menu.
  const sheet = page.locator('[data-sheet-menu]');
  for (const name of ['Later', 'Drop']) {
    await expect(detail.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(detail.getByRole('button', { name: /: more$/ })).toHaveCount(0);
  await page
    .locator('header[data-app-header]')
    .getByRole('button', { name: /: more$/ })
    .tap();
  await expect(sheet.locator('[data-sheet-entry="drop"]')).toBeVisible();
  await expect(sheet.locator('[data-sheet-entry="later"]').first()).toBeVisible();
  await settled(page);
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expect(sheet).toHaveCount(0);
  await settled(page);
  expect((await back.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await back.tap();
  await expect(page).not.toHaveURL(/item=/);
  await expect(line).toBeInViewport();
  await expect(line.locator('[data-todo-open]')).toBeFocused();

  // An answer half written is there when its question is opened again; the browser's own Back too.
  await todoLine(page, OPEN_QUESTION).locator('[data-todo-open]').tap();
  const box = detail.getByRole('textbox').first();
  await box.fill('Yes, for one release');
  await page.goBack();
  await expect(detail).toHaveCount(0);
  await todoLine(page, OPEN_QUESTION).locator('[data-todo-open]').tap();
  await expect(box).toHaveValue('Yes, for one release');
  await box.fill('');
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  // Closed: Reopen is in the line's menu, which a long press opens, and in its detail.
  await page.goto('/todo?view=closed');
  const first = main.locator('li[data-todo]').first();
  await expect(first).toBeVisible();
  expect((await first.boundingBox())?.height).toBe(66);
  await longPress(page, first.locator('[data-todo-open]'));
  await expect(sheet.getByRole('button', { name: 'Reopen' })).toBeVisible();
});

test('the Guide: sections that open, a page, and Back to the list with its section open', async ({
  page,
}) => {
  await page.goto('/guide');
  const main = page.getByRole('main');
  const remote = main.getByRole('button', { name: /^Remote access/ });
  await expect(remote).toHaveAttribute('aria-expanded', 'false');
  await settled(page);
  expect((await remote.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const tall = () =>
    page.locator('[data-page-scroll="page"]').evaluate((el) => el.scrollHeight / el.clientHeight);
  expect(await tall()).toBeLessThan(3);

  await remote.tap();
  const pair = main.getByRole('link', { name: 'Pair a phone or another device' });
  await pair.tap();
  await expect(page.locator('[data-guide-page="remote/pair-a-device"]')).toBeVisible();
  const back = page.locator('header[data-app-header] [data-guide-back]');
  await expect(back).toBeVisible();
  await expect(back).toHaveAccessibleName('Guide');
  // Its title is in the bar, beside Back, and stays there.
  await settled(page);
  await scrollAt(page, await middleOf(page));
  await expect(page.locator('header[data-app-header] [data-page-name]')).toBeVisible();
  await expect(page.locator('header[data-app-header] [data-page-name]')).toHaveText(
    'Pair a phone or another device',
  );
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  await back.tap();
  await expect(remote).toHaveAttribute('aria-expanded', 'true');
  await expect(pair).toBeVisible();
  await expect(main.getByRole('button', { name: /^Settings/ })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
});

test('the Inbox: a notice opens on a page of its own, Back to its line; what it is about can be pressed, 44 px of it', async ({
  page,
}) => {
  const now = Date.now();
  const about = { label: 'Fix the cart total', path: `/s/${SESSIONS.cart.id}` };
  await page.route('**/api/inbox', async (route) => {
    const list = {
      notifications: [
        {
          id: 'about-one',
          kind: 'done',
          title: 'Totals rounded',
          body: null,
          severity: 'info',
          about,
          sessionId: SESSIONS.cart.id,
          from: 'session',
          fromSession: null,
          count: 1,
          createdAt: now,
          latestAt: now,
          readAt: now,
        },
      ],
      unread: 0,
      now,
    };
    await route.fulfill({ json: list });
  });
  await page.goto('/inbox');
  // The line is one button: Dismiss is a swipe, and the menu is a long press's and its page's.
  const note = page.locator('li[data-notification="about-one"]');
  await expect(note).toBeVisible();
  await expect(note.getByRole('button').filter({ visible: true })).toHaveCount(1);
  expect(Math.round((await note.boundingBox())?.height ?? 999)).toBe(66);
  await note.locator('[data-inbox-row]').tap();
  const link = page.locator('[data-inbox-detail]').getByRole('link', { name: about.label });
  await expect(link).toBeVisible();
  await expect(note).toBeHidden();
  // One menu on the page, in the bar, with the mutes the line's has.
  const head = page.locator('header[data-app-header]');
  const more = page.getByRole('button', { name: 'Totals rounded: more' }).filter({ visible: true });
  await expect(more).toHaveCount(1);
  await head.getByRole('button', { name: 'Totals rounded: more' }).tap();
  const sheet = page.locator('[data-sheet-menu]');
  await expect(sheet.locator('[data-sheet-entry="mute"]')).toBeVisible();
  await settled(page);
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expect(sheet).toHaveCount(0);
  await settled(page);
  await head.getByRole('button', { name: 'Inbox', exact: true }).tap();
  await expect(note.locator('[data-inbox-row]')).toBeFocused();
  await note.locator('[data-inbox-row]').tap();
  await expect(link).toBeVisible();
  // The words stay a line of small text; the area a finger hits, above and under them, is not.
  const hit = await link.evaluate((a) => {
    const { height } = a.getBoundingClientRect();
    const area = getComputedStyle(a, '::after');
    return height - Number.parseFloat(area.top) - Number.parseFloat(area.bottom);
  });
  expect(hit).toBeGreaterThanOrEqual(44);
  await settled(page);
  const box = await link.boundingBox();
  if (!box) throw new Error('the link has no box');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height + 10);
  await expect(page).toHaveURL(new RegExp(`/s/${SESSIONS.cart.id}$`));
});

test('scrolling: a long page scrolls in its region; the header and the bar stay put; it ends at the bar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto('/settings?group=sessions');
  await expect(page.locator('#main')).toBeVisible();
  const region = page.locator('[data-page-scroll="page"]');
  const fit = () =>
    region.evaluate((el) => ({ over: el.scrollHeight - el.clientHeight, top: el.scrollTop }));
  expect((await fit()).over).toBeGreaterThan(0);
  const held = [page.locator('header[data-app-header]').first(), bar(page)];
  const tops = () => Promise.all(held.map(async (l) => (await l.boundingBox())?.y ?? -1));
  const was = await tops();
  // The bar says the page's name, before and after a scroll.
  const name = page.locator('header[data-app-header] [data-page-name]');
  await expect(name).toBeVisible();
  await scrollAt(page, await middleOf(page));
  expect((await fit()).top).toBeGreaterThan(0);
  await expect(name).toBeVisible();
  expect(await tops()).toEqual(was);
  expect((await frameFit(page)).y).toBe(0);
  // At the end: the last item and the usual gap, then the bar; nothing behind it, no band for it.
  const end = await region.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    const nav = document.querySelector('nav[data-phone-bar]');
    return {
      left: el.scrollHeight - el.clientHeight - el.scrollTop,
      gap: (nav?.getBoundingClientRect().top ?? 0) - el.getBoundingClientRect().bottom,
    };
  });
  expect(end.left).toBeLessThanOrEqual(1);
  expect(Math.abs(end.gap)).toBeLessThanOrEqual(1);
});

test('scrolling: on Sessions the list scrolls; its bar and the bar at the bottom stay put', async ({
  page,
}) => {
  const s = await api(page);
  const made: HostedSessionResponse['session'][] = [];
  try {
    for (const title of ['Scroll one', 'Scroll two', 'Scroll three', 'Scroll four']) {
      made.push(await s.start(title));
    }
    // Four lines of 44 px and their heading need 220 px: more than the bars leave of this.
    await page.setViewportSize({ width: 390, height: 290 });
    await page.goto('/sessions');
    const list = page.locator('[data-page-scroll="list"]');
    await expect(list).toBeVisible();
    for (const one of made) {
      await expect(list.locator(`[data-session-link][href$="/${one.id}"]`)).toBeAttached();
    }
    const fit = () =>
      list.evaluate((el) => ({ over: el.scrollHeight - el.clientHeight, top: el.scrollTop }));
    await settled(page);
    expect((await fit()).over).toBeGreaterThan(0);
    const held = [page.locator('[data-list-bar]'), bar(page)];
    const tops = () => Promise.all(held.map(async (l) => (await l.boundingBox())?.y ?? -1));
    const was = await tops();
    await scrollAt(page, await middleOf(page));
    await expect.poll(async () => (await fit()).top).toBeGreaterThan(0);
    expect(await tops()).toEqual(was);
    expect((await frameFit(page)).y).toBe(0);
  } finally {
    for (const one of made) await s.remove(one.id);
  }
});

test('scrolling: a page that breaks shows the error page, which scrolls to its last detail', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  // The session's answer shaped so its page throws as it draws (as tests/e2e/errors.e2e.ts does).
  await page.route(`**/api/sessions/${SESSIONS.search.id}`, (route) =>
    route.fulfill({ json: { session: null, items: [], work: null } }),
  );
  await page.goto(`/s/${SESSIONS.search.id}`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'This page could not be shown' }),
  ).toBeVisible();
  const last = page.locator('#main details dd').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  expect((await frameFit(page)).y).toBe(0);
});

test('New session: Runs in and the start options, whole at 393 px; the kind takes no bypass', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  try {
    await page.request.patch('/api/settings', { data: { sdkSessions: true } });
    await page.goto(`/sessions?new=1&folder=${encodeURIComponent(shop)}`);
    const dialog = page.getByRole('dialog', { name: 'New session' });
    // A phone starts it with the button, so nothing there is said of Enter; the prompt has room.
    await expect(dialog.getByText('that Vitrine keeps running.')).toBeVisible();
    await expect(dialog.getByText('Enter starts it.')).toBeHidden();
    await expect(dialog.getByText('⌘Enter')).toBeHidden();
    // Measured once the dialog has opened: it grows to its size.
    await settled(page);
    const words = await dialog
      .getByRole('textbox', { name: /prompt/i })
      .first()
      .boundingBox();
    expect(words?.height ?? 0).toBeGreaterThanOrEqual(110);
    expect(await dialog.getByRole('button', { name: /^Use the prompt: / }).count()).toBeLessThan(2);
    const part = dialog.getByTestId('start-options');
    await part.scrollIntoViewIfNeeded();
    expect((await part.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await part.click();
    const runsIn = dialog.getByRole('combobox', { name: 'Runs in' });
    expect((await runsIn.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await runsIn.click();
    await page.getByRole('option', { name: 'The Agent SDK' }).click();
    await expect(dialog.getByTestId('start-options-summary')).toContainText('The Agent SDK');
    await expect(dialog.getByTestId('start-option-refused')).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Permissions' }).click();
    const bypass = page.getByRole('option', { name: 'Bypass permissions' });
    await expect(bypass).toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('option', { name: 'Plan only' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Effort' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeInViewport();
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    expect(await sideways(page)).toBe(0);
  } finally {
    await page.request.patch('/api/settings', { data: { sdkSessions: false } });
  }
});

test('New session opened on a ticket: the focused Ticket button on screen at 393 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const key = WORK_ITEMS.checkout.key;
  await page.goto(`/sessions?new=1&folder=${encodeURIComponent(shop)}&ticket=${key}`);
  const dialog = page.getByRole('dialog', { name: 'New session' });
  const field = dialog.getByRole('combobox', { name: 'Ticket' });
  await expect(field).toBeFocused();
  await expect(field).toContainText(key);
  // Settled: opened, its actions at the foot, its form filled.
  await expect(dialog.getByRole('button', { name: 'Start session' })).toBeEnabled();
  await dialog.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished));
  });
  await expect(field).toBeInViewport({ ratio: 1 });
  await expect(field).toBeFocused();
});

/** One finger from the row's right part (`inset` px in), `dx` sideways and `dy` down, in steps, then lifted. */
async function drag(page: Page, row: Locator, dx: number, dy = 0, inset = 40) {
  await row.scrollIntoViewIfNeeded();
  const at = async () => {
    const box = await row.boundingBox();
    if (!box) throw new Error('the row is not on screen');
    return { x: box.x + box.width - inset, y: box.y + box.height / 2 };
  };
  // While a page's view transition runs, a touch lands on the document and not on the row.
  await expect
    .poll(async () => {
      const point = await at();
      return row.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), point);
    })
    .toBe(true);
  const from = await at();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove', x: number, y: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y }] });
  await touch('touchStart', from.x, from.y);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', from.x + (dx * i) / 10, from.y + (dy * i) / 10);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/**
 * Taps the Undo of the toast that says `text`, once the toast stands still: it slides in for 0.4 s,
 * and a finger put down meanwhile lifts beside the button, so the press is lost.
 */
async function undo(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast]', { hasText: text });
  await expect(toast).toHaveAttribute('data-mounted', 'true');
  await toast.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished));
  });
  await toast.getByRole('button', { name: 'Undo' }).tap();
}

test('a swipe to the left: the main action on To do, Dismiss in the Inbox, each with Undo; a short one and a scroll do nothing', async ({
  page,
}) => {
  const text = 'Order the paper bags';
  const made = await page.request.post(`/api/sessions/${SESSIONS.checkout.id}/records`, {
    data: { kind: 'action', actionKind: 'manual', text },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { id } = ((await made.json()) as RecordResponse).record;
  const title = 'The bags have come';
  const sent = await page.request.post('/api/inbox', { data: { title } });
  expect(sent.ok(), await sent.text()).toBe(true);
  try {
    await page.goto('/todo');
    const item = page.locator(`li[data-todo="${id}"]`);
    // Which of the finger's moves the page kept from the browser.
    await page.evaluate(() => {
      const kept: boolean[] = [];
      window.addEventListener('touchmove', (e) => kept.push(e.defaultPrevented), { passive: true });
      Object.assign(window, { kept });
    });
    const kept = () =>
      page.evaluate(() => (window as unknown as { kept: boolean[] }).kept.splice(0));
    await expect(item).toHaveAttribute('data-swipe', 'rest');
    await drag(page, item, -70);
    await expect(item).toHaveAttribute('data-swipe', 'rest');
    await kept();
    await drag(page, item, 0, -120);
    await expect(item).toHaveAttribute('data-swipe', 'rest');
    await expect(item).toBeVisible();
    expect(await kept(), 'a scroll is the browser’s').not.toContain(true);
    await drag(page, item, -240);
    await expect(item).toHaveCount(0);
    // Else the browser runs on with a fling nobody sees, and takes the tap on Undo to stop it.
    const swiped = await kept();
    expect(swiped.length).toBeGreaterThan(0);
    expect(swiped, 'a swipe is the row’s').not.toContain(false);
    await undo(page, text);
    await expect(item).toBeVisible();

    await page.goto('/inbox');
    const note = page.locator('li[data-notification]').filter({ hasText: title });
    await drag(page, note, -240);
    await expect(note).toHaveCount(0);
    await undo(page, 'Dismissed');
    await expect(note).toBeVisible();
    // The row's menu is still its long press's.
    await longPress(page, note.locator('[data-inbox-row]'));
    await page.locator('[data-sheet-entry="dismiss"]').tap();
    await expect(note).toHaveCount(0);
  } finally {
    await page.request.post('/api/todo/close', { data: { ids: [id], state: 'dropped' } });
  }
});

test('Sessions asks for the brief board first, the whole one after; another page for the whole one', async ({
  page,
}) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/sessions') asked.push(url.search);
  });
  await page.goto('/sessions');
  await expect(bar(page)).toBeVisible();
  // The bar's count is the brief board's.
  await expect(bar(page).locator('[data-bar-entry="todo"]')).toContainText(/\d+/);
  expect(asked[0]).toBe('?brief=1');
  await expect.poll(() => asked.includes('')).toBe(true);
  asked.length = 0;
  await page.goto('/todo');
  await expect(bar(page)).toBeVisible();
  expect(asked[0]).toBe('');
});

test('a long title takes two lines, then an ellipsis: in the list, the session’s bar and its page’s header', async ({
  page,
}) => {
  const s = await api(page);
  const long =
    'Round the totals once per region and say in the export which rate each of the lines was rounded with, for every shop';
  const made = await s.start(long);
  /** How many lines a title takes, and whether more of it is cut. */
  const lines = (title: Locator) =>
    title.evaluate((el) => {
      const tall = Number.parseFloat(getComputedStyle(el).lineHeight);
      return {
        shown: Math.round(el.clientHeight / tall),
        cut: el.scrollHeight > el.clientHeight + 1,
      };
    });
  try {
    await page.goto('/sessions');
    const row = page.locator('li', {
      has: page.locator(`[data-session-link][href$="/${made.id}"]`),
    });
    // One line in the list; the whole title in the session's own bar.
    await expect(row.locator('[data-line-words]')).toHaveCSS('white-space', 'nowrap');

    await page.goto(`/sessions/${made.id}`);
    const title = page.locator('[data-terminal-bar] [data-terminal-title]');
    await expect(title).toBeVisible();
    expect(await lines(title)).toEqual({ shown: 2, cut: true });
    // Two lines fit the bar, which is as tall as before.
    const head = await page.locator('[data-terminal-bar]').boundingBox();
    const box = await title.boundingBox();
    expect(Math.round(head?.height ?? 0)).toBe(48);
    expect(box?.y ?? 0).toBeGreaterThanOrEqual(head?.y ?? 0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
      (head?.y ?? 0) + (head?.height ?? 0),
    );

    await page.goto(`/s/${SESSIONS.checkout.id}`);
    const own = page.locator('[data-app-header] [data-switcher-title]');
    await expect(own).toBeVisible();
    expect(await own.evaluate((el) => getComputedStyle(el).webkitLineClamp)).toBe('2');
    expect(await sideways(page)).toBeLessThanOrEqual(0);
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
  // Open (1), not still connecting (0): what is compared below is each stream's state.
  await expect
    .poll(async () => {
      const states = await streams();
      return states.length > 0 && states.every((state) => state === 1);
    })
    .toBe(true);
  const before = await streams();
  // Hidden, then shown again; `left`: put away whole and brought back, as from the browser's cache.
  const hideAndShow = async (left: boolean) => {
    await page.evaluate((left) => {
      const say = (state: 'hidden' | 'visible') => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => state,
        });
        Object.defineProperty(document, 'hidden', {
          configurable: true,
          get: () => state === 'hidden',
        });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      say('hidden');
      if (left) window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      say('visible');
      if (left) window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    }, left);
  };
  // A page on the Mac (not a paired device), hidden for a moment, neither closed nor opened one:
  // anything that would is given time to run.
  await hideAndShow(false);
  await page.waitForTimeout(300);
  expect(await streams()).toEqual(before);
  // One that was left let its streams go to the browser's other tabs, and has as many again.
  await hideAndShow(true);
  await expect
    .poll(async () => {
      const states = await streams();
      const closed = states.filter((state) => state === 2).length;
      return { closed, live: states.length - closed };
    })
    .toEqual({ closed: before.length, live: before.length });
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

test.describe('at a desk', () => {
  test.use({ viewport: { width: 1280, height: 600 }, hasTouch: false, isMobile: false });

  test('scrolling: the document scrolls as on main; no phone frame, no region', async ({
    page,
  }) => {
    await page.goto('/settings?group=sessions');
    await expect(page.locator('#main')).toBeVisible();
    const state = () =>
      page.evaluate(() => ({
        frame: document.documentElement.hasAttribute('data-phone-frame'),
        over: document.documentElement.scrollHeight - window.innerHeight,
        overflow: getComputedStyle(document.documentElement).overflowY,
      }));
    expect(await state()).toMatchObject({ frame: false, overflow: 'visible' });
    expect((await state()).over).toBeGreaterThan(0);
    await page.mouse.move(640, 300);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  });
});

/** A hosted session as the server has it: its status ('busy' while the fake claude works). */
async function hostedOf(page: Page, id: string) {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const res = await page.request.get('/api/hosted-sessions', {
    headers: { 'X-Vitrine-Token': token },
  });
  const { sessions } = (await res.json()) as HostedSessionsResponse;
  return sessions.find((s) => s.id === id);
}
const statusOf = async (page: Page, id: string) => (await hostedOf(page, id))?.status ?? null;
/** Waits until the fake claude has started (its transcript's id is known), so a prompt reaches it. */
const started = (page: Page, id: string) =>
  expect
    .poll(async () => (await hostedOf(page, id))?.claudeSessionId ?? null, { timeout: 15_000 })
    .not.toBeNull();

/** The text box's size and whether its text scrolls inside it. */
const boxSize = (page: Page) =>
  page.locator('[data-phone-row] [data-chat-input]').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { width: r.width, height: r.height, scroll: el.scrollHeight, client: el.clientHeight };
  });

test.describe('the chat’s prompt row on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 } });

  test('three controls; one line when empty, six lines then scrolling; the + sheet; Interrupt as Claude works', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const s = await api(page);
    const made = await s.start('Phone box');
    try {
      await page.goto(`/sessions/${made.id}?pane=chat`);
      await started(page, made.id);
      const row = page.locator('[data-phone-row]');
      await expect(row).toBeVisible({ timeout: 15_000 });
      // Exactly three controls: +, the text box, Send.
      await expect(row.locator(':scope > *')).toHaveCount(3);
      await expect(row.locator('[data-phone-plus]')).toBeVisible();
      await expect(row.getByRole('button', { name: 'Send' })).toBeVisible();
      const input = row.locator('[data-chat-input]');

      // Empty: the full width less two buttons, one line high, the placeholder on that one line.
      const empty = await boxSize(page);
      expect(empty.width).toBeGreaterThanOrEqual(240);
      expect(empty.height).toBeLessThanOrEqual(48);
      expect(empty.scroll).toBe(empty.client);

      // Six lines grow it, with nothing to scroll; a seventh scrolls inside it, no taller.
      await input.fill('one\ntwo\nthree\nfour\nfive\nsix');
      const six = await boxSize(page);
      expect(six.height).toBeGreaterThan(empty.height * 3);
      expect(six.scroll).toBeLessThanOrEqual(six.client);
      await input.fill('one\ntwo\nthree\nfour\nfive\nsix\nseven');
      const seven = await boxSize(page);
      expect(seven.scroll).toBeGreaterThan(seven.client);
      expect(Math.abs(seven.height - six.height)).toBeLessThanOrEqual(1);
      await input.fill('');

      // A second line: the text has the whole width, the three buttons a row under it.
      const boxes = async () => {
        const [field, plus, speak, send] = await Promise.all([
          input.boundingBox(),
          row.locator('[data-phone-plus]').boundingBox(),
          row.getByRole('button', { name: /^Speak/ }).boundingBox(),
          row.getByRole('button', { name: 'Send' }).boundingBox(),
        ]);
        if (!field || !plus || !send) throw new Error('the row is not whole');
        return { field, plus, speak, send };
      };
      await input.fill('Lay out the cart');
      const beside = await boxes();
      expect(beside.field.height).toBeLessThanOrEqual(48);
      expect(Math.abs(beside.plus.y - beside.field.y)).toBeLessThanOrEqual(2);
      // One field holds all three: the text starts where "+" ends and stops where Send starts.
      expect(Math.abs(beside.field.x - beside.plus.x - beside.plus.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(beside.field.x + beside.field.width - beside.send.x)).toBeLessThanOrEqual(1);
      await input.focus();
      await input.fill('Lay out the cart again with the totals at its right');
      const under = await boxes();
      const whole = await row.boundingBox();
      expect(Math.abs(under.field.width - (whole?.width ?? 0))).toBeLessThanOrEqual(1);
      for (const button of [under.plus, under.speak, under.send]) {
        if (!button) continue;
        expect(button.y).toBeGreaterThanOrEqual(under.field.y + under.field.height);
        expect(Math.abs(button.y - under.send.y)).toBeLessThanOrEqual(1);
        expect(button.height).toBeGreaterThanOrEqual(44);
      }
      await expect(input).toBeFocused();
      await input.fill('Lay out');
      expect((await boxes()).field).toEqual(beside.field);
      await input.fill('');

      // + opens the sheet: the desk's buttons as entries; Set aside disabled with nothing written.
      await row.locator('[data-phone-plus]').tap();
      const sheet = page.locator('[data-sheet-menu]');
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('[data-sheet-entry]')).toHaveCount(3);
      await expect(sheet.locator('[data-sheet-entry="attach"]')).toContainText('Attach a file');
      await expect(sheet.locator('[data-sheet-entry="saved"]')).toContainText('Saved prompts');
      await expect(sheet.locator('[data-sheet-entry="setAside"]')).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);

      // While the fake claude works and the box is empty, the right button is Interrupt.
      await input.fill('work 20');
      await row.getByRole('button', { name: 'Send' }).tap();
      await expect(input).toHaveValue('');
      await expect.poll(() => statusOf(page, made.id), { timeout: 15_000 }).toBe('busy');
      await expect(row.getByRole('button', { name: 'Interrupt' })).toBeVisible();
      await expect(row.locator(':scope > *')).toHaveCount(3);
      const state = page.locator('[data-phone-state]');
      await expect(state).toContainText('Working');
      await expect(state.locator('[data-phone-line-stop]')).toHaveCount(0);

      // With text it is Send, Interrupt moves to the state line, and the note says it waits.
      await input.fill('and then rye');
      await expect(row.getByRole('button', { name: 'Send' })).toBeEnabled();
      await expect(row.getByRole('button', { name: 'Interrupt' })).toHaveCount(0);
      const lineStop = state.locator('[data-phone-line-stop]');
      await expect(lineStop).toHaveText('Interrupt');
      const hit = await lineStop.boundingBox();
      expect(hit?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(page.locator('[data-phone-note]')).toHaveText(
        'Claude works: a message now waits its turn',
      );
      await lineStop.tap();
      await expect.poll(() => statusOf(page, made.id), { timeout: 15_000 }).not.toBe('busy');
      await expect(page.locator('[data-phone-state]')).toHaveCount(0);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    } finally {
      await s.remove(made.id);
    }
  });
});

/** A hosted session with a conversation long enough to scroll, its chat open on the phone. */
async function chatWithCards(page: Page, title: string) {
  const s = await api(page);
  const made = await s.start(title);
  await started(page, made.id);
  const sid = (await hostedOf(page, made.id))?.claudeSessionId ?? '';
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path ?? '';
  // The seeded folders (seed.ts): <root>/work/shop, <root>/claude, <root>/vitrine.
  const root = dirname(dirname(shop));
  const folder = join(root, 'claude', 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'));
  mkdirSync(folder, { recursive: true });
  const transcript = join(folder, `${sid}.jsonl`);
  const rows = Array.from({ length: 24 }, (_, i) => {
    const mine = i % 2 === 0;
    return {
      sessionId: sid,
      cwd: shop,
      isSidechain: false,
      parentUuid: null,
      type: mine ? 'user' : 'assistant',
      uuid: `card-${i}`,
      timestamp: new Date(Date.now() - (24 - i) * 1000).toISOString(),
      message: mine
        ? { role: 'user', content: `What about loaf ${i}?` }
        : {
            id: `msg_card_${i}`,
            role: 'assistant',
            model: 'claude-haiku-5-5',
            content: [{ type: 'text', text: `Loaf ${i} needs one more hour in the basket.` }],
          },
    };
  });
  writeFileSync(transcript, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  // The hook secret: made by the server on the first hook it hears (one without it is refused).
  expect((await page.request.post('/api/hooks/PermissionRequest', { data: {} })).status()).toBe(
    403,
  );
  const secret = readFileSync(join(root, 'vitrine', 'hooks', 'token'), 'utf8').trim();
  await page.goto(`/sessions/${made.id}?pane=chat`);
  await expect(page.locator('[data-phone-row]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-chat-rows]')).toContainText('Loaf 23', { timeout: 15_000 });
  return {
    remove: () => s.remove(made.id),
    /** A question the session recorded, as `vitrine question` does; its id. */
    question: async (text: string, options: string[]) => {
      let id = '';
      // Taken once the board knows the session (its transcript is read within moments).
      await expect(async () => {
        const res = await page.request.post(`/api/sessions/${sid}/records`, {
          data: { kind: 'question', text, options },
        });
        expect(res.status(), await res.text()).toBe(201);
        id = ((await res.json()) as RecordResponse).record.id;
      }).toPass({ timeout: 15_000 });
      return id;
    },
    /** Claude Code's PermissionRequest hook, held until the owner answers. */
    ask: (command: string, input: object = {}) =>
      page.request.post('/api/hooks/PermissionRequest', {
        headers: { 'X-Vitrine-Hook': secret },
        timeout: 60_000,
        data: {
          session_id: sid,
          transcript_path: transcript,
          cwd: shop,
          hook_event_name: 'PermissionRequest',
          permission_mode: 'default',
          tool_name: 'Bash',
          tool_input: { command },
          permission_suggestions: [
            {
              type: 'addRules',
              rules: [{ toolName: 'Bash', ruleContent: 'bake *' }],
              behavior: 'allow',
              destination: 'localSettings',
            },
          ],
          ...input,
        },
      }),
  };
}

const decided = async (res: Promise<APIResponse>) =>
  ((await (await res).json()) as { hookSpecificOutput: { decision: unknown } }).hookSpecificOutput
    .decision;

/** Where an element ends at the bottom, and its height, in px of the window. */
const bottomOf = async (at: Locator) => {
  const box = await at.boundingBox();
  if (!box) throw new Error('not on screen');
  return { bottom: box.y + box.height, top: box.y, height: box.height, right: box.x + box.width };
};

test.describe('what waits on the owner, in the chat on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 } });

  const up = (page: Page) => page.locator('[data-card-sheet="open"]');
  const line = (page: Page) => page.locator('[data-card-line]');

  test('an answer keeps the whole width: its more button stands under the last line', async ({
    page,
  }) => {
    const chat = await chatWithCards(page, 'Phone answer');
    try {
      const row = page.locator('[data-chat-rows] > li', { hasText: 'Loaf 23' });
      const words = row.locator('[data-chat-text]');
      const more = await bottomOf(row.locator('[data-row-more]'));
      expect((await words.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(340);
      expect(more.height).toBeGreaterThanOrEqual(44);
      expect(more.top).toBeGreaterThanOrEqual((await bottomOf(words)).bottom - 12);
      expect(more.right).toBeLessThanOrEqual(393);

      // Under an earlier answer it takes no row: its dots stand in the gap to the next message. All
      // read at once, as the conversation may still be scrolling to its end; and once the row is
      // drawn: until then it holds a height of its own (content-visibility).
      const read = () =>
        page.locator('[data-chat-rows]').evaluate((list) => {
          const rowWith = (words: string) =>
            [...list.children].find((el) => el.textContent?.includes(words));
          const at = (el: Element | null | undefined) => {
            if (!el) throw new Error('not in the conversation');
            const { top, bottom, height } = el.getBoundingClientRect();
            return { top, bottom, height };
          };
          const earlier = rowWith('Loaf 21');
          return {
            said: at(earlier?.querySelector('[data-chat-text]')),
            button: at(earlier?.querySelector('[data-row-more]')),
            dots: at(earlier?.querySelector('[data-row-more] svg')),
            next: at(rowWith('What about loaf 22?')),
          };
        });
      await expect
        .poll(async () => {
          const { next, said } = await read();
          return next.top - said.bottom;
        })
        .toBeLessThanOrEqual(24);
      const { said, button, dots, next } = await read();
      expect(dots.top).toBeGreaterThanOrEqual(said.bottom - 1);
      expect(dots.bottom).toBeLessThanOrEqual(next.top);
      expect(button.height).toBeGreaterThanOrEqual(44);
    } finally {
      await chat.remove();
    }
  });

  test('a question is a sheet; the conversation scrolls above it; Later, a tap outside and a swipe leave one line; answered from the sheet', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const chat = await chatWithCards(page, 'Phone question');
    const text = 'May the new opening hours go on the front page?';
    const long =
      'Yes: put the new opening hours on the front page and in the footer of every receipt';
    try {
      const talk = page.locator('[data-chat-view] [data-code-root]');
      await chat.question(text, [long, 'No: leave them']);
      const sheet = up(page);
      await expect(sheet).toBeVisible({ timeout: 15_000 });
      await expect(sheet).toContainText(text);
      await expect(bar(page)).toBeHidden();
      // On the bottom edge, no taller than 85% of the page, with nothing past its right edge.
      await expect.poll(async () => Math.round((await bottomOf(sheet)).bottom)).toBe(852);
      expect((await bottomOf(sheet)).height).toBeLessThanOrEqual(852 * 0.85 + 1);
      const option = sheet.getByRole('button', { name: long });
      expect((await bottomOf(option)).right).toBeLessThanOrEqual(393);
      expect(await option.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect((await option.boundingBox())?.width ?? 0).toBeGreaterThan(320);
      // The conversation's last line is read above the sheet, and the conversation scrolls.
      const last = page.locator('[data-chat-rows] > li').last();
      await expect
        .poll(async () => (await bottomOf(last)).bottom - (await bottomOf(sheet)).top)
        .toBeLessThanOrEqual(0);
      const before = await talk.evaluate((el) => el.scrollTop);
      await page.mouse.move(196, 180);
      await page.mouse.wheel(0, -400);
      await expect.poll(() => talk.evaluate((el) => el.scrollTop)).toBeLessThan(before);
      await expect(sheet).toBeVisible();

      // Later: one line directly above the box's row, the box and the bar back in use.
      await sheet.getByRole('textbox').fill('Only on Sundays');
      await sheet.getByRole('button', { name: 'Later' }).tap();
      await expect(up(page)).toHaveCount(0);
      await expect(line(page)).toBeVisible();
      await expect(line(page)).toContainText('A question waits');
      const row = page.locator('[data-phone-row]');
      expect((await bottomOf(line(page))).bottom).toBeLessThanOrEqual((await bottomOf(row)).top);
      await expect(bar(page)).toBeVisible();
      await expect(row.locator('[data-chat-input]')).toBeEditable();

      // A tap brings it back with what was written; a tap on the conversation puts it away.
      await line(page).tap();
      await expect(sheet.getByRole('textbox')).toHaveValue('Only on Sundays');
      await expect.poll(async () => Math.round((await bottomOf(sheet)).bottom)).toBe(852);
      await page.touchscreen.tap(196, 180);
      await expect(up(page)).toHaveCount(0);
      await expect(line(page)).toBeVisible();

      // A swipe down on its head puts it away as well.
      await line(page).tap();
      await expect.poll(async () => Math.round((await bottomOf(sheet)).bottom)).toBe(852);
      await drag(page, sheet.locator('[data-card-head]'), 0, 220, 196);
      await expect(up(page)).toHaveCount(0);

      // Put away by something else while a finger holds it lower, it comes back in its place.
      await line(page).tap();
      await expect.poll(async () => Math.round((await bottomOf(sheet)).bottom)).toBe(852);
      const head = await bottomOf(sheet.locator('[data-card-head]'));
      const cdp = await page.context().newCDPSession(page);
      const hold = (type: 'touchStart' | 'touchMove', by: number) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: [{ x: 196, y: head.top + 12 + by }],
        });
      await hold('touchStart', 0);
      for (let by = 10; by <= 60; by += 10) await hold('touchMove', by);
      await expect.poll(async () => (await bottomOf(sheet)).bottom).toBeGreaterThan(880);
      await sheet.getByRole('button', { name: 'Later' }).evaluate((el: HTMLElement) => el.click());
      await expect(up(page)).toHaveCount(0);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
      await line(page).tap();
      await expect.poll(async () => Math.round((await bottomOf(sheet)).bottom)).toBe(852);
      await page.touchscreen.tap(196, 180);
      await expect(up(page)).toHaveCount(0);

      // Answered from the sheet: an option fills the field and brings no keyboard up.
      await line(page).tap();
      await sheet.getByRole('button', { name: 'No: leave them' }).tap();
      await expect(sheet.getByRole('textbox')).toHaveValue('No: leave them');
      await expect(sheet.getByRole('textbox')).not.toBeFocused();
      await sheet.getByRole('button', { name: /^Send now/ }).tap();
      await expect(up(page)).toHaveCount(0);
      await expect(line(page)).toHaveCount(0);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    } finally {
      await chat.remove();
    }
  });

  test('a long command scrolls inside the sheet under its buttons; the reason stays above the keyboard; while the owner writes only the line tells', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const chat = await chatWithCards(page, 'Phone permission');
    try {
      const command = Array.from({ length: 60 }, (_, i) => `bake loaf-${i} --slowly`).join(' && ');
      // As the sheet rises its buttons take no press: a tap may have been meant for the box or the bar.
      await page.evaluate(() => {
        const look = () => {
          const button = document.querySelector(
            '[data-card-sheet="open"] [data-card-footer] button',
          );
          if (!button) requestAnimationFrame(look);
          else document.body.dataset.firstPress = getComputedStyle(button).pointerEvents;
        };
        look();
      });
      let answer = chat.ask(command);
      const sheet = up(page);
      await expect(sheet).toBeVisible({ timeout: 15_000 });
      const allow = sheet.getByRole('button', { name: 'Allow once' });
      await expect(page.locator('body')).toHaveAttribute('data-first-press', 'none');
      await expect(sheet).not.toHaveAttribute('data-settling', '');
      await expect.poll(async () => Math.round((await bottomOf(sheet)).bottom)).toBe(852);
      const at = await bottomOf(allow);
      expect(at.bottom).toBeLessThanOrEqual(852);
      expect(at.height).toBeGreaterThanOrEqual(44);
      const body = sheet.locator('[data-card-scroll]').first();
      expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
      expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await body.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await expect(sheet.getByRole('button', { name: /^Always allow/ })).toBeInViewport();
      expect((await bottomOf(allow)).bottom).toBe(at.bottom);

      // The keyboard, as the visual viewport tells of it: the sheet and the field stand above it.
      await sheet.getByRole('button', { name: 'Deny…' }).tap();
      const reason = sheet.getByLabel('Why you deny it');
      await expect(reason).toBeFocused();
      await page.evaluate(() => {
        const view = window.visualViewport;
        if (!view) throw new Error('no visual viewport');
        Object.defineProperty(view, 'height', { configurable: true, get: () => 516 });
        view.dispatchEvent(new Event('resize'));
      });
      await expect.poll(async () => Math.round((await bottomOf(sheet)).bottom)).toBe(516);
      const field = await bottomOf(reason);
      expect(field.bottom).toBeLessThanOrEqual(516);
      expect(field.top).toBeGreaterThanOrEqual((await bottomOf(sheet)).top);
      await reason.fill('Not today');
      await sheet.getByRole('button', { name: 'Deny', exact: true }).tap();
      expect(await decided(answer)).toEqual({ behavior: 'deny', message: 'Not today' });
      await expect(up(page)).toHaveCount(0);
      await expect(line(page)).toHaveCount(0);
      await page.evaluate(() => {
        const view = window.visualViewport;
        if (!view) return;
        Reflect.deleteProperty(view, 'height');
        view.dispatchEvent(new Event('resize'));
      });

      // Writing in the box: the sheet does not rise over it, the line tells, and a tap opens it.
      const input = page.locator('[data-phone-row] [data-chat-input]');
      await input.fill('Half a thought');
      await expect(input).toBeFocused();
      answer = chat.ask('bake rye');
      await expect(line(page)).toBeVisible({ timeout: 15_000 });
      await expect(line(page)).toContainText('Run a command?');
      await expect(up(page)).toHaveCount(0);
      await expect(input).toBeFocused();
      await line(page).tap();
      await sheet.getByRole('button', { name: 'Allow once' }).tap();
      expect(await decided(answer)).toEqual({ behavior: 'allow' });
      await expect(line(page)).toHaveCount(0);
      await expect(input).toHaveValue('Half a thought');
    } finally {
      await chat.remove();
    }
  });

  test('questions: the title on the line of Later, one corner for all rows, the own answer a row', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const chat = await chatWithCards(page, 'Phone rows');
    try {
      const long = 'It keeps for a week, and it needs a day more in the basket before it is baked.';
      const answer = chat.ask('', {
        tool_name: 'AskUserQuestion',
        tool_input: {
          questions: [
            {
              question: 'Which loaf first?',
              header: 'Loaf',
              multiSelect: false,
              options: [{ label: 'Rye', description: long }, { label: 'Wheat' }],
            },
          ],
        },
        permission_suggestions: [],
      });
      const sheet = up(page);
      await expect(sheet).toContainText('Which loaf first?', { timeout: 15_000 });
      await expect(sheet).not.toHaveAttribute('data-settling', '');
      await expect.poll(async () => Math.round((await bottomOf(sheet)).bottom)).toBe(852);
      const title = await bottomOf(sheet.locator('[data-card-title]'));
      const later = await bottomOf(sheet.getByRole('button', { name: 'Later' }));
      await expect(sheet.getByText('Claude asks you', { exact: true })).toHaveCount(1);
      expect(title.top).toBeGreaterThanOrEqual(later.top - 2);
      expect(title.bottom).toBeLessThanOrEqual(later.bottom + 2);

      const rows = sheet.getByRole('radio');
      await expect(rows).toHaveCount(3);
      const corners = await rows.evaluateAll((all) =>
        all.map((el) => getComputedStyle(el).borderRadius),
      );
      expect(corners).toEqual(['6px', '6px', '6px']);
      // No open field until it is asked for; then 44 px of it, with the caret in it.
      const own = sheet.getByRole('textbox');
      await expect(own).toHaveCount(0);
      await rows.filter({ hasText: 'Something else' }).tap();
      await expect(own).toBeFocused();
      expect((await bottomOf(own)).height).toBeGreaterThanOrEqual(44);
      await own.fill('The spelt one');
      await sheet.getByRole('button', { name: 'Send answers' }).tap();
      expect(await decided(answer)).toMatchObject({
        behavior: 'allow',
        updatedInput: { answers: { 'Which loaf first?': 'The spelt one' } },
      });
    } finally {
      await chat.remove();
    }
  });

  test('several at once: one shows at a time, and the line counts them', async ({ page }) => {
    test.setTimeout(90_000);
    const chat = await chatWithCards(page, 'Phone questions');
    try {
      const first = await chat.question('Which flour for the rye?', ['Whole', 'White']);
      const sheet = up(page);
      await expect(sheet).toContainText('Which flour for the rye?', { timeout: 15_000 });
      // The one being read stays as another comes.
      const second = await chat.question('Which day for the market?', ['Friday', 'Saturday']);
      const nth = sheet.locator('[data-card-nth]');
      await expect(nth).toHaveText(/ of 2$/, { timeout: 15_000 });
      await expect(sheet.getByRole('heading', { name: 'Which flour for the rye?' })).toBeVisible();
      const next = sheet.getByRole('button', { name: 'Next one' });
      const previous = sheet.getByRole('button', { name: 'Previous one' });
      await ((await next.isEnabled()) ? next : previous).tap();
      await expect(sheet.getByRole('heading', { name: 'Which day for the market?' })).toBeVisible();
      await expect(sheet.getByRole('heading', { name: 'Which flour for the rye?' })).toBeHidden();
      await sheet.getByRole('button', { name: 'Later' }).tap();
      await expect(line(page)).toContainText('A question waits, and 1 more');
      // Settled elsewhere: the line goes, and nothing opened by itself.
      const closed = await page.request.post('/api/todo/close', {
        data: { ids: [first, second], state: 'dropped' },
      });
      expect(closed.ok(), await closed.text()).toBe(true);
      await expect(line(page)).toHaveCount(0);
      await expect(up(page)).toHaveCount(0);
    } finally {
      await chat.remove();
    }
  });
});

test('an iPhone’s HEIC photo attached in the chat is kept as a JPEG, with its picture', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const s = await api(page);
  const made = await s.start('A photo');
  try {
    await page.goto(`/sessions/${made.id}?pane=chat`);
    await started(page, made.id);
    await expect(page.locator('[data-phone-row]')).toBeVisible({ timeout: 15_000 });
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: 'IMG_0001.HEIC',
        mimeType: 'image/heic',
        buffer: Buffer.from('\0\0\0\x14ftypheic\0\0\0\0heicinvented', 'latin1'),
      });
    const chip = page.locator('[data-attached="ready"]', { hasText: 'IMG_0001.HEIC' });
    await expect(chip).toBeVisible();
    await expect(chip.locator('img')).toHaveAttribute('src', /\/api\/chat\/attachments\/.+\.jpg$/);
    await chip.getByRole('button', { name: 'Remove IMG_0001.HEIC' }).tap();
    await expect(chip).toHaveCount(0);
  } finally {
    await s.remove(made.id);
  }
});

test.describe('a phone on its side', () => {
  // The screen too: the phone rule reads its shorter side, and the project's is a desktop's.
  test.use({ viewport: { width: 844, height: 390 }, screen: { width: 844, height: 390 } });

  test('a session fills the screen: no bar, one low header row, the key row on one line; the chat’s row in view; upright as before', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const s = await api(page);
    const made = await s.start('On its side');
    const html = page.locator('html');
    try {
      await page.goto(`/sessions/${made.id}?pane=terminal`);
      await shows(page, /fake claude \S+ ready/);
      await expect(html).toHaveAttribute('data-phone', '');
      await expect(html).toHaveAttribute('data-phone-landscape', 'session');
      await expect(bar(page)).toBeHidden();
      const head = page.locator('[data-terminal-bar]');
      expect((await head.boundingBox())?.height ?? 99).toBeLessThanOrEqual(41);
      const keys = page.locator('[data-key-row]');
      const tops = await keys
        .locator('[data-key]')
        .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
      expect(new Set(tops).size).toBe(1);
      const row = await keys.boundingBox();
      expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual(390);
      // The terminal takes the rest.
      const screen = await page.locator('.terminal-screen').first().boundingBox();
      expect(screen?.height ?? 0).toBeGreaterThan(270);

      await page.goto(`/sessions/${made.id}?pane=chat`);
      const input = page.locator('[data-phone-row] [data-chat-input]');
      await expect(input).toBeVisible({ timeout: 15_000 });
      await input.fill('one\ntwo\nthree\nfour\nfive');
      const box = await input.boundingBox();
      expect(box?.height ?? 999).toBeLessThanOrEqual(93);
      // The line of a keyboard's keys takes no room, as upright.
      const keysLine = await page.getByText(/^Enter sends/).boundingBox();
      expect(keysLine?.height ?? 99).toBeLessThanOrEqual(1);
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(390);
      await input.fill('');

      // Back is in the header; the list has the bar again.
      await head.getByRole('button', { name: 'Sessions', exact: true }).tap();
      await expect(html).toHaveAttribute('data-phone-landscape', 'page');
      await expect(
        page.getByRole('navigation', { name: 'Sessions running in Vitrine' }),
      ).toBeVisible();
      await expect(bar(page)).toBeVisible();

      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/sessions/${made.id}?pane=terminal`);
      await expect(head).toBeVisible();
      await expect(html).not.toHaveAttribute('data-phone-landscape');
      await expect(bar(page)).toBeVisible();
      expect((await head.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
    } finally {
      await s.remove(made.id);
    }
  });
});

test.describe('the chat’s prompt row at a desk', () => {
  test.use({
    viewport: { width: 1440, height: 900 },
    hasTouch: false,
    isMobile: false,
    userAgent: undefined,
  });

  test('the same three buttons while Claude works; no phone row', async ({ page }) => {
    test.setTimeout(90_000);
    const s = await api(page);
    const made = await s.start('Desk box');
    try {
      await page.goto(`/sessions/${made.id}?pane=chat`);
      await started(page, made.id);
      const input = page.locator('[data-chat-input]');
      await expect(input).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('html')).not.toHaveAttribute('data-phone', '');
      await expect(page.locator('[data-phone-row], [data-phone-plus]')).toHaveCount(0);
      const field = page.locator('[data-desk-row]');
      const row = field.locator('[data-box-row]');
      // One field: the text over its whole width (38 px), its buttons in a row under it (34 px),
      // 12 px off the window's foot.
      expect(Math.round((await field.boundingBox())?.height ?? 0)).toBe(73);
      expect((await input.boundingBox())?.width).toBe((await field.boundingBox())?.width);
      const foot = await field.evaluate((el) => {
        const pane = el.closest('[data-chat-view]') as Element;
        return pane.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;
      });
      expect(Math.round(foot)).toBe(12);
      // "+", Speak and Send in the box; Attach, Saved prompts and Set aside behind the "+".
      await expect(row.locator(':scope > button')).toHaveCount(3);
      await row.getByRole('button', { name: 'More for this message' }).click();
      for (const label of ['Attach a file', 'Saved prompts', 'Set aside this prompt']) {
        await expect(page.getByRole('menuitem', { name: new RegExp(`^${label}`) })).toBeVisible();
      }
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menuitem')).toHaveCount(0);
      await expect(row.getByRole('button', { name: 'More for this message' })).toBeFocused();
      await input.fill('work 20');
      await input.press('Enter');
      await expect.poll(() => statusOf(page, made.id), { timeout: 15_000 }).toBe('busy');
      // Interrupt takes Send's place: still three.
      await expect(row.getByRole('button', { name: 'Interrupt' })).toBeVisible();
      await expect(row.locator(':scope > button')).toHaveCount(3);
      await expect(row.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
      await expect(row.getByRole('button', { name: 'More for this message' })).toBeVisible();
      await expect(row.getByRole('button', { name: 'Speak', exact: true })).toBeVisible();
      await row.getByRole('button', { name: 'Interrupt' }).click();
      await expect.poll(() => statusOf(page, made.id), { timeout: 15_000 }).not.toBe('busy');
    } finally {
      await s.remove(made.id);
    }
  });
});
