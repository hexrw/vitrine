// The core journeys through the app, against the seeded store (seed.ts,
// fixture.ts). Tests run in this order on one worker and share the server:
// the unread journey comes first, before any test opens a session.
//
// Selectors are roles and visible words, and the board is checked for which
// group holds each session, not where the group sits. Every test fails on a
// console error or a failed request it did not expect.
import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';
import { column, paletteButton } from './column.ts';
import {
  ACTIONS,
  CART_GOAL,
  CART_ITEMS,
  CART_REPORT_START,
  CHANGED_FILE,
  CHECKOUT_ITEM,
  HUMAN_ACTION,
  INVOICE_ITEM,
  NOTE_BODY,
  OPEN_QUESTION,
  PROJECTS,
  PULL_REQUESTS,
  SEARCH_PHRASE,
  SESSIONS,
  TRASHED_ITEM,
  WORK_ITEMS,
} from './fixture.ts';
import { keysReady } from './keys.ts';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

interface Guard {
  /** Expects console errors and failed requests matching this, for the rest of the test. */
  allow(pattern: RegExp): void;
  /** Watches another browser context the test opened, as the test's own is. */
  watch(context: BrowserContext): void;
}

const test = base.extend<{ guard: Guard }>({
  guard: [
    async ({ context }, use) => {
      const problems: string[] = [];
      const allowed: RegExp[] = [];
      const report = (line: string) => {
        if (!allowed.some((p) => p.test(line))) problems.push(line);
      };
      const watch = (target: BrowserContext) => {
        target.on('console', (message) => {
          if (message.type() === 'error') {
            report(`console error: ${message.text()} at ${message.location().url}`);
          }
        });
        target.on('weberror', (error) => report(`page error: ${error.error().message}`));
        target.on('requestfailed', (request) => {
          const why = request.failure()?.errorText ?? '';
          // Leaving a page cancels what it still loads (the event stream, video ranges).
          if (why.includes('ERR_ABORTED')) return;
          report(`request failed: ${request.method()} ${request.url()} ${why}`);
        });
        target.on('response', (response) => {
          if (response.status() >= 400) {
            report(`HTTP ${response.status()}: ${response.request().method()} ${response.url()}`);
          }
        });
      };
      watch(context);
      await use({ allow: (pattern) => allowed.push(pattern), watch });
      expect(problems, 'console errors and failed requests').toEqual([]);
    },
    { auto: true },
  ],
});

test.beforeAll(resetState);

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Matches an accessible name that contains `text`. */
const having = (text: string) => new RegExp(literal(text));

/** Everything, where the board lives, loaded. */
async function board(page: Page): Promise<void> {
  await page.goto('/everything');
  await expect(page.getByRole('heading', { level: 1, name: 'Everything' })).toBeVisible();
}

/** A section of the board, opened in full when it is closed or partly open. */
async function group(page: Page, label: string): Promise<Locator> {
  const region = page
    .getByRole('main')
    .getByRole('region', { name: new RegExp(`^${literal(label)}`) });
  await expect(region).toBeVisible();
  // A closed section is its heading's button; a partly open one ends with Show all.
  const closed = region.getByRole('button', {
    name: new RegExp(`^${literal(label)}`),
    expanded: false,
  });
  if (await closed.isVisible()) await closed.click();
  await expect(closed).toHaveCount(0);
  const more = region.getByRole('button', { name: /^Show all/ });
  if (await more.isVisible()) await more.click();
  await expect(more).toHaveCount(0);
  return region;
}

const card = (scope: Locator, name: string) => scope.getByRole('link', { name: having(name) });

/** A row of the session page, by its name. */
const row = (page: Page, name: string) =>
  page.getByRole('main').getByRole('region', { name, exact: true });

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

/** The index's entry that holds a row; the rows not named here are evidence. */
const ENTRY_OF: Record<string, string> = {
  Plan: 'Work',
  'Goal and acceptance criteria': 'Work',
  'Questions for you': 'Work',
  'Your decisions': 'Your decisions',
  Changes: 'Changes',
  Usage: 'Usage',
  Activity: 'Activity',
};

/** Opens a row of the session page; resolves once it is open. */
async function expand(page: Page, name: string): Promise<Locator> {
  await showEntry(page, ENTRY_OF[name] ?? 'Evidence');
  const region = row(page, name);
  const toggle = region.getByRole('button', { name: new RegExp(`^${literal(name)}`) }).first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return region;
}

async function openSession(page: Page, id: string): Promise<void> {
  await page.goto(`/s/${id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** Whether an <img> has loaded a real picture. */
const loaded = (img: Locator) =>
  expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0));

/** An item's menu: edit, move or remove. */
const itemMenu = (scope: Locator | Page, title: string) =>
  scope.getByRole('button', { name: `More for “${title}”: edit, move or remove`, exact: true });

/** The address the server runs at, for pages opened outside the test's own context. */
const baseURL = () => String(test.info().project.use.baseURL);

/**
 * A fade between two pages, 3 s long. The app's own is none, which leaves the page out of the
 * pointer's reach for a frame or two.
 */
const LONG_FADE = `
  @keyframes held { from { opacity: 1; } to { opacity: 1; } }
  ::view-transition-group(root), ::view-transition-old(root), ::view-transition-new(root) {
    animation: held 3s;
  }`;

test('a press whose release comes under a change of page still clicks', async ({ page }) => {
  await board(page);
  await page.addStyleTag({ content: LONG_FADE });
  const link = column(page).getByRole('link', { name: 'Inbox', exact: true });
  const box = await link.boundingBox();
  if (!box) throw new Error('the Inbox link has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // The page changes between the press and its release, which then lands on <html>.
  const covered = await page.evaluate(
    async ([x, y]) => {
      await document.startViewTransition(() => {}).ready;
      return document.elementFromPoint(x, y) === document.documentElement;
    },
    [box.x + box.width / 2, box.y + box.height / 2] as [number, number],
  );
  expect(covered).toBe(true);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/inbox/);
});

test('the board shows each session in its group, with the unread ones marked', async ({ page }) => {
  await board(page);
  const waiting = await group(page, 'Asking now');
  await expect(card(waiting, SESSIONS.checkout.name)).toContainText(OPEN_QUESTION);
  const working = await group(page, 'Working');
  await expect(card(working, SESSIONS.cart.name)).toBeVisible();
  const idle = await group(page, 'Idle');
  await expect(card(idle, SESSIONS.search.name)).toBeVisible();
  const ended = await group(page, 'Ended');
  await expect(card(ended, SESSIONS.invoices.name)).toBeVisible();
  await expect(card(ended, SESSIONS.shipping.name)).toBeVisible();

  // Unread: the cart and checkout sessions have news; opening one clears its mark.
  await expect(card(working, SESSIONS.cart.name)).toContainText(/7 new/);
  await expect(card(waiting, SESSIONS.checkout.name)).toContainText(/1 new/);
  await expect(page.getByRole('button', { name: 'Unread 2' })).toBeVisible();
  // One whose address was opened from elsewhere is not seen by that, but once the person is there.
  const tab = await page.context().newPage();
  const viewed: string[] = [];
  tab.on('request', (r) => {
    if (r.url().endsWith('/viewed')) viewed.push(r.url());
  });
  await tab.goto(`/s/${SESSIONS.search.id}`);
  await tab.getByRole('heading', { level: 1, name: having(SESSIONS.search.name) }).waitFor();
  await tab.evaluate(() => new Promise((done) => setTimeout(done, 300)));
  expect(viewed).toEqual([]);
  await tab.mouse.move(40, 40);
  await tab.mouse.move(80, 80);
  await expect.poll(() => viewed.length).toBe(1);
  await tab.close();
  // This one change of page is given a fade, a long one, so the press below comes during it on a
  // slow machine too; the style goes once the press is made.
  const longFade = await page.addStyleTag({ content: LONG_FADE });
  await card(working, SESSIONS.cart.name).click();
  // A mouse click right after arriving reaches the page under the cross-fade. The mouse is moved
  // by hand: a locator's click would wait until nothing covers the link, hiding the swallowed click.
  await expect(page).toHaveURL(`/s/${SESSIONS.cart.id}`);
  const back = page
    .getByRole('main')
    .filter({ has: page.getByRole('heading', { level: 1, name: having(SESSIONS.cart.name) }) })
    .getByRole('link', { name: 'Everything', exact: true });
  await back.waitFor();
  // Under the fade the browser hit-tests <html>, so the page itself says whether the press came
  // during it: no clock on this side, whose round trips a slow machine stretches.
  await page.evaluate(() => {
    const w = window as unknown as { pressedUnderFade?: boolean };
    addEventListener(
      'pointerdown',
      (e) => {
        w.pressedUnderFade = e.target === document.documentElement;
      },
      { capture: true, once: true },
    );
  });
  const box = await back.boundingBox();
  if (!box) throw new Error('the Everything link has no box');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(
    await page.evaluate(
      () => (window as unknown as { pressedUnderFade?: boolean }).pressedUnderFade,
    ),
  ).toBe(true);
  await longFade.evaluate((style) => style.parentNode?.removeChild(style));
  await expect(page).toHaveURL('/everything');
  await expect(page.getByRole('button', { name: 'Unread 1' })).toBeVisible();
  await expect(card(await group(page, 'Working'), SESSIONS.cart.name)).not.toContainText(/\d+ new/);

  // The unread filter keeps only the checkout session.
  await page.getByRole('button', { name: 'Unread 1' }).click();
  await expect(card(page.getByRole('main'), SESSIONS.checkout.name)).toBeVisible();
  await expect(card(page.getByRole('main'), SESSIONS.search.name)).toHaveCount(0);
});

test('Everything: the toolbar’s controls share a height, the filters one menu; no frame without words', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/everything');
  const bar = page.getByRole('main').getByRole('search');
  const filters = bar.getByRole('button', { name: /^Filters/ });
  await expect(filters).toBeVisible();
  const controls = [
    bar.getByRole('radiogroup', { name: 'Layout' }),
    bar.getByRole('searchbox', { name: 'Find a session' }),
    bar.getByRole('combobox', { name: /^Project/ }),
    bar.getByRole('button', { name: /^Unread/ }),
    filters,
  ];
  for (const one of controls) expect((await one.boundingBox())?.height).toBe(28);

  // On in the menu, counted on the button, kept in the address as before.
  await filters.click();
  await page.getByRole('menuitemcheckbox', { name: 'With something to show' }).click();
  await expect(page).toHaveURL(/evidence=true/);
  await page.keyboard.press('Escape');
  await expect(bar.getByRole('button', { name: 'Filters, 1 on' })).toBeVisible();
  await bar.getByRole('button', { name: 'Filters, 1 on' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'With something to show' }).click();
  await page.keyboard.press('Escape');
  await expect(filters).toHaveAccessibleName('Filters');

  // Every frame drawn holds a picture, words or a ticket's sessions.
  const empty = await page
    .locator('[data-card-frame]')
    .evaluateAll(
      (frames) =>
        frames.filter(
          (f) =>
            !f.querySelector('img') &&
            !f.textContent?.trim() &&
            !f.closest('.card')?.querySelector('ul'),
        ).length,
    );
  expect(empty).toBe(0);
});

test('Everything with no session yet says when one comes, and how to bring in older ones', async ({
  page,
}) => {
  await page.route(/\/api\/sessions(\?|$)/, async (route) => {
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), sessions: [] } });
  });
  await page.goto('/everything');
  const main = page.getByRole('main');
  await expect(main.getByText('No sessions yet')).toBeVisible();
  await expect(main.getByText('A session appears here once it has started working.')).toBeVisible();
  await expect(main.getByText('vitrine import-history')).toBeVisible();
});

test('a session opens on its overview with every row collapsed', async ({ page }) => {
  await openSession(page, SESSIONS.cart.id);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 })).toContainText(SESSIONS.cart.name);
  await expect(main.getByText('Working', { exact: true }).first()).toBeVisible();
  await expect(main.getByText('bugfix', { exact: true }).first()).toBeVisible();
  await expect(main.getByText(/Find out why and fix it/).first()).toBeVisible();
  await expect(main.getByText(CART_REPORT_START).first()).toBeVisible();
  await expect(
    main.getByRole('link', {
      name: having(`#${PULL_REQUESTS.cart.number} ${PULL_REQUESTS.cart.title}`),
    }),
  ).toBeVisible();
  await expect(
    main.getByRole('link', { name: having(`${WORK_ITEMS.cart.key} ${WORK_ITEMS.cart.title}`) }),
  ).toBeVisible();

  for (const name of ['Before and After', 'Flow', 'Plan']) {
    await showEntry(page, ENTRY_OF[name] ?? 'Evidence');
    await expect(row(page, name)).toBeVisible();
    // Several rows: every one is closed, so no tile has loaded yet.
    await expect(main.locator('[aria-expanded="true"]')).toHaveCount(0);
  }
  // The pictures at the page's top aside, which are what proves the work.
  await showEntry(page, 'Evidence');
  await expect(
    row(page, 'Before and After').getByRole('button', { name: having(CART_ITEMS.before) }),
  ).toHaveCount(0);
  // An entry that is one block shows what is in it at once.
  for (const name of ['Changes', 'Usage', 'Activity']) {
    await showEntry(page, name);
    await expect(
      row(page, name)
        .getByRole('button', { name: having(name) })
        .first(),
    ).toHaveAttribute('aria-expanded', 'true');
  }
});

test('a video this browser cannot play says so and offers its file', async ({ page }) => {
  // What Safari makes of some WebM files: an answer that is no video it knows.
  await page.route('**/files/**', (route) =>
    route.request().resourceType() === 'media'
      ? route.fulfill({ contentType: 'video/webm', body: 'not a video' })
      : route.fallback(),
  );
  await openSession(page, SESSIONS.cart.id);
  const flow = await expand(page, 'Flow');
  await flow.getByRole('button', { name: `Play: ${CART_ITEMS.video}` }).click();
  const player = page.getByRole('dialog');
  await expect(player.getByText('This video cannot be played here.')).toBeVisible();
  const file = player.getByRole('link', { name: 'Download the video' });
  await expect(file).toHaveAttribute('href', /^\/files\/.+\?download=1$/);
  // The big Play goes: pressing it would do nothing.
  await expect(player.getByRole('button', { name: `Play ${CART_ITEMS.video}` })).toHaveCount(0);
});

test('rows load their tiles; the lightbox opens and steps; a video plays', async ({ page }) => {
  await openSession(page, SESSIONS.cart.id);

  const pair = await expand(page, 'Before and After');
  const before = pair.getByRole('button', { name: `Enlarge: ${CART_ITEMS.before}` });
  await expect(before).toBeVisible();
  await expect(pair.getByRole('button', { name: `Enlarge: ${CART_ITEMS.after}` })).toBeVisible();
  await loaded(before.locator('img').first()).toBe(true);

  await before.click();
  const lightbox = page.getByRole('dialog');
  await expect(lightbox).toHaveAccessibleName(CART_ITEMS.before);
  await loaded(lightbox.getByRole('img', { name: CART_ITEMS.before })).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(lightbox).toHaveAccessibleName(CART_ITEMS.after);
  await lightbox.getByRole('button', { name: 'Previous' }).click();
  await expect(lightbox).toHaveAccessibleName(CART_ITEMS.before);
  await page.keyboard.press('Escape');
  await expect(lightbox).toBeHidden();

  const flow = await expand(page, 'Flow');
  await expect(flow.getByRole('button', { name: `Open: ${CART_ITEMS.diagram}` })).toBeVisible();
  // Play on a tile opens the viewer playing.
  await flow.getByRole('button', { name: `Play: ${CART_ITEMS.video}` }).click();
  const player = page.getByRole('dialog');
  await expect(player).toHaveAccessibleName(having(CART_ITEMS.video));
  const video = player.locator('video');
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => (el.error ? -1 : el.currentTime)))
    .toBeGreaterThan(0);
  // The player has the video's own shape, the recording's subtitle band included.
  const shape = await video.evaluate((el: HTMLVideoElement) => {
    const box = el.parentElement?.getBoundingClientRect();
    return box ? { box: box.width / box.height, video: el.videoWidth / el.videoHeight } : null;
  });
  expect(Math.abs((shape?.box ?? 0) - (shape?.video ?? 1))).toBeLessThan(0.02);
  await player.getByRole('button', { name: 'Close' }).click();
  await expect(player).toBeHidden();

  const loose = await expand(page, 'Other evidence');
  await expect(loose.getByText(NOTE_BODY)).toBeVisible();
  await expect(loose.getByRole('figure', { name: having(CART_ITEMS.log) })).toBeVisible();
  await expect(loose.getByRole('link', { name: CART_ITEMS.link, exact: true })).toBeVisible();

  // The rows read from the transcript, the records and git.
  await expect((await expand(page, 'Plan')).getByText('Reproduce the bug in a test')).toBeVisible();
  await expect(
    (await expand(page, 'Goal and acceptance criteria')).getByText(CART_GOAL),
  ).toBeVisible();
  await expect((await expand(page, 'Your decisions')).getByText(HUMAN_ACTION)).toBeVisible();
  await expect(
    (await expand(page, 'Questions for you')).getByText(/Keep the old cart endpoint/).first(),
  ).toBeVisible();
  await expect((await expand(page, 'Changes')).getByText(CHANGED_FILE).first()).toBeVisible();
  await expect((await expand(page, 'Usage')).getByText(/tokens/i).first()).toBeVisible();
  await expect(
    (await expand(page, 'Activity')).getByText(/Find out why and fix it/).first(),
  ).toBeVisible();
});

test('an edited title stays after a reload and reaches other pages live', async ({ page }) => {
  const renamed = `${CHECKOUT_ITEM} under the address`;
  await openSession(page, SESSIONS.checkout.id);
  // Items without a section are grouped by kind.
  const items = await expand(page, 'Screenshots');
  await itemMenu(items, CHECKOUT_ITEM).click();
  await page.getByRole('menuitem', { name: /^Edit/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit the title and caption' });
  await dialog.getByRole('textbox', { name: 'Title' }).fill(renamed);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(items.getByRole('button', { name: `Enlarge: ${renamed}` })).toBeVisible();

  await page.reload();
  await expect(
    (await expand(page, 'Screenshots')).getByRole('button', { name: `Enlarge: ${renamed}` }),
  ).toBeVisible();

  // A change made elsewhere arrives over the event stream, without a reload.
  const other = await page.context().newPage();
  await other.goto(`/s/${SESSIONS.checkout.id}`);
  const otherItems = await expand(other, 'Screenshots');
  await expect(otherItems.getByRole('button', { name: `Enlarge: ${renamed}` })).toBeVisible();
  // Its row in Evidence: the answer block's Proof shows the newest picture with the same menu.
  await itemMenu(items, renamed).click();
  await page.getByRole('menuitem', { name: /^Edit/ }).click();
  await dialog.getByRole('textbox', { name: 'Title' }).fill(CHECKOUT_ITEM);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(otherItems.getByRole('button', { name: `Enlarge: ${CHECKOUT_ITEM}` })).toBeVisible();
  await other.close();
});

test('removing an item moves it to the trash; Undo and Restore bring it back', async ({ page }) => {
  await openSession(page, SESSIONS.invoices.id);
  const items = await expand(page, 'Files');
  const tile = items.getByRole('figure', { name: having(INVOICE_ITEM) });
  await expect(tile).toBeVisible();

  await itemMenu(items, INVOICE_ITEM).click();
  await page.getByRole('menuitem', { name: 'Move to trash' }).click();
  await expect(tile).toHaveCount(0);
  const toast = page.getByRole('region', { name: /Notifications/ }).getByText('Moved to trash');
  await expect(toast).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(tile).toBeVisible();

  // Once more, then back from the trash page. The tile is out of reach while the menu closes, so it
  // says nothing yet; leaving before the server answered would take the removal back.
  await itemMenu(items, INVOICE_ITEM).click();
  const removed = page.waitForResponse((r) => r.request().method() === 'DELETE');
  await page.getByRole('menuitem', { name: 'Move to trash' }).click();
  expect((await removed).ok()).toBe(true);
  await expect(tile).toHaveCount(0);
  await page.goto('/trash');
  await expect(page.getByRole('heading', { level: 1, name: 'Trash' })).toBeVisible();
  const trashed = page.getByRole('main').getByRole('listitem').filter({ hasText: INVOICE_ITEM });
  await expect(trashed).toBeVisible();
  await expect(
    page.getByRole('main').getByRole('listitem').filter({ hasText: TRASHED_ITEM }),
  ).toBeVisible();
  await trashed.getByRole('button', { name: 'Restore' }).click();
  await expect(trashed).toHaveCount(0);
  await openSession(page, SESSIONS.invoices.id);
  await expect(
    (await expand(page, 'Files')).getByRole('figure', { name: having(INVOICE_ITEM) }),
  ).toBeVisible();
});

test('pinning lifts a session above the groups; the order follows the sort', async ({ page }) => {
  await board(page);
  const working = await group(page, 'Working');
  await working.getByRole('button', { name: 'Pin to the top' }).click();
  const pinned = page.getByRole('main').getByRole('region', { name: /^Pinned/ });
  await expect(card(pinned, SESSIONS.cart.name)).toBeVisible();
  await page.reload();
  await expect(card(pinned, SESSIONS.cart.name)).toBeVisible();
  await pinned.getByRole('button', { name: 'Unpin' }).click();
  await expect(pinned).toHaveCount(0);
  await expect(card(await group(page, 'Working'), SESSIONS.cart.name)).toBeVisible();

  // Ended: shipping was active last, invoices has the most evidence.
  const ended = await group(page, 'Ended');
  const order = async () => {
    const names = await ended.getByRole('link').allTextContents();
    const at = (name: string) => names.findIndex((n) => n.includes(name));
    return at(SESSIONS.shipping.name) < at(SESSIONS.invoices.name) ? 'shipping' : 'invoices';
  };
  await expect.poll(order).toBe('shipping');
  const sorting = async (from: string, to: string) => {
    await page.getByRole('button', { name: from, exact: true }).click();
    await page
      .getByRole('radiogroup', { name: 'Order cards by' })
      .getByRole('radio', { name: to })
      .click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: to, exact: true })).toBeVisible();
  };
  await sorting('Last active', 'Most evidence');
  await expect.poll(order).toBe('invoices');
  await sorting('Most evidence', 'Last active');
  await expect.poll(order).toBe('shipping');
});

test('search finds a phrase and opens the place it was found', async ({ page }) => {
  await board(page);
  // Search in the sidebar opens the palette, whose line leads to the Search page with the words.
  await paletteButton(page).click();
  const palette = page.getByRole('dialog');
  await palette.getByRole('combobox').fill(SEARCH_PHRASE);
  await palette
    .getByRole('option', { name: `Search everything for “${SEARCH_PHRASE}”`, exact: true })
    .click();
  await expect(page).toHaveURL(/\/search\?q=/);
  await expect(page.getByRole('searchbox', { name: 'Search everything' })).toHaveValue(
    SEARCH_PHRASE,
  );
  const hit = page.getByRole('main').getByRole('link', { name: having(CART_ITEMS.note) });
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(page).toHaveURL(new RegExp(`/s/${SESSIONS.cart.id}#item-\\d+$`));
  const note = page.getByRole('figure', { name: having(CART_ITEMS.note) });
  await expect(note).toBeInViewport();
  await expect(note.getByText(NOTE_BODY)).toBeVisible();
});

test('the place a link names stays in view while what stands above it still loads', async ({
  page,
}) => {
  const { id } = SESSIONS.cart;
  const { items } = (await (await page.request.get(`/api/sessions/${id}`)).json()) as {
    items: { id: number; title: string }[];
  };
  const found = items.find((item) => item.title === CART_ITEMS.note);
  // What waits on the owner stands above the evidence: its answer comes once the note is there.
  let answer = () => {};
  const asked = new Promise<void>((done) => {
    answer = done;
  });
  await page.route(/\/api\/todo(\?|$)/, async (route) => {
    await asked;
    await route.continue();
  });
  await page.goto(`/s/${id}#item-${found?.id}`);
  const note = page.getByRole('figure', { name: having(CART_ITEMS.note) });
  await expect(note).toBeInViewport({ ratio: 1 });
  const waits = page.getByRole('main').locator('[aria-labelledby="waiting-title"]');
  const asks = waits.getByText(ACTIONS.cart.title);
  await expect(asks).toHaveCount(0);
  answer();
  await expect(asks.first()).toBeAttached();
  await expect(note).toBeInViewport({ ratio: 1 });
  // From the reader's first scroll on the place is theirs.
  await page.mouse.move(640, 360);
  await page.mouse.wheel(0, -5000);
  await expect(note).not.toBeInViewport();
});

test('the day view, usage, projects and a work item', async ({ page }) => {
  await page.goto('/days');
  await expect(page.getByRole('heading', { level: 1, name: 'Day by day' })).toBeVisible();
  const days = page.getByRole('main');
  for (const s of [SESSIONS.cart, SESSIONS.checkout, SESSIONS.invoices]) {
    await expect(days.getByRole('link', { name: s.name, exact: true }).first()).toBeVisible();
  }

  await page.goto('/usage');
  await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeVisible();
  await expect(page.getByText('Cost at list price', { exact: true }).first()).toBeVisible();
  await page.getByRole('radio', { name: 'By project' }).click();
  await expect(page).toHaveURL(/by=project/);
  await expect(
    page
      .getByRole('region', { name: 'Working time and turns' })
      .getByText(PROJECTS.shop, { exact: true }),
  ).toBeVisible();

  await page.goto('/projects');
  const projects = page.getByRole('table', { name: 'Projects' });
  await expect(projects.getByRole('link', { name: PROJECTS.catalog })).toBeVisible();
  await projects.getByRole('link', { name: PROJECTS.shop }).click();
  await expect(page).toHaveURL(/\/p\//);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(PROJECTS.shop);
  await expect(
    page.getByRole('main').getByText(PULL_REQUESTS.shipping.title).first(),
  ).toBeVisible();

  await openSession(page, SESSIONS.cart.id);
  await page
    .getByRole('main')
    .getByRole('link', { name: having(`${WORK_ITEMS.cart.key} ${WORK_ITEMS.cart.title}`) })
    .click();
  await expect(page).toHaveURL(/\/w\//);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(WORK_ITEMS.cart.title);
  await expect(
    page
      .getByRole('main')
      .getByRole('link', { name: having(SESSIONS.cart.name) })
      .first(),
  ).toBeVisible();
});

test('settings: theme and density are kept', async ({ page, browser, guard }) => {
  await page.goto('/settings?group=appearance');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const main = page.getByRole('main');
  /** Picks a setting and waits for the server to keep it. */
  const choose = async (group: string, option: string) => {
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
    );
    await main
      .getByRole('radiogroup', { name: group })
      .getByRole('radio', { name: option })
      .click();
    await saved;
  };
  await choose('Theme', 'Dark');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.goto('/settings?group=board');
  await choose('Card density', 'Compact');

  // Kept by the server: a browser that never saw the change opens with them.
  const context = await browser.newContext({ baseURL: baseURL() });
  guard.watch(context);
  const fresh = await context.newPage();
  await fresh.goto('/settings?group=appearance');
  const freshMain = fresh.getByRole('main');
  await expect(
    freshMain.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' }),
  ).toBeChecked();
  await expect(fresh.locator('html')).toHaveClass(/\bdark\b/);
  await fresh.goto('/settings?group=board');
  await expect(
    freshMain
      .getByRole('radiogroup', { name: 'Card density' })
      .getByRole('radio', { name: 'Compact' }),
  ).toBeChecked();
  await context.close();

  await choose('Card density', 'Comfortable');
  await page.goto('/settings?group=appearance');
  await choose('Theme', 'System');
  await page.reload();
  await expect(
    page
      .getByRole('main')
      .getByRole('radiogroup', { name: 'Theme' })
      .getByRole('radio', { name: 'System' }),
  ).toBeChecked();
});

test('the data page browses a table, runs a SELECT and refuses a write', async ({
  page,
  guard,
}) => {
  await page.goto('/data');
  await expect(page.getByRole('heading', { level: 1, name: 'Data' })).toBeVisible();
  await page.getByRole('button', { name: /^sessions \d+$/ }).click();
  await expect(
    page.getByRole('main').getByRole('heading', { level: 2, name: 'sessions' }),
  ).toBeVisible();
  const rows = page.getByRole('table', { name: /Rows of sessions/ });
  await expect(rows.getByText(SESSIONS.shipping.name)).toBeVisible();

  await page.getByRole('tab', { name: 'SQL' }).click();
  const statement = page.getByRole('textbox', { name: 'Statement' });
  await statement.fill("SELECT name FROM sessions WHERE status = 'ended' ORDER BY name");
  await page.getByRole('button', { name: /^Run/ }).click();
  const result = page.getByRole('region', { name: 'Result' });
  await expect(result.getByText(SESSIONS.invoices.name)).toBeVisible();
  await expect(result.getByText(SESSIONS.cart.name)).toHaveCount(0);

  // The server answers a write with 400; the page shows why.
  guard.allow(/\/api\/data\/query/);
  await statement.fill('DELETE FROM sessions');
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(result.getByRole('alert')).toContainText('The query did not run');
  const board = (await (await page.request.get('/api/sessions')).json()) as {
    sessions: unknown[];
  };
  expect(board.sessions).toHaveLength(Object.keys(SESSIONS).length);

  // A read of the rows the server refuses (a sort by a column the table lacks): the error
  // surface every failed read has, with Try again and the details.
  guard.allow(/\/api\/data\/tables\/sessions\/rows/);
  await page.goto('/data?table=sessions&sort=no_such_column');
  const main = page.getByRole('main');
  await expect(main.getByRole('alert')).toContainText('The rows could not be read');
  await expect(main.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(main.getByText('Details', { exact: true })).toBeVisible();

  // What the owner asked about a session is hidden here, and its columns choose and order nothing.
  await page.goto('/data?table=session_asks');
  const asks = page.getByRole('table', { name: /Rows of session_asks/ });
  await expect(asks.getByRole('button', { name: 'Filter by model' })).toBeVisible();
  await expect(asks.getByRole('button', { name: 'question', exact: true })).toBeDisabled();
  await expect(asks.getByRole('button', { name: 'Filter by question' })).toHaveCount(0);
});

test('the storage page and the trash', async ({ page }) => {
  await page.goto('/storage');
  await expect(page.getByRole('heading', { level: 1, name: 'Storage and backup' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'By kind' }).getByText('Video')).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'By session' })
      .getByRole('link', { name: SESSIONS.cart.name }),
  ).toBeVisible();

  await page.goto('/trash');
  const item = page.getByRole('main').getByRole('listitem').filter({ hasText: TRASHED_ITEM });
  await expect(item.getByRole('link', { name: SESSIONS.invoices.name })).toBeVisible();
  await expect(item.getByRole('button', { name: 'Restore' })).toBeVisible();
});

test('keyboard: the shortcuts overlay and a few shortcuts', async ({ page }) => {
  await board(page);
  // The overlay itself: ? opens it, Escape closes it.
  await keysReady(page);

  await page.keyboard.press('g');
  await page.keyboard.press('s');
  await expect(page).toHaveURL(/\/settings$/);
  await page.keyboard.press('g');
  await page.keyboard.press('d');
  await expect(page).toHaveURL(/\/days$/);

  await openSession(page, SESSIONS.cart.id);
  await keysReady(page);
  // X is Evidence's Expand all, so it answers while that entry shows; it opens the Work rows too.
  await showEntry(page, 'Evidence');
  await page.keyboard.press('x');
  await expect(
    row(page, 'Before and After').getByRole('button', { name: `Enlarge: ${CART_ITEMS.before}` }),
  ).toBeVisible();
  await showEntry(page, 'Work');
  await expect(row(page, 'Plan').getByRole('button').first()).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await page.keyboard.press('u');
  await expect(page).toHaveURL(/\/everything$/);
});

test('the shortcuts dialog shows as soon as its code is here, the first time too', async ({
  page,
}) => {
  // A Suspense boundary holds its content back on a timer: React reveals it from a setTimeout
  // until 300 ms after its fallback showed. So a timer callback that puts the dialog in the page
  // is that hold, however fast the machine draws it. Timers are wrapped before the app's code
  // loads, so the setTimeout React keeps is the wrapper.
  await page.addInitScript(() => {
    const w = window as unknown as { shownByTimer?: number };
    const dialog = () => document.querySelector('[role="dialog"]') !== null;
    const set = window.setTimeout.bind(window);
    const wrapped = (handler: TimerHandler, ms?: number, ...args: unknown[]) => {
      if (typeof handler !== 'function') return set(handler, ms, ...args);
      return set(
        (...given: unknown[]) => {
          const before = dialog();
          handler(...given);
          if (!before && dialog() && w.shownByTimer === undefined) w.shownByTimer = ms ?? 0;
        },
        ms,
        ...args,
      );
    };
    window.setTimeout = wrapped as typeof window.setTimeout;
  });
  await board(page);
  // Each keydown's time, and when the dialog is first in the page, read in the page itself.
  await page.evaluate(() => {
    const w = window as unknown as { keyAt: number; shownAt: number };
    w.keyAt = 0;
    w.shownAt = 0;
    document.addEventListener(
      'keydown',
      () => {
        if (!w.shownAt) w.keyAt = performance.now();
      },
      true,
    );
    new MutationObserver(() => {
      if (!w.shownAt && document.querySelector('[role="dialog"]')) w.shownAt = performance.now();
    }).observe(document.body, { childList: true, subtree: true });
  });
  // ? does nothing until the shortcut engine has loaded after the first paint: the press that
  // opens the dialog is its first open.
  await keysReady(page);
  const { waited, byTimer } = await page.evaluate(() => {
    const w = window as unknown as { keyAt: number; shownAt: number; shownByTimer?: number };
    return { waited: w.shownAt - w.keyAt, byTimer: w.shownByTimer ?? null };
  });
  test.info().annotations.push({ type: 'first open', description: `${Math.round(waited)} ms` });
  // Its chunks arrive in a few milliseconds and it is drawn at once: nothing holds it back. (A
  // time limit cannot tell: drawing it takes 100-150 ms on a slow machine, opened a second time.)
  expect(byTimer, 'the dialog came from a timer, as a Suspense hold would put it').toBeNull();
});
