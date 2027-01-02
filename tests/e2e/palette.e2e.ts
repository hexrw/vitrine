// The palette (⌘K; docs/web.md, "The palette"; rules in web/src/lib/palette.ts): with nothing typed
// the four main actions; once words are typed a session is one line, one that Vitrine runs its card
// in the Sessions list; a work record found goes by its own words; what matches nothing says so in
// one line that leads to the Search page. Then at 393 by 852 with touch: the box at the top, its
// results above the on-screen keyboard, no key named, a long title before its project.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { undoneAfterEachTest } from './after-test.ts';
import { paletteButton } from './column.ts';
import { CART_ITEMS, CHECKS, SESSIONS } from './fixture.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);
const afterTest = undoneAfterEachTest();

const TWIN = 'Lanterns along the quay';

const heading = (palette: Locator, words: string) =>
  palette.locator('[cmdk-group-heading]', { hasText: new RegExp(`^${words}$`) });

/** The line that leads to the Search page, which comes with the answer for what is typed. */
const searchLine = (palette: Locator, words: string) =>
  palette.getByRole('option', { name: `Search everything for “${words}”` });

async function openByKey(page: Page): Promise<Locator> {
  // The page listens for the key once it is drawn.
  await expect(paletteButton(page)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog');
  await expect(palette.getByRole('combobox')).toBeFocused();
  return palette;
}

test('with nothing typed: the sessions used last, then New session, To do, Inbox and Sessions', async ({
  page,
}) => {
  await page.goto('/usage');
  const palette = await openByKey(page);
  await expect(heading(palette, 'Recently active')).toBeVisible();
  const pages = palette.locator('[cmdk-group]', {
    has: page.locator('[cmdk-group-heading]', { hasText: 'Pages and actions' }),
  });
  await expect(pages.getByRole('option')).toHaveText([
    /^New session/,
    /^To do/,
    /^Inbox/,
    /^Sessions/,
  ]);
});

test('with words typed a session is one line, under a heading that fits what was typed', async ({
  page,
}) => {
  await page.goto('/usage');
  const palette = await openByKey(page);
  // The words are in its title, its first prompt and its report.
  await page.keyboard.type('cart total');
  await expect(searchLine(palette, 'cart total')).toBeVisible();
  // What it holds names it under its own title; the session itself is listed once.
  await expect(palette.locator('[data-pick]').filter({ hasText: SESSIONS.cart.name })).toHaveCount(
    1,
  );
  await expect(heading(palette, 'Sessions')).toBeVisible();
  await expect(heading(palette, 'Recently active')).toHaveCount(0);
});

test('a session Vitrine runs is its card in the Sessions list, and opens there', async ({
  page,
}) => {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const made = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: TWIN, cols: 100, rows: 30 },
  });
  expect(made.status()).toBe(201);
  const { session } = (await made.json()) as HostedSessionResponse;
  afterTest(() => page.request.delete(`/api/hosted-sessions/${session.id}`, { headers }));
  // The board knows it too, by its Claude session.
  const claudeId = async () => {
    const res = await page.request.get('/api/hosted-sessions', { headers });
    const { sessions } = (await res.json()) as HostedSessionsResponse;
    return sessions.find((s) => s.id === session.id)?.claudeSessionId ?? null;
  };
  await expect.poll(claudeId).not.toBeNull();
  const id = await claudeId();
  await expect.poll(async () => (await page.request.get(`/api/sessions/${id}`)).status()).toBe(200);

  await page.goto('/usage');
  const palette = await openByKey(page);
  await page.keyboard.type(TWIN);
  await expect(searchLine(palette, TWIN)).toBeVisible();
  const line = palette.locator('[data-pick]', { hasText: TWIN });
  await expect(line).toHaveCount(1);
  await expect(line).toHaveAttribute('data-href', `/sessions/${session.id}`);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/sessions/${session.id}`));
});

test('a check found goes by its own words, its kind beside them, in the palette and on Search', async ({
  page,
}) => {
  await page.goto('/usage');
  const palette = await openByKey(page);
  // Words only the check's steps hold.
  await page.keyboard.type('SAVE15');
  const check = palette.getByRole('option').filter({ hasText: CHECKS.browser });
  await expect(check).toContainText('Check');
  await expect(heading(palette, 'Found in everything')).toBeVisible();
  await expect(palette).not.toContainText('verification');

  await searchLine(palette, 'SAVE15').click();
  await expect(page).toHaveURL(/\/search\?q=SAVE15/);
  const found = page.getByRole('main').getByRole('link').filter({ hasText: CHECKS.browser });
  await expect(found).toContainText('Check');
  await expect(page.getByRole('main')).not.toContainText('verification');
});

test('what is found by its title alone says which session it belongs to', async ({ page }) => {
  await page.goto('/usage');
  const palette = await openByKey(page);
  await page.keyboard.type(CART_ITEMS.log);
  const found = palette.getByRole('option').filter({ hasText: CART_ITEMS.log });
  await expect(found.first()).toContainText(SESSIONS.cart.name);
});

test('what matches nothing says so in one line, which opens Search with the words', async ({
  page,
}) => {
  await page.goto('/usage');
  const palette = await openByKey(page);
  await page.keyboard.type('zzqx');
  const line = palette.getByRole('option');
  await expect(line).toHaveText('Nothing matches “zzqx”. Search everything');
  await expect(palette.locator('[cmdk-group-heading]')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=zzqx/);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('the box stands at the top, its results above the keyboard; no key is named', async ({
    page,
  }) => {
    await page.goto('/sessions');
    await expect(page.locator('html')).toHaveAttribute('data-phone', '');
    await page.locator('nav[data-phone-bar] [data-bar-entry="more"]').tap();
    // Search there opens it, as the rail's does at a desk, and names no key.
    const door = page.locator('[data-phone-more] [data-more-entry="search"]');
    await expect(door).toHaveText('Search and commands');
    await door.tap();
    const palette = page.getByRole('dialog').filter({ has: page.getByRole('combobox') });
    const field = palette.getByRole('combobox');
    await expect(field).toBeVisible();
    // The whole of what the empty field says is in view.
    expect(await field.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const box = async () => {
      const at = await palette.boundingBox();
      if (!at) throw new Error('no palette');
      return { top: Math.round(at.y), bottom: Math.round(at.y + at.height) };
    };
    await expect.poll(async () => (await box()).top).toBe(8);

    // The keyboard, as the visual viewport tells of it, with more found than it leaves room for.
    await page.evaluate(() => {
      const view = window.visualViewport;
      if (!view) throw new Error('no visual viewport');
      Object.defineProperty(view, 'height', { configurable: true, get: () => 400 });
      view.dispatchEvent(new Event('resize'));
    });
    await expect.poll(async () => (await box()).bottom).toBe(392);
    await expect(palette.locator('.fact, kbd')).toHaveCount(0);

    // A title that does not fit has the whole line: its project gives way to it.
    await field.fill('cart total');
    const card = palette.getByRole('option').filter({ hasText: SESSIONS.cart.name });
    await expect(card).toBeVisible();
    const room = await card.locator('[data-line-words] > span').evaluate((line) => {
      const title = line.firstElementChild?.firstElementChild;
      const place = line.lastElementChild;
      if (!title || !place || place === line.firstElementChild) throw new Error('no project');
      const at = line.getBoundingClientRect();
      return {
        cut: title.scrollWidth > title.clientWidth,
        beside: place.getBoundingClientRect().top < at.bottom,
      };
    });
    expect(room.cut && room.beside).toBe(false);

    await field.fill('keyboard');
    await expect(palette.getByRole('option', { name: /Search everything/ })).toBeVisible();
    await expect(palette).not.toContainText('Keyboard shortcuts');
  });
});
