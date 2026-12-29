// The Sessions page's home pane against the seeded store (seed.ts, fixture.ts): with nothing open
// it shows Needs you first, a line each with its session's name, whose action unfolds To do's row
// under it (a question answered here is gone from To do), what works now under it, then one row of
// what is new with the newest video first, each tile a link to its session's Overview at the item,
// Mark all seen (kept over a reload), one column at every width, and a session opened from the
// column in its place. It asks its own question, so the seeded ones stay as later specs expect.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  BoardResponse,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  RecordResponse,
  TodoResponse,
} from '../../src/shared/types.ts';
import { ACTIONS, CART_ITEMS, SESSIONS } from './fixture.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const QUESTION = 'Show the gift message on the receipt as well?';

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What needs the owner, as To do lists it: every line of its open view. */
async function needsCount(page: Page): Promise<number> {
  const todo = (await (await page.request.get('/api/todo?view=open')).json()) as TodoResponse;
  const board = (await (await page.request.get('/api/sessions')).json()) as BoardResponse;
  const checks = board.sessions.filter((s) => s.checks?.waiting && !s.archived);
  const beside = [todo.dialogs, todo.automation, todo.reminders, todo.improvements];
  return beside.reduce((n, list) => n + (list?.length ?? 0), todo.items.length + checks.length);
}

test('the home pane: Needs you, what works, what is new, Mark all seen, and a session in its place', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  // One session runs here, so the page is past its first start and shows the home pane.
  const started = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Home pane', cols: 100, rows: 30 },
  });
  expect(started.status()).toBe(201);
  const hosted = ((await started.json()) as HostedSessionResponse).session;
  const asked = await page.request.post(`/api/sessions/${SESSIONS.checkout.id}/records`, {
    data: { kind: 'question', text: QUESTION },
  });
  expect(asked.status()).toBe(201);
  const questionId = ((await asked.json()) as RecordResponse).record.id;

  // The since-mark is the owner's, kept by the server: a spec that left the pane before this one has
  // moved it. The pane opens here as before the first time, until it is marked.
  let marked = false;
  await page.route('**/api/hosted-sessions', async (route) => {
    if (route.request().method() !== 'GET' || marked) return route.fallback();
    const response = await route.fetch();
    // Unchanged since it was last asked: the page holds what it was given here.
    if (response.status() !== 200) return route.fulfill({ response });
    const list = (await response.json()) as HostedSessionsResponse;
    if (list.readMarks) list.readMarks.home = null;
    await route.fulfill({ response, json: list });
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/sessions');
    const home = page.locator('[data-home]');
    await expect(home).toBeVisible();

    // Needs you counts what To do counts.
    const needs = home.locator('[data-home-needs]');
    // Read again until both agree: a session's dialog may come or go meanwhile.
    const agrees = async () => {
      const n = await needsCount(page);
      const said = ((await needs.locator('h2').textContent()) ?? '').trim();
      return said === (n === 0 ? 'Needs you' : `Needs you ${n}`);
    };
    await expect.poll(agrees).toBe(true);
    // The column's To do count says the same number.
    const count = page.locator('[data-sidebar="menu-badge"]', { hasText: 'Needs you' });
    await expect
      .poll(async () => (await count.textContent()) === `Needs you: ${await needsCount(page)}`)
      .toBe(true);
    // Never marked: what is new is the last day's.
    const fresh = home.getByRole('region', { name: /^New in the last day/ });
    await expect(fresh).toBeVisible();

    // Needs you: a line each, with its session's name under it. The question asked above on one
    // line; Answer unfolds To do's own controls under it; answered here, it is gone from the pane
    // and from To do.
    const card = home.locator('li[data-todo]').filter({ hasText: QUESTION });
    await expect(card).toBeVisible();
    await expect(
      card.getByRole('link', { name: new RegExp(literal(SESSIONS.checkout.name)) }),
    ).toHaveCount(1);
    // An action item's button says what it does, unfolding its text here: Open only leads away.
    const item = home.locator('li[data-todo]').filter({ hasText: ACTIONS.cart.title });
    const details = item.getByRole('button', { name: `Details: ${ACTIONS.cart.title}` });
    await details.click();
    await expect(item.getByRole('button', { name: 'Mark done' })).toBeVisible();
    await expect(page).toHaveURL(/\/sessions$/);
    await item.getByRole('button', { name: `Hide: ${ACTIONS.cart.title}` }).click();
    await expect(item.getByRole('button', { name: 'Mark done' })).toBeHidden();
    await expect(home.getByRole('button', { name: /^Open:/ })).toHaveCount(0);
    // What works now is a group of lines under what waits, not a second column.
    const working = home.getByRole('region', { name: /^Working now/ });
    await expect(
      working.getByRole('link', { name: new RegExp(literal(SESSIONS.cart.name)) }),
    ).toBeVisible();
    const box = async (of: Locator) => {
      const at = await of.boundingBox();
      if (!at) throw new Error('not shown');
      return at;
    };
    const needsAt = await box(needs);
    const workingAt = await box(working);
    expect(workingAt.y).toBeGreaterThanOrEqual(needsAt.y + needsAt.height);
    expect(Math.abs(workingAt.x - needsAt.x)).toBeLessThan(1);
    // The Sessions list's own cards: 52 px each, 880 px at most, their times on one edge.
    await expect(home.locator('.card')).toHaveCount(0);
    expect(needsAt.width).toBeLessThanOrEqual(880);
    expect(Math.round((await box(card)).height)).toBe(52);
    await expect(card.locator('.session-card [data-session-icon]')).toHaveCount(1);
    await expect(working.locator('.session-card').first()).toBeVisible();
    const edges = await needs
      .locator('time')
      .evaluateAll((times) => times.map((t) => Math.round(t.getBoundingClientRect().right)));
    expect(new Set(edges).size).toBe(1);
    const answer = card.getByRole('button', { name: `Answer: ${QUESTION}` });
    await expect(answer).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByRole('button', { name: 'Mark answered' })).toBeHidden();
    // Needs you is the pane's first group, above what is new, at 390 and wide.
    for (const size of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(size);
      await expect(card).toBeVisible();
      const top = await box(needs);
      expect(top.y + top.height).toBeLessThanOrEqual((await box(fresh)).y + 1);
    }
    await answer.click();
    await card.getByRole('button', { name: 'Mark answered' }).click();
    await expect(card).toHaveCount(0);
    await expect.poll(agrees).toBe(true);

    // What is new: the newest video first, then the pictures, four in a row of one height.
    const tiles = home.locator('[data-home-tile]');
    await expect(tiles.first()).toHaveAttribute('data-kind', 'video');
    await expect(tiles.first().locator('[data-home-link]')).toHaveAccessibleName(
      new RegExp(`^${literal(CART_ITEMS.video)}, from `),
    );
    expect(await tiles.count()).toBeLessThanOrEqual(4);
    const showAll = fresh.getByRole('button', { name: /^Show all \d+$/ });
    if (await showAll.isVisible()) await showAll.click();
    const after = home.getByRole('link', {
      name: new RegExp(`^${literal(CART_ITEMS.after)}, from `),
    });
    await expect(after).toBeVisible();
    const one = await box(tiles.first());
    const next = await box(tiles.nth(1));
    expect(Math.abs(one.y - next.y)).toBeLessThan(2);
    expect(Math.abs(one.width - next.width)).toBeLessThan(2);

    // Each tile is a link to its session's Overview at the item; followed at the end, since
    // leaving the pane moves the since-mark.
    await expect(after).toHaveAttribute('href', new RegExp(`/s/${SESSIONS.cart.id}#item-\\d+$`));
    const atItem = (await after.getAttribute('href')) ?? '';

    // At 390 the tiles stand two across.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(home).toBeVisible();
    const first = await box(tiles.first());
    const second = await box(tiles.nth(1));
    const third = await box(tiles.nth(2));
    expect(Math.abs(first.y - second.y)).toBeLessThan(2);
    expect(third.y).toBeGreaterThan(first.y + 2);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Mark all seen empties the wall, and a reload keeps it empty.
    marked = true;
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/hosted-sessions/read-marks'));
    await home.getByRole('button', { name: 'Mark all seen' }).click();
    await saved;
    await expect(tiles).toHaveCount(0);
    await expect(home).toContainText('Nothing new since you last looked.');
    await page.reload();
    await expect(page.locator('[data-home]')).toBeVisible();
    await expect(page.locator('[data-home]')).toContainText('Nothing new since you last looked.');
    await expect(page.locator('[data-home-tile]')).toHaveCount(0);

    // A session opened from the column takes the pane's place; closing it brings the pane back.
    await page.locator('[data-session-link]', { hasText: 'Home pane' }).first().click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${hosted.id}$`));
    await expect(page.locator('[data-home]')).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/sessions$/);
    await expect(page.locator('[data-home]')).toBeVisible();

    // The tile's link lands on its session's Overview, the entry that holds the item open.
    await page.goto(atItem);
    await expect(page).toHaveURL(new RegExp(`/s/${SESSIONS.cart.id}#item-`));
    await expect(page.locator(`[data-item="${atItem.split('#item-')[1]}"]`).first()).toBeVisible();

    // Gone from To do as well.
    await page.goto('/todo');
    await expect(page.getByRole('heading', { level: 1, name: 'To do' })).toBeVisible();
    await expect(
      page.getByRole('main').locator('li[data-todo]', { hasText: QUESTION }),
    ).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${hosted.id}`, { headers });
    // Answered already when the spec got that far; closed here when it did not.
    await page.request.post('/api/todo/close', { data: { ids: [questionId], state: 'done' } });
  }
});

test('a page nobody touches moves no mark: the home pane and a session count as looked at once the pointer moves', async ({
  page,
}) => {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  const started = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Looked at', cols: 100, rows: 30 },
  });
  expect(started.status()).toBe(201);
  const { id } = ((await started.json()) as HostedSessionResponse).session;
  const marks = async () => {
    const res = await page.request.get('/api/hosted-sessions', { headers });
    const kept = ((await res.json()) as HostedSessionsResponse).readMarks;
    return { home: kept?.home ?? 0, session: kept?.sessions[id] ?? 0 };
  };
  const pane = page.locator('[data-home]');
  /** Opened by a script in the page, as nobody at the keyboard does it. */
  const openByScript = async () => {
    await page.locator(`[data-session-link][href$="/${id}"]`).evaluate((a: HTMLElement) => {
      a.click();
    });
    await expect(page).toHaveURL(new RegExp(`/sessions/${id}$`));
    await expect(pane).toHaveCount(0);
  };
  try {
    const before = await marks();
    expect(before.session).toBe(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/sessions');
    await expect(pane).toBeVisible();
    await openByScript();
    // What a page has to say goes as it is left, so nothing is still on its way after this.
    await page.goto('/sessions');
    await expect(pane).toBeVisible();
    expect(await marks()).toEqual(before);

    // The pointer moves: leaving the pane marks it, and the session on screen is marked.
    await page.mouse.move(300, 300);
    await page.mouse.move(340, 320);
    await openByScript();
    await expect
      .poll(async () => (await marks()).home, { timeout: 15_000 })
      .toBeGreaterThan(before.home);
    await expect.poll(async () => (await marks()).session, { timeout: 15_000 }).toBeGreaterThan(0);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
  }
});
