// The Sessions page's home pane against the seeded store (seed.ts, fixture.ts): with nothing open
// it shows Needs you first, by session, one line each, whose action unfolds To do's row under it (a
// question answered here is gone from To do), what works now beside it, the sentence with the store's counts, the wall of what is new with the newest video large, each tile a link
// to its session's Overview at the item, Mark all seen (kept over a reload), one column at 390, and
// a session opened from the column in its place. It asks its own question, so the seeded ones stay as later specs expect.
import { expect, type Page, test } from '@playwright/test';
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

test('the home pane: the sentence, Needs you, the wall, Mark all seen, and a session in its place', async ({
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

    // The sentence: what To do counts, and (never marked) the last day's pictures.
    const sentence = home.locator('[data-home-sentence]');
    // Read again until both agree: a session's dialog may come or go meanwhile.
    const agrees = async () => {
      const n = await needsCount(page);
      const said = n === 0 ? null : `${n} ${n === 1 ? 'needs' : 'need'} you.`;
      const text = (await sentence.textContent()) ?? '';
      return said === null ? !/needs? you\./.test(text) : text.includes(said);
    };
    await expect.poll(agrees).toBe(true);
    // The column's To do count says the same number.
    const count = page.locator('[data-sidebar="menu-badge"]', { hasText: 'Needs you' });
    await expect
      .poll(async () => (await count.textContent()) === `Needs you: ${await needsCount(page)}`)
      .toBe(true);
    await expect(sentence).toContainText(/new pictures and videos in the last day\./);

    // Needs you: a block per session, its title once over its lines. The question asked above on
    // one line; Answer unfolds To do's own controls under it; answered here, it is gone from the
    // pane and from To do.
    const card = home.locator('li[data-todo]').filter({ hasText: QUESTION });
    await expect(card).toBeVisible();
    const block = home
      .locator('[data-home-block]')
      .filter({ has: page.locator('li[data-todo]', { hasText: QUESTION }) });
    await expect(block).toHaveCount(1);
    await expect(
      block.getByRole('link', { name: new RegExp(literal(SESSIONS.checkout.name)) }),
    ).toHaveCount(1);
    expect(await block.locator('[data-todo], [data-home-line]').count()).toBeGreaterThan(1);
    // An action item's button says what it does, unfolding its text here: Open only leads away.
    const item = home.locator('li[data-todo]').filter({ hasText: ACTIONS.cart.title });
    const details = item.getByRole('button', { name: `Details: ${ACTIONS.cart.title}` });
    await details.click();
    await expect(item.getByRole('button', { name: 'Mark done' })).toBeVisible();
    await expect(page).toHaveURL(/\/sessions$/);
    await item.getByRole('button', { name: `Hide: ${ACTIONS.cart.title}` }).click();
    await expect(item.getByRole('button', { name: 'Mark done' })).toBeHidden();
    await expect(home.getByRole('button', { name: /^Open:/ })).toHaveCount(0);
    // What works now is in the first screen, beside what waits.
    const working = home.getByRole('region', { name: /^Working now/ });
    await expect(
      working.getByRole('link', { name: new RegExp(literal(SESSIONS.cart.name)) }),
    ).toBeVisible();
    const workingAt = await working.boundingBox();
    const blockAt = await home.locator('[data-home-needs]').boundingBox();
    expect(workingAt && blockAt && workingAt.x >= blockAt.x + blockAt.width).toBe(true);
    expect(workingAt && workingAt.y < 300).toBe(true);
    // Its blocks are cards on the page, not cards inside a card.
    expect(await home.evaluate((el) => el.closest('.card') === null)).toBe(true);
    await expect(home.locator('[data-home-needs] .card').first()).toBeVisible();
    const line = await card.boundingBox();
    expect(line && line.height < 60).toBe(true);
    const answer = card.getByRole('button', { name: `Answer: ${QUESTION}` });
    await expect(answer).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByRole('button', { name: 'Mark answered' })).toBeHidden();
    // Needs you is the pane's first block, above the header, at 390 and wide.
    const needs = home.locator('[data-home-needs]');
    const header = home.locator('header').first();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card).toBeVisible();
    const needsAt = await needs.boundingBox();
    const headerAt = await header.boundingBox();
    expect(needsAt && headerAt && needsAt.y + needsAt.height <= headerAt.y + 1).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(card).toBeVisible();
    const wideNeeds = await needs.boundingBox();
    const wideSentence = await sentence.boundingBox();
    expect(wideNeeds && wideSentence && wideNeeds.y + wideNeeds.height <= wideSentence.y).toBe(
      true,
    );
    await answer.click();
    await card.getByRole('button', { name: 'Mark answered' }).click();
    await expect(card).toHaveCount(0);
    await expect.poll(agrees).toBe(true);

    // The wall: the newest video first and twice the size, then the pictures.
    const tiles = home.locator('[data-home-tile]');
    await expect(tiles.first()).toHaveAttribute('data-kind', 'video');
    await expect(tiles.first()).toHaveAttribute('data-wide', '');
    await expect(tiles.first().locator('[data-home-link]')).toHaveAccessibleName(
      new RegExp(`^${literal(CART_ITEMS.video)}, from `),
    );
    await expect(home.locator('[data-home-tile][data-wide]')).toHaveCount(1);
    const after = home.getByRole('link', {
      name: new RegExp(`^${literal(CART_ITEMS.after)}, from `),
    });
    await expect(after).toBeVisible();
    const wide = await tiles.first().boundingBox();
    const next = await tiles.nth(1).boundingBox();
    expect(wide && next && wide.width > next.width * 1.8).toBe(true);

    // Each tile is a link to its session's Overview at the item; followed at the end, since
    // leaving the pane moves the since-mark.
    await expect(after).toHaveAttribute('href', new RegExp(`/s/${SESSIONS.cart.id}#item-\\d+$`));
    const atItem = (await after.getAttribute('href')) ?? '';

    // At 390 the pane is one column over the list: the sentence, then the wall two across.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(home).toBeVisible();
    const top = await sentence.boundingBox();
    const first = await tiles.first().boundingBox();
    const second = await tiles.nth(1).boundingBox();
    const third = await tiles.nth(2).boundingBox();
    expect(top && first && top.y < first.y).toBe(true);
    expect(second && third && Math.abs(second.y - third.y) < 2 && second.x < third.x).toBe(true);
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
    await expect(page.locator('[data-home-sentence]')).toBeVisible();
    await expect(page.locator('[data-home-tile]')).toHaveCount(0);
    await expect(page.locator('[data-home-sentence]')).not.toContainText('new pictures');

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
