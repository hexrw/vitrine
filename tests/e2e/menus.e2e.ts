// The rows' menus (docs/web.md, "Where an action lives") against the e2e server's session daemon
// and its fake claude: on the Sessions page a right-click on a running row offers Done, whose
// dialog archives it; the Archived view's menu brings it back; Keep awake from the menu; the same
// menu from Shift+F10 and from the row's "more" button, the focus back on the row after Esc; two
// rows chosen, one menu for both; and at 390 px the "more" button, always shown, opens it. On the
// board, a card's menu, and the Answer of a card that asks.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { openListView } from './column.ts';
import { OPEN_QUESTION } from './fixture.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

/**
 * Waits for an open menu's opening animation to end: it fades in, and a box read during it is the
 * one it keeps only while nothing moves it meanwhile.
 */
const atRest = (menu: Locator) =>
  menu.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished));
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
    list: async () =>
      (
        (await (
          await page.request.get('/api/hosted-sessions', { headers })
        ).json()) as HostedSessionsResponse
      ).sessions,
  };
}

test('a row’s menu: Done, Bring back, Keep awake, Shift+F10, the more button, two rows, 390 px', async ({
  page,
  browser,
  baseURL,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const s = await api(page);
  const made: HostedSession[] = [];
  for (const title of ['Menu one', 'Menu two']) made.push(await s.start(title));
  const [one, two] = made;
  if (!one || !two) throw new Error('not started');
  const field = async (id: string) => (await s.list()).find((x) => x.id === id);

  try {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const rowOf = (id: string) => nav.locator(`[data-session-link][href$="/${id}"]`);
    await expect(rowOf(one.id)).toBeVisible();
    const menu = page.getByRole('menu');

    // Archived is there, named, before anything is archived: Done has a place to look.
    const view = await openListView(page);
    await expect(view.getByRole('menuitemradio', { name: /^Archived/ })).toBeVisible();
    await page.keyboard.press('Escape');

    // A right-click on a running row: Done, with its key, opens the dialog; Archive archives.
    await rowOf(one.id).click({ button: 'right' });
    await expect(menu).toHaveAccessibleName('Actions for Menu one');
    // A right-click opens the stock context menu; the "more" button, below, the dropdown menu.
    await expect(menu).toHaveAttribute('data-slot', 'context-menu-content');
    const done = menu.getByRole('menuitem', { name: 'Done' });
    await expect(done).toHaveAttribute('aria-keyshortcuts', 'e');
    await done.click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByRole('heading', { name: 'Done with “Menu one”?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(rowOf(one.id)).toHaveCount(0);
    // The row left the list: the focus is on the next one (or the one before), not lost.
    await expect(nav.locator('[data-session-link]:focus')).toHaveCount(1);
    await expect.poll(async () => (await field(one.id))?.archivedAt ?? null).not.toBeNull();

    // The toast says where it went: Show archived, beside Undo, opens the Archived view, which
    // lists it; its menu brings it back, asleep.
    const toastItem = page.locator('[data-sonner-toast]', { hasText: 'Archived: Menu one' });
    await expect(toastItem.getByRole('button', { name: 'Undo' })).toBeVisible();
    await toastItem.getByRole('button', { name: 'Show archived' }).click();
    const chip = nav.getByRole('button', { name: 'Remove the filter Archived' });
    await expect(chip).toBeVisible();
    await rowOf(one.id).click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: 'Done' })).toHaveCount(0);
    await menu.getByRole('menuitem', { name: 'Bring back' }).click();
    await expect.poll(async () => (await field(one.id))?.archivedAt ?? null).toBeNull();
    await chip.click();
    await expect(rowOf(one.id)).toBeVisible();

    // Keep awake from the menu: the row's description (its tooltip) says so and what it means.
    const KEPT =
      /Kept awake: not put to sleep after \d+ h idle.*Keep awake in its menu turns it off\./;
    await expect(rowOf(two.id)).not.toHaveAccessibleDescription(KEPT);
    await rowOf(two.id).click({ button: 'right' });
    await menu.getByRole('menuitemcheckbox', { name: 'Keep awake' }).click();
    await expect.poll(async () => (await field(two.id))?.keepAwake).toBe(true);
    await expect(rowOf(two.id)).toHaveAccessibleDescription(KEPT);

    // Compact from the menu: a focus, then /compact typed into the idle session.
    await rowOf(two.id).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Compact' }).click();
    const compact = page.getByRole('dialog', { name: 'Compact “Menu two”?' });
    await compact.getByRole('textbox', { name: 'Focus' }).fill('the menus');
    await compact.getByRole('button', { name: 'Compact' }).click();
    await expect(page.getByText('Compacting: Menu two')).toBeVisible();
    await expect(compact).toHaveCount(0);

    // Copy last reply of a session that has none yet, from the Copy submenu by the mouse: the
    // toast says so, nothing is logged.
    const copy = page.getByRole('menuitem', { name: 'Copy', exact: true });
    const lastReply = page.getByRole('menuitem', { name: /^Last reply/ });
    await rowOf(one.id).click({ button: 'right' });
    // The menu grows in from its corner: hovered while it still does, Copy slides out from under
    // a still pointer and its submenu never opens.
    await menu.evaluate((el) =>
      Promise.all(el.getAnimations().map((a) => a.finished)).then(() => {}),
    );
    await copy.hover();
    await expect(lastReply).toHaveAttribute('aria-keyshortcuts', 'y');
    await lastReply.click();
    await expect(
      page.locator('[data-sonner-toast]', { hasText: 'No reply to copy yet' }),
    ).toBeVisible();

    // From the keyboard: Shift+F10 on the row opens the same menu; Esc gives the row the focus.
    await rowOf(two.id).focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu).toHaveAccessibleName('Actions for Menu two');
    await expect(menu.getByRole('menuitemcheckbox', { name: 'Keep awake' })).toBeChecked();
    // A submenu by the keys: → opens Copy's at its first entry, ← closes it back onto Copy.
    await copy.focus();
    await page.keyboard.press('ArrowRight');
    await expect(lastReply).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(lastReply).toHaveCount(0);
    await expect(copy).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(rowOf(two.id)).toBeFocused();

    // The row's visible "more" button opens it too.
    const rowItem = nav.locator('li', {
      has: page.locator(`[data-session-link][href$="/${two.id}"]`),
    });
    await rowItem.hover();
    const more = rowItem.getByRole('button', { name: 'Menu two: more' });
    await more.click();
    await expect(menu).toHaveAccessibleName('Actions for Menu two');
    await expect(menu).toHaveAttribute('data-slot', 'dropdown-menu-content');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    // Its submenu opens on a click too.
    await copy.click();
    await expect(page.getByRole('menuitem', { name: 'Folder path' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(more).toBeFocused();

    // Two rows chosen: the menu on one of them acts on both, and says so.
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await rowOf(one.id).click({ modifiers: [mod] });
    await rowOf(two.id).click({ modifiers: [mod] });
    await rowOf(two.id).click({ button: 'right' });
    await expect(menu).toHaveAccessibleName('Actions for 2 chosen');
    await expect(menu.getByText('2 chosen')).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Done with 2' }).click();
    await expect(dialog.getByRole('heading', { name: 'Done with 2 sessions?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await nav.getByRole('button', { name: 'Clear the choice' }).click();

    // 1440 by 900: the menu stays inside the window with room to spare, Remove included, from a
    // right-click and from the "more" button.
    await page.setViewportSize({ width: 1440, height: 900 });
    const rowOne = nav.locator('li', {
      has: page.locator(`[data-session-link][href$="/${one.id}"]`),
    });
    for (const open of [
      () => rowOf(one.id).click({ button: 'right' }),
      async () => {
        await rowOne.hover();
        await rowOne.getByRole('button', { name: 'Menu one: more' }).click();
      },
    ]) {
      await open();
      await expect(menu).toHaveAccessibleName('Actions for Menu one');
      await atRest(menu);
      const shown = await menu.boundingBox();
      const remove = await menu.getByRole('menuitem', { name: /^Remove/ }).boundingBox();
      expect(shown && shown.y >= 8 && shown.y + shown.height <= 900 - 8).toBe(true);
      expect(remove && remove.y >= 0 && remove.y + remove.height <= 900 - 8).toBe(true);
      await page.keyboard.press('Escape');
    }
    // A running session's menu, Claude idle in it, leaves room for three more entries of 32 px (as
    // Interrupt and Mark as read, while it works unread) in the 868 px it may take (the window less
    // 2rem): 772 px at most. At rest it takes about 709 px: 15 entries of 32 px, 3 of 64 px with a
    // line under the name, 3 separators and the menu's edge.
    await expect.poll(async () => (await field(two.id))?.status, { timeout: 15_000 }).toBe('idle');
    const openIdle = async () => {
      await rowOf(two.id).click({ button: 'right' });
      await expect(menu).toHaveAccessibleName('Actions for Menu two');
      // The page may learn of the idle a moment after the server says it: until then Compact is
      // disabled with its reason on a line of its own, which is not the menu being measured.
      await expect(menu.getByRole('menuitem', { name: 'Compact' })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
    };
    await openIdle();
    // Whether the idle came before or after the page opened decides whether the row is unread,
    // and so whether Mark as read is in its menu: the menu is measured read.
    const markRead = menu.getByRole('menuitem', { name: 'Mark as read' });
    if ((await markRead.count()) > 0) {
      await markRead.click();
      await expect(menu).toBeHidden();
      await openIdle();
    }
    await expect(markRead).toHaveCount(0);
    await atRest(menu);
    const height = Math.round((await menu.boundingBox())?.height ?? 900);
    console.log(`row menu of a running session at 1440×900: ${height} px of 868`);

    expect(868 - height).toBeGreaterThanOrEqual(3 * 32);
    // What is rarely needed is one step further, under More, with its key.
    await menu.getByRole('menuitem', { name: 'More', exact: true }).click();
    const under = page.getByRole('menu', { name: 'More', exact: true });
    await expect(under.getByRole('menuitem', { name: 'New session here' })).toBeVisible();
    await expect(under.getByRole('menuitem', { name: 'Remind me…' })).toBeVisible();
    await expect(under.getByRole('menuitem', { name: 'Make a routine from this…' })).toBeVisible();
    await expect(under.getByRole('menuitem', { name: 'Change icon…' })).toBeVisible();
    await expect(under.getByRole('menuitem', { name: 'Choose' })).toHaveAttribute(
      'aria-keyshortcuts',
      'x',
    );
    // It stands whole inside the window, off its edge as the menu is, though it opens beside one of
    // the menu's last entries.
    await atRest(under);
    const inside = await under.boundingBox();
    expect(inside && inside.y >= 8 && inside.y + inside.height <= 900 - 8).toBe(true);
    expect(await under.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    // How it goes on with nobody there is under another, On its own, which takes its place.
    await menu.getByRole('menuitem', { name: 'On its own' }).click();
    await expect(under).toBeHidden();
    const own = page.getByRole('menu', { name: 'On its own' });
    await expect(own.getByRole('menuitem', { name: 'Make long-living…' })).toBeVisible();
    await expect(
      own.getByRole('menuitemcheckbox', { name: 'Carry on after a limit' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // The terminal bar's menu has the same Copy submenu, with what copying from its terminal adds.
    await page.goto(`/sessions/${two.id}`);
    await page
      .locator('[data-terminal-bar]')
      .getByRole('button', { name: /: more$/ })
      .click();
    await copy.click();
    await expect(page.getByRole('menuitem', { name: /^Selection as shown/ })).toBeVisible();
    await expect(
      page.getByRole('menuitemcheckbox', { name: 'Selections copy as shown' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.goto('/sessions');

    // On a phone the "more" button shows without a hover and opens the menu.
    const phone = await browser.newContext({
      baseURL,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    try {
      const small = await phone.newPage();
      await small.goto('/sessions');
      const phoneMore = small
        .getByRole('navigation', { name: 'Sessions running in Vitrine' })
        .getByRole('button', { name: 'Menu one: more' });
      await expect(phoneMore).toBeVisible();
      expect(await phoneMore.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
      expect((await phoneMore.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await phoneMore.tap();
      await expect(
        small
          .getByRole('menu', { name: 'Actions for Menu one' })
          .or(small.getByRole('dialog', { name: 'Actions for Menu one' })),
      ).toBeVisible();
      // The sheet lists what the desk keeps under More, each entry one tap away.
      await small.getByRole('button', { name: 'Change icon…' }).tap();
      await expect(small.getByRole('dialog', { name: 'Change icon' })).toBeVisible();
    } finally {
      await phone.close();
    }
    // A window of 390 px with a mouse: it takes the time's place under the pointer, and its menu
    // stands inside the window.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/sessions');
    const narrowMore = nav.getByRole('button', { name: 'Menu one: more' });
    await rowOf(one.id).hover();
    await expect(narrowMore).toHaveCSS('opacity', '1');
    await narrowMore.click();
    await expect(menu).toHaveAccessibleName('Actions for Menu one');
    await atRest(menu);
    const box = await menu.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
    await page.keyboard.press('Escape');

    // 390 px, a session open: its title in the bar shows whole, not cut to a few letters.
    await page.goto(`/sessions/${one.id}`);
    const title = page.locator('[data-terminal-title]');
    await expect(title).toHaveText('Menu one');
    const fits = await title.evaluate((el) => {
      const whole = el.scrollWidth <= el.clientWidth;
      // The room it has: what a long title would show of itself.
      const words = el.textContent;
      el.textContent = 'A title of many words '.repeat(6);
      const room = el.clientWidth;
      el.textContent = words;
      return { whole, room };
    });
    expect(fits).toMatchObject({ whole: true });
    expect(fits.room).toBeGreaterThanOrEqual(96);
    expect(problems).toEqual([]);
  } finally {
    for (const m of made) await s.remove(m.id);
  }
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  test('a row’s submenu opens on a tap, and its entry runs on a tap', async ({ page }) => {
    const s = await api(page);
    const made = await s.start('Touch row');
    try {
      await page.goto('/sessions');
      const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
      const item = nav.locator('li', {
        has: page.locator(`[data-session-link][href$="/${made.id}"]`),
      });
      await item.getByRole('button', { name: 'Touch row: more' }).tap();
      await page.getByRole('menuitem', { name: 'Copy', exact: true }).tap();
      const last = page.getByRole('menuitem', { name: /^Last reply/ });
      await expect(last).toBeVisible();
      await last.tap();
      await expect(
        page.locator('[data-sonner-toast]', { hasText: 'No reply to copy yet' }),
      ).toBeVisible();
      await expect(page.getByRole('menu')).toHaveCount(0);
    } finally {
      await s.remove(made.id);
    }
  });
});

test('a card’s menu on the board: right-click, Shift+F10 and its "more" button; Pin and Archive with their keys', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/everything?group=sessions');
  const card = page.locator('main a[data-entry^="s:"]').first();
  await expect(card).toBeVisible();
  const menu = page.getByRole('menu');

  await card.click({ button: 'right' });
  await expect(menu).toHaveAccessibleName(/^Actions for /);
  await expect(menu).toHaveAttribute('data-slot', 'context-menu-content');
  const pin = menu.getByRole('menuitem', { name: /^(Pin to the top|Unpin)/ });
  await expect(pin).toHaveAttribute('aria-keyshortcuts', 'p');
  await expect(menu.getByRole('menuitem', { name: /^(Archive|Bring back)/ })).toHaveAttribute(
    'aria-keyshortcuts',
    'h',
  );
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await card.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();

  // Pin from the "more" button, then unpin from the menu again: the card's pin says so.
  const frame = card.locator('xpath=..');
  await frame.hover();
  await frame.locator('[data-card-more]').click();
  await menu.getByRole('menuitem', { name: 'Pin to the top' }).click();
  const pinned = frame.getByRole('button', { name: 'Unpin' });
  await expect(pinned).toHaveAttribute('aria-pressed', 'true');
  await card.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Unpin' }).click();
  await expect(frame.getByRole('button', { name: 'Pin to the top' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('a card that asks: Answer opens the answer box over the card, from its button and its menu', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/everything?group=sessions');
  const answer = page.getByRole('button', { name: /^Answer: / }).first();
  await expect(answer).toBeVisible();
  await answer.click();
  const box = page.getByRole('dialog');
  await expect(box.getByText(OPEN_QUESTION)).toBeVisible();
  await expect(box.getByRole('textbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(answer).toBeFocused();
  // Answer in the card's menu opens the same box.
  const card = page.locator('main a[data-entry^="s:"]').first();
  await card.click({ button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: 'Answer' }).click();
  await expect(box.getByText(OPEN_QUESTION)).toBeVisible();
  await page.keyboard.press('Escape');
  expect(problems).toEqual([]);
});

test('the list’s bar and its View menu keep their words and counts at the narrowest width', async ({
  page,
}) => {
  const s = await api(page);
  const made = await s.start('Narrow list');
  try {
    // The split dragged to its narrowest: the list's own minimum.
    await page.addInitScript(() => localStorage.setItem('vitrine.sessions.listWidth', '240'));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const cut = (items: Element[]) =>
      items
        .flatMap((item) => [
          ...item.querySelectorAll<HTMLElement>(':is(h2, span):not(.sr-only, [aria-live])'),
        ])
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent);
    const bar = nav.locator('[data-list-bar]');
    await expect(bar.getByRole('button', { name: 'New session' })).toBeVisible();
    expect((await bar.boundingBox())?.height).toBe(40);
    expect(await bar.evaluateAll(cut)).toEqual([]);
    const menu = await openListView(page);
    await expect(menu.getByRole('menuitemradio', { name: /^Asking now/ })).toBeVisible();
    expect(await menu.locator('[data-quick]').evaluateAll(cut)).toEqual([]);
    const sideways = await nav.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
  } finally {
    await s.remove(made.id);
  }
});

test('a menu opens in place: a submenu opened by a click in its first moment stays', async ({
  page,
}) => {
  const s = await api(page);
  const made = await s.start('In place');
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/sessions');
    const menu = await openListView(page);
    const filters = menu.getByRole('menuitem', { name: 'Filters' });
    // Its opening once more, held at the first frame, where a quick click meets it.
    await menu.evaluate((el) => {
      el.style.animation = 'none';
      el.getBoundingClientRect();
      el.style.animation = '';
      for (const a of el.getAnimations()) {
        a.pause();
        a.currentTime = 1;
      }
    });
    const first = await filters.boundingBox();
    if (!first) throw new Error('no Filters');
    // Near its upper edge: the row may not move down from under the pointer.
    await page.mouse.click(first.x + first.width / 2, first.y + 4);
    await expect(filters).toHaveAttribute('data-state', 'open');
    // The pointer stays where it is while the menu finishes opening.
    await menu.evaluate((el) => {
      for (const a of el.getAnimations()) a.play();
    });
    await atRest(menu);
    await page.waitForTimeout(300);
    expect(await filters.getAttribute('data-state')).toBe('open');
    await expect(page.getByRole('menuitemcheckbox', { name: /^Cache alive/ })).toBeVisible();
    expect(await filters.boundingBox()).toEqual(first);
  } finally {
    await s.remove(made.id);
  }
});

test('a session marked read on one device shows nothing new on another', async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const s = await api(page);
  const made = await s.start('Read there');
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const field = async () => (await s.list()).find((x) => x.id === made.id);
  await expect.poll(async () => (await field())?.status, { timeout: 15_000 }).toBe('idle');
  // A turn that ends well after the start, with no page on the session: news on every device.
  const sent = await page.request.post(`/api/hosted-sessions/${made.id}/chat/prompt`, {
    headers: { 'X-Vitrine-Token': token },
    data: { text: 'slow 6' },
  });
  expect(sent.ok()).toBe(true);
  await expect.poll(async () => (await field())?.status, { timeout: 15_000 }).toBe('busy');
  await expect.poll(async () => (await field())?.status, { timeout: 20_000 }).toBe('idle');

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sessions');
  const other = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 1440, height: 900 },
  });
  try {
    const there = await other.newPage();
    await there.goto('/sessions');
    const row = (on: Page) =>
      on
        .getByRole('navigation', { name: 'Sessions running in Vitrine' })
        .locator('li', { has: on.locator(`[data-session-link][href$="/${made.id}"]`) })
        .last();
    const NEWS = 'New since you last looked';
    await expect(row(page)).toContainText(NEWS);
    await expect(row(there)).toContainText(NEWS);

    await row(page).locator('[data-session-link]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await expect(row(page)).not.toContainText(NEWS);
    // The open page there hears of it, and one loaded later has it from the server.
    await expect(row(there)).not.toContainText(NEWS);
    await there.reload();
    await expect(row(there)).toBeVisible();
    await expect(row(there)).not.toContainText(NEWS);
  } finally {
    await other.close();
    await s.remove(made.id);
  }
});
