// The Map (docs/map.md) with 300 invented sessions (map-rows.ts), and what it promises for so many:
// far out no session is an element of the page, nothing is asked of the server and nothing enters
// the page as it moves; nearer at most 120 are cards. Then what a person does there: search and go,
// open and come Back to the same place, the next one that waits, the arrow keys, a right click, which
// lines show, a session's own menu that leads here; what a screen reader gets, and a phone's width.
// From near: twelve at most show live and none while the page is hidden, a message goes from a card,
// nothing is allowed by accident, and one text goes to several. And arranging, on the real places:
// what is put elsewhere stays there, what cannot be changes nothing, and a tidying up can be undone.
// Last a phone: it opens on the region that waits, a tap brings one session up in a sheet, a finger
// that rests its menu, and one that wanders moves the map and nothing on it.
import { expect, type Page, test } from '@playwright/test';
import { nodeRect } from '../../src/shared/map-layout.ts';
import type {
  ChatPromptRequest,
  ChatRequest,
  HostedSessionResponse,
  MapPreviewEvent,
  MapResponse,
  ProjectsResponse,
  SettingsResponse,
} from '../../src/shared/types.ts';
import { hostedHeaders } from './hosted.ts';
import { mapRows } from './map-rows.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);
// With a few sessions the map would open with all screens, which have a spec of their own
// (map-screens.e2e.ts). The next file starts from the seed again.
test.beforeAll(async ({ request }) => {
  await request.patch('/api/settings', { data: { mapAllScreens: false } });
});

const MANY = 300;
const MOST_CARDS = 120;

const stage = (page: Page) => page.locator('[data-map-stage]');
const cards = (page: Page) => page.locator('[data-map-card]');
const chosen = (page: Page) => page.locator('[data-map-card][data-map-chosen]');
const links = (page: Page) =>
  page.getByRole('navigation', { name: 'Sessions on the map' }).getByRole('link');
const zoomOf = async (page: Page) =>
  Number.parseInt((await page.locator('[data-map-zoom]').textContent()) ?? '', 10);

/** The page with so many sessions; the lists are answered here, so nothing runs for them. */
async function open(page: Page, count: number, at = '') {
  const rows = mapRows(count);
  await page.route(/\/api\/hosted-sessions(\?.*)?$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: rows.list }) : route.continue(),
  );
  await page.route(/\/api\/map$/, (route) => route.fulfill({ json: rows.map }));
  await page.goto(`/map${at}`);
  await expect(links(page)).toHaveCount(Object.keys(rows.map.places.nodes).length);
  return rows;
}

/** Moves the map by the wheel for a second, as two fingers do; what the browser saw meanwhile. */
const panned = (page: Page) =>
  page.evaluate(async () => {
    const el = document.querySelector('[data-map-stage]');
    const layer = document.querySelector('[data-map-cards]');
    if (!el || !layer) throw new Error('no map');
    const box = el.getBoundingClientRect();
    let entered = 0;
    const changes = new MutationObserver((list) => {
      for (const change of list) entered += change.addedNodes.length;
    });
    changes.observe(layer, { childList: true, subtree: true });
    const start = performance.now();
    /** Each as when it began, in ms after the map began to move, and how long it took. */
    const long: [at: number, took: number][] = [];
    const tasks = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        long.push([Math.round(e.startTime - start), Math.round(e.duration)]);
      }
    });
    tasks.observe({ type: 'longtask' });
    let frames = 0;
    await new Promise<void>((done) => {
      const step = () => {
        frames += 1;
        el.dispatchEvent(
          new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            clientX: box.left + box.width / 2,
            clientY: box.top + box.height / 2,
            deltaX: Math.sin(frames / 12) * 25 + 0.1,
            deltaY: Math.cos(frames / 12) * 25 + 0.1,
          }),
        );
        if (performance.now() - start < 1000) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    changes.disconnect();
    tasks.disconnect();
    return { frames, entered, longest: Math.max(0, ...long.map(([, took]) => took)), long };
  });

test('300 sessions: far out none is in the page and nothing is asked, nearer 120 at most', async ({
  page,
}) => {
  await open(page, MANY);
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'far');
  await expect(cards(page)).toHaveCount(0);

  const asked: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (/^\/api\/(hosted-)?sessions\/[0-9a-f-]{36}/.test(pathname)) asked.push(pathname);
  });
  const far = await panned(page);
  console.log(`far: ${JSON.stringify(far)}`);
  expect(far.entered, 'elements that entered the page while it moved').toBe(0);
  expect(asked, 'what was asked of single sessions').toEqual([]);
  // Loose, for two slow shared cores that draw without a graphics card; docs/map.md has a Mac's.
  expect(far.longest, 'the longest task of the page, in ms').toBeLessThan(250);

  await page.goto('/map?at=1400,900,40');
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'mid');
  await expect(cards(page).first()).toBeVisible();
  const mid = await panned(page);
  const now = await cards(page).count();
  console.log(`mid: ${now} cards, ${JSON.stringify(mid)}`);
  expect(now).toBeGreaterThan(20);
  expect(now).toBeLessThanOrEqual(MOST_CARDS);
  expect(asked).toEqual([]);
});

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`the whole map has its colours, motion: ${motion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await open(page, 60);
    await expect(stage(page)).toHaveAttribute('data-map-stage', 'far');
    // The canvas as it is drawn: a region's ground, tiles in several icons' colours, marks, names.
    const colours = () =>
      page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('[data-map-stage] canvas');
        const { width, height } = canvas ?? { width: 0, height: 0 };
        const dots = canvas?.getContext('2d')?.getImageData(0, 0, width, height).data ?? [];
        const often = new Map<string, number>();
        for (let i = 0; i < dots.length; i += 4) {
          const colour = `${dots[i]},${dots[i + 1]},${dots[i + 2]},${dots[i + 3]}`;
          often.set(colour, (often.get(colour) ?? 0) + 1);
        }
        // Those that fill a place of their own; the edges of letters have many faint ones.
        return [...often.values()].filter((n) => n > 5000).length;
      });
    await expect.poll(colours).toBeGreaterThan(5);
  });
}

test('search goes to a session, Enter opens it, and Back returns to the same place', async ({
  page,
}) => {
  const { list } = await open(page, 60);
  // A title with a number is one session's alone.
  const target = list.sessions.find((s) => s.state === 'running' && / \d+$/.test(s.title ?? ''));
  if (!target) throw new Error('no session to look for');

  await page.keyboard.press('/');
  const field = page.getByRole('textbox', { name: 'Search the map' });
  await expect(field).toBeFocused();
  // It has a row of its own: in the map it would hide the region in the corner.
  // Not the search of the Sessions list beside it, which comes a moment after the map.
  const search = page.getByRole('main').getByRole('search');
  const bottom = await search.evaluate((el) => el.getBoundingClientRect().bottom);
  const top = await stage(page).evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(bottom);
  await field.fill('no session has this name');
  await expect(page.getByText('Nothing found')).toBeVisible();
  await field.fill(target.title ?? '');
  await expect(search.getByText(/^\d+ sessions?$/)).toBeVisible();
  await field.press('Enter');
  await expect(field).toHaveCount(0);
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'near');
  await expect(chosen(page)).toContainText(target.title ?? '');
  await expect.poll(() => zoomOf(page)).toBe(100);

  // The address has the place by now; opening and Back keep it.
  await expect(page).toHaveURL(/\/map\?at=-?\d+(,|%2C)-?\d+(,|%2C)100$/);
  const place = page.url();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/sessions/${target.id}`));
  await page.goBack();
  await expect(page).toHaveURL(place);
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'near');
  await expect(cards(page).filter({ hasText: target.title ?? '' })).toBeInViewport();
});

test('W goes round those that wait, the arrows go to neighbours, Escape goes back out', async ({
  page,
}) => {
  await open(page, 60);
  const waiting = page.locator('[data-map-card][data-needs]');
  await page.keyboard.press('w');
  await expect(chosen(page)).toHaveAttribute('data-needs', 'true');
  const first = await chosen(page).getAttribute('data-map-card');
  await page.keyboard.press('w');
  await expect(chosen(page)).not.toHaveAttribute('data-map-card', first ?? '');
  await expect(waiting.and(chosen(page))).toBeInViewport();

  const before = await chosen(page).getAttribute('data-map-card');
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) {
    await page.keyboard.press(key);
  }
  await expect(chosen(page)).toBeInViewport();
  expect(before).toBeTruthy();
  // The ring and the reader's place are one.
  const key = await chosen(page).getAttribute('data-map-card');
  await expect(page.locator(`[data-map-node="${key}"]`)).toBeFocused();

  await page.keyboard.press('1');
  await expect.poll(() => zoomOf(page)).toBe(100);
  await page.keyboard.press('Escape');
  await expect.poll(() => zoomOf(page)).toBeLessThan(100);
  // The whole map: its tile says what it is, until the next Escape lets it go.
  await page.keyboard.press('0');
  const label = page.locator(`[data-map-label="${key}"]`);
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'far');
  await expect(label).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(label).toHaveCount(0);
});

test('a click chooses, a right click opens the row’s menu, and a session’s menu leads here', async ({
  page,
}) => {
  await open(page, 12);
  const card = cards(page).first();
  await card.click();
  await expect(card).toHaveAttribute('data-map-chosen', 'true');
  await card.click({ button: 'right' });
  const menu = page.getByRole('menu').first();
  await expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Open elsewhere' }).hover();
  await expect(page.getByRole('menuitem', { name: 'Map', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  const id = (await card.getAttribute('data-map-card')) ?? '';
  await page.goto(`/map?to=${id}`);
  await expect(chosen(page)).toHaveAttribute('data-map-card', id);
  await expect.poll(() => zoomOf(page)).toBe(100);
  await expect(page).not.toHaveURL(/to=/);

  // The menu is the Sessions list's: asked for while that still loads, it comes with it.
  let load = () => {};
  const loading = new Promise<void>((resolve) => {
    load = resolve;
  });
  await page.route(/\/assets\/sessions-host-[^/]+\.js$/, async (route) => {
    await loading;
    await route.continue();
  });
  await page.reload();
  await card.click({ button: 'right' });
  await expect(page.getByRole('menu')).toHaveCount(0);
  load();
  await expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
});

test('a region’s name stays at the top of the window while its head is above it', async ({
  page,
}) => {
  const { map } = await open(page, 60);
  const [lowest] = Object.values(map.places.nodes).sort((a, b) => b.row - a.row);
  if (!lowest || lowest.row < 2) throw new Error('no region is taller than the window');
  await page.goto(`/map?to=${encodeURIComponent(lowest.key)}`);
  await expect(chosen(page)).toHaveAttribute('data-map-card', lowest.key);
  await expect.poll(() => zoomOf(page)).toBe(100);
  // Pressed there, over the cards, the whole region shows.
  const box = await stage(page).boundingBox();
  if (!box) throw new Error('no map');
  await page.mouse.click(box.x + box.width / 2, box.y + 10);
  await expect.poll(() => zoomOf(page)).toBeLessThan(80);
});

test('which lines show is kept', async ({ page }) => {
  const kept = async () => {
    const res = await page.request.get('/api/settings');
    return ((await res.json()) as SettingsResponse).settings.mapLines;
  };
  await open(page, 60);
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  const files = page.getByRole('menuitemcheckbox', { name: 'Same files' });
  await expect(files).toBeChecked();
  await files.click();
  await expect(files).not.toBeChecked();
  await expect.poll(kept).toEqual(['started']);
  await files.click();
  await expect.poll(kept).toEqual(['started', 'files']);
});

test('a screen reader gets every session as a link under its region, with one Tab stop', async ({
  page,
}) => {
  const { map } = await open(page, MANY);
  const nav = page.getByRole('navigation', { name: 'Sessions on the map' });
  await expect(nav.getByRole('heading')).toHaveCount(Object.keys(map.places.regions).length);
  await expect(nav.getByRole('heading', { name: /^Checkout, team, 5 sessions/ })).toHaveCount(1);
  expect(await links(page).evaluateAll((all) => all.filter((a) => a.tabIndex === 0).length)).toBe(
    1,
  );
  // What the canvas draws, the list says: who started whom.
  await expect(links(page).filter({ hasText: 'Started by' }).first()).toBeAttached();
});

test('on a phone’s width nothing goes sideways and the map shows', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await open(page, 60);
  await expect(stage(page)).toBeVisible();
  const { wide, room, high } = await page.evaluate(() => ({
    wide: document.documentElement.scrollWidth,
    room: document.documentElement.clientWidth,
    high: document.querySelector('[data-map-stage]')?.getBoundingClientRect().height ?? 0,
  }));
  expect(wide).toBeLessThanOrEqual(room);
  expect(high).toBeGreaterThan(400);
  await page.getByRole('button', { name: 'Search the map' }).click();
  await expect(page.getByRole('textbox', { name: 'Search the map' })).toBeInViewport();
});

// ------------------------------------------------------------------ from near

const MOST_LIVE = 12;
const allow = (page: Page) =>
  page.locator('[data-map-answer]').getByRole('button', { name: /^Allow once/ });

/** Answers what the nearest sessions show, as the server would; the sets of ids asked for. */
async function live(page: Page): Promise<string[][]> {
  const asked: string[][] = [];
  await page.addInitScript(() => localStorage.setItem('vitrine.sessions.pane', 'chat'));
  await page.route(/\/api\/map\/previews/, (route) => {
    const q = new URL(route.request().url()).searchParams;
    const of = (key: string) => (q.get(key) ?? '').split(',').filter(Boolean);
    asked.push([...of('chat'), ...of('screen')]);
    const at = Date.now() - 60_000;
    const events: MapPreviewEvent[] = [
      ...of('chat').map(
        (id): MapPreviewEvent => ({
          t: 'chat',
          id,
          items: [
            {
              kind: 'text',
              id: `${id}-t`,
              pos: 1,
              sub: 0,
              at,
              text: 'Six tests pass.',
              messageId: 'm',
            },
          ],
          writing: null,
        }),
      ),
      ...of('screen').map(
        (id): MapPreviewEvent => ({ t: 'screen', id, text: '● On the screen', cols: 120 }),
      ),
    ];
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body: events.map((event) => `${JSON.stringify(event)}\n`).join(''),
    });
  });
  return asked;
}

test('from near twelve at most show live, either side of them, and none once the page is hidden', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1900, height: 1200 });
  const asked = await live(page);
  const { list, map } = await open(page, MANY);
  expect(asked).toEqual([]);
  const there = list.sessions.find(
    (s) => s.state === 'running' && map.places.nodes.some((n) => n.key === `s:${s.id}`),
  );
  await page.goto(`/map?to=s:${there?.id}`);
  const shown = page.locator('[data-map-preview]');
  await expect(shown.first()).toContainText('Six tests pass.');
  expect(await shown.count()).toBeLessThanOrEqual(MOST_LIVE);
  for (const ids of asked) expect(new Set(ids).size).toBeLessThanOrEqual(MOST_LIVE);
  expect(asked.at(-1)).toContain(there?.id);

  await chosen(page).locator('[data-map-side="terminal"]').click();
  await expect(chosen(page)).toContainText('On the screen');

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  // It stays for five seconds, for who only looks away.
  await page.waitForTimeout(5_500);
  const before = asked.length;
  await page.waitForTimeout(3_000);
  expect(asked).toHaveLength(before);
});

test('a message goes from the card, and Escape gives the keys back to the map', async ({
  page,
}) => {
  await live(page);
  const { list } = await open(page, 12);
  const idle = list.sessions.find((s) => s.status === 'idle');
  const sent: ChatPromptRequest[] = [];
  let refuses = true;
  await page.route(/\/chat\/prompt$/, (route) => {
    sent.push(route.request().postDataJSON() as ChatPromptRequest);
    if (!refuses) return route.fulfill({ json: { session: idle } });
    refuses = false;
    return route.fulfill({ status: 409, json: { error: 'Its folder is gone.' } });
  });
  await page.goto(`/map?to=s:${idle?.id}`);
  const box = page.locator('[data-map-front] textarea');
  await expect(box).toBeVisible();
  await page.keyboard.press('i');
  await expect(box).toBeFocused();
  await page.keyboard.type('Round it once, at the end');
  await page.keyboard.press('Enter');
  // What did not arrive is back in the box, and goes again as the same message.
  await expect(page.getByText('Its folder is gone.')).toBeVisible();
  await expect(box).toHaveValue('Round it once, at the end');
  await box.press('Enter');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]?.text).toBe('Round it once, at the end');
  expect(sent[0]?.sendId).toBeTruthy();
  expect(sent[1]?.sendId).toBe(sent[0]?.sendId as string);
  await expect(box).toHaveValue('');

  // In a hand the card is as the others are: the line to write on is there, and not the box.
  const line = chosen(page).locator('[data-map-message]');
  await expect(line).not.toBeVisible();
  const at = await chosen(page).boundingBox();
  if (!at) throw new Error('no card');
  await drag(page, { x: at.x + 150, y: at.y + 14 }, { x: at.x + 190, y: at.y + 40 });
  await expect(line).toBeVisible();
  // Its words stand on the card's last line, where the others have them.
  const under = await line.evaluate((el) => {
    const words = document.createRange();
    words.selectNodeContents(el);
    const card = el.closest('[data-map-card]')?.getBoundingClientRect();
    return (card?.bottom ?? 0) - words.getBoundingClientRect().bottom;
  });
  expect(under).toBeLessThan(20);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(line).not.toBeVisible();

  // It begins to ask something while one writes: the box stays, or the next letters were keys of the map.
  await box.pressSequentially('And then ');
  if (idle) Object.assign(idle, { state: 'running', status: 'waiting', waitingFor: 'an answer' });
  // A change that names no session, as the session's own would be: the list is read again.
  await page.request.patch('/api/settings', { data: { mapLines: [] } });
  await page.request.post('/api/settings/reset', { data: { keys: ['mapLines'] } });
  await expect(
    page.locator('[data-map-chosen]').getByRole('button', { name: 'Answer…', includeHidden: true }),
  ).toBeVisible({ timeout: 15_000 });
  await page.keyboard.type('w0x');
  await expect(box).toHaveValue('And then w0x');
  await page.keyboard.press('Escape');
  await expect(page.locator(`[data-map-node="s:${idle?.id}"]`)).toBeFocused();
  await expect(box).toHaveCount(0);
});

/** A command so long that it has to be scrolled to be read. */
const question = (sessionId: string): ChatRequest => ({
  id: 'asked',
  sessionId,
  kind: 'permission',
  tool: 'Bash',
  target: Array.from({ length: 60 }, (_, i) => `echo ${i} &&`).join('\n'),
  detail: null,
  suggestions: [],
  questions: null,
  plan: null,
  mode: null,
  at: Date.now(),
  until: Date.now() + 3_600_000,
});

test('what a session asks stands beside it, and is allowed only once it was read to its end', async ({
  page,
}) => {
  await live(page);
  const { list, map } = await open(page, 60);
  const asks = list.sessions.find(
    (s) => s.status === 'waiting' && map.places.nodes.some((n) => n.key === `s:${s.id}`),
  );
  const request = question(asks?.claudeSessionId ?? '');
  await page.route(/\/api\/chat\/requests$/, (route) =>
    route.fulfill({ json: { requests: [request] } }),
  );
  await page.goto(`/map?to=s:${asks?.id}`);
  await chosen(page).getByRole('button', { name: 'Answer…', includeHidden: true }).click();
  const card = page.locator('[data-map-answer]');
  await expect(card).toHaveAttribute('data-map-answer', 'ready');
  await expect(allow(page)).toBeDisabled();
  const [own, its] = [await chosen(page).boundingBox(), await card.boundingBox()];
  if (!own || !its) throw new Error('not there');
  const apart =
    its.x >= own.x + own.width ||
    its.x + its.width <= own.x ||
    its.y >= own.y + own.height ||
    its.y + its.height <= own.y;
  expect(apart).toBe(true);

  await card.locator('pre').evaluate((el) => {
    const box = el.closest('[tabindex="0"]') ?? el;
    box.scrollTop = box.scrollHeight;
  });
  await expect(allow(page)).toBeEnabled();

  // While sessions are chosen for one message the button is there too, and does the same.
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await page.keyboard.press('x');
  await expect(page.getByRole('toolbar', { name: 'Chosen sessions' })).toContainText('1 chosen');
  await chosen(page).getByRole('button', { name: 'Answer…', includeHidden: true }).click();
  await expect(card).toBeVisible();
});

test('from far the keys say whose tile they are on, while several are chosen too', async ({
  page,
}) => {
  await open(page, MANY);
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'far');
  const label = page.locator('[data-map-label]');
  await page.keyboard.press('ArrowRight');
  await expect(label).toBeVisible();
  const first = await label.getAttribute('data-map-label');
  await page.keyboard.press('x');
  await page.keyboard.press('ArrowDown');
  await expect(label).toBeVisible();
  expect(await label.getAttribute('data-map-label')).not.toBe(first);

  // Also once the dialog for them is closed again.
  await page.keyboard.press('x');
  await page.keyboard.press('i');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(label).toBeVisible();
});

test('one text to several: who cannot take it says why, and a second press reaches only who missed it', async ({
  page,
}) => {
  const { list } = await open(page, 12);
  const [asks, a, b, c] = list.sessions.filter((s) => s.status === 'idle' || s.status === 'busy');
  if (!a || !b || !c || !asks) throw new Error('too few');
  Object.assign(asks, { state: 'running', status: 'waiting', waitingFor: 'an answer' });
  const sent: { to: string; id: string }[] = [];
  let fails = true;
  await page.route(/\/chat\/prompt$/, (route) => {
    const to = new URL(route.request().url()).pathname.split('/').at(-3) ?? '';
    sent.push({ to, id: (route.request().postDataJSON() as ChatPromptRequest).sendId ?? '' });
    if (to === b.id && fails) {
      fails = false;
      return route.fulfill({ status: 409, json: { error: 'Its folder is gone.' } });
    }
    return route.fulfill({ json: { session: a } });
  });
  await page.reload();
  const bar = page.getByRole('toolbar', { name: 'Chosen sessions' });
  const on = (id: string) => page.locator(`[data-map-card="s:${id}"]`);
  for (const s of [a, b, asks]) await on(s.id).click({ modifiers: ['Shift'] });
  await expect(bar).toContainText('3 chosen');
  // The keys do the same: C comes in, and goes again.
  await on(c.id).click();
  await page.keyboard.press('x');
  await expect(bar).toContainText('4 chosen');
  await page.keyboard.press('x');
  await expect(bar).toContainText('3 chosen');

  // The row's menu is for all of them, and its Choose is the map's, not the list's beside it.
  await on(c.id).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'More' }).hover();
  await page.getByRole('menuitem', { name: 'Choose' }).click();
  await expect(bar).toContainText('4 chosen');
  await expect(page.locator('[data-session-row][data-chosen="true"]')).toHaveCount(0);
  await on(c.id).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /^Done/ })).toContainText('4');
  await page.getByRole('menuitem', { name: 'Leave out of the choice' }).click();
  await expect(bar).toContainText('3 chosen');

  await page.keyboard.press('i');
  const dialog = page.getByRole('dialog', { name: 'Message to 2 of 3 sessions' });
  const line = (id: string) => dialog.locator(`[data-map-several-to="${id}"]`);
  await expect(line(asks.id)).toContainText('Waits for you: answer it first');
  await expect(line(asks.id).getByRole('checkbox')).toBeDisabled();
  await dialog.getByRole('textbox').fill('Stop and commit what you have');
  await dialog.getByRole('button', { name: 'Send to 2' }).click();
  await expect(line(b.id)).toContainText('Not sent: Its folder is gone.');
  await expect(line(a.id)).toContainText('Sent');
  await dialog.getByRole('button', { name: 'Send again to 1' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent.map((s) => s.to)).toEqual([a.id, b.id, b.id]);
  // The same press for the one it missed, so it is typed once however the first one ended.
  expect(sent[2]?.id).toBe(sent[1]?.id as string);
  expect(sent[0]?.id).not.toBe(sent[1]?.id);
  // Who got it is no longer chosen; who could not take it still is, until Escape.
  await expect(bar).toContainText('1 chosen');
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
});

// ------------------------------------------------------------------- arranging

const placesNow = async (page: Page): Promise<MapResponse['places']> =>
  ((await (await page.request.get('/api/map')).json()) as MapResponse).places;

/** Drags from one point of the page to another, in steps as a hand does. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 6, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
}

test('a session and a region go where they are put and stay there; tidied up, it can be undone', async ({
  page,
}) => {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const ids: string[] = [];
  for (const title of ['Map: the cart', 'Map: the receipt']) {
    const data = { cwd: shop, title, cols: 100, rows: 30 };
    const res = await page.request.post('/api/hosted-sessions', { headers, data });
    expect(res.status()).toBe(201);
    ids.push(((await res.json()) as HostedSessionResponse).session.id);
  }
  await expect.poll(async () => (await placesNow(page)).nodes.length).toBe(ids.length);
  const before = await placesNow(page);
  const region = before.regions.find((r) => before.nodes.some((n) => n.region === r.key));
  const node = before.nodes.find((n) => n.region === region?.key);
  if (!region || !node) throw new Error('nothing on the map');
  const zoom = 50;
  const middle = { x: region.x + 400, y: region.y + 400 };
  await page.goto(`/map?at=${middle.x},${middle.y},${zoom}`);
  const card = page.locator(`[data-map-card="${node.key}"]`);
  await expect(card).toBeVisible();
  /** A point of the map, on the page. */
  const on = async (p: { x: number; y: number }) => {
    const box = await stage(page).boundingBox();
    const [x = 0, y = 0, percent = 100] = (new URL(page.url()).searchParams.get('at') ?? '')
      .split(',')
      .map(Number);
    if (!box) throw new Error('no map');
    return {
      x: box.x + box.width / 2 + ((p.x - x) * percent) / 100,
      y: box.y + box.height / 2 + ((p.y - y) * percent) / 100,
    };
  };
  const half = (r: { x: number; y: number; w: number; h: number }) => ({
    x: r.x + r.w / 2,
    y: r.y + r.h / 2,
  });
  const own = nodeRect(region, node);
  const cell = { col: node.col === 0 ? 1 : 0, row: node.row };
  const there = nodeRect(region, cell);

  // Not in focus, a drag on it moves the map.
  await drag(page, await on(half(own)), await on({ x: half(own).x + 96, y: half(own).y }));
  await page.mouse.up();
  await expect.poll(async () => (await card.boundingBox())?.x ?? 0).toBeGreaterThan(0);
  expect(await placesNow(page)).toEqual(before);

  // In focus it goes along, and lands in the cell it is over.
  await expect
    .poll(() => new URL(page.url()).searchParams.get('at'))
    .not.toBe(`${middle.x},${middle.y},${zoom}`);
  const at = await on(half(own));
  await page.mouse.click(at.x, at.y);
  await expect(chosen(page)).toHaveAttribute('data-map-card', node.key);
  await drag(page, at, await on(half(there)));
  await expect(stage(page)).toHaveAttribute('data-arranging', 'node');
  // It alone is carried, and no longer once it is let go.
  const carried = page.locator('[data-map-held]');
  await expect(carried).toHaveCount(1);
  await expect(carried).toHaveAttribute('data-map-card', node.key);
  // Escape gives up: nothing was moved.
  await page.keyboard.press('Escape');
  await expect(carried).toHaveCount(0);
  await expect(stage(page)).not.toHaveAttribute('data-arranging', /.*/);
  // Nor does the map go along with the hand that still holds the button.
  const still = await card.boundingBox();
  await page.mouse.move(at.x + 140, at.y + 90, { steps: 4 });
  expect(await card.boundingBox()).toEqual(still);
  await page.mouse.up();
  await expect(chosen(page)).toHaveAttribute('data-map-card', node.key);
  expect(await placesNow(page)).toEqual(before);
  // A right click meanwhile opens the menu and lets go of it, where it was.
  await drag(page, at, await on(half(there)));
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(stage(page)).not.toHaveAttribute('data-arranging', /.*/);
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  expect(await placesNow(page)).toEqual(before);
  await drag(page, at, await on(half(there)));
  await page.mouse.up();
  const nodeNow = async () => (await placesNow(page)).nodes.find((n) => n.key === node.key);
  await expect.poll(nodeNow).toMatchObject({ ...cell, by: 'person' });
  const box = await card.boundingBox();
  const corner = await on(there);
  expect(Math.abs((box?.x ?? 0) - corner.x)).toBeLessThan(2);

  // By the keys it goes back.
  await page.keyboard.press(cell.col === 0 ? 'Alt+ArrowRight' : 'Alt+ArrowLeft');
  await expect.poll(nodeNow).toMatchObject({ col: node.col, row: node.row, by: 'person' });

  // The region by its name, a hundred or so to the left where nothing is.
  const regionNow = async () =>
    (await placesNow(page)).regions.find((r) => r.key === region.key) ?? region;
  const name = await on({ x: region.x + 24 + 80, y: region.y + 48 });
  await drag(page, name, { x: name.x - 120, y: name.y + 40 });
  await expect(stage(page)).toHaveAttribute('data-arranging', 'region');
  // The cards at its old place are pale: the region itself is under the hand.
  await expect(card).toHaveCSS('opacity', '0.35');
  await page.mouse.up();
  await expect(card).toHaveCSS('opacity', '1');
  await expect.poll(async () => (await regionNow()).by).toBe('person');
  const moved = await regionNow();
  expect([Math.abs(moved.x % 24), Math.abs(moved.y % 24)]).toEqual([0, 0]);
  expect(Math.abs(moved.x - (region.x - 240))).toBeLessThanOrEqual(24);

  // It stays so for whoever opens the map again.
  await page.reload();
  await expect(links(page).first()).toBeAttached();
  expect(await regionNow()).toEqual(moved);

  // Tidied up, and undone.
  const arranged = await placesNow(page);
  await page.getByRole('button', { name: 'Show', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Tidy up/ }).click();
  await expect(page.getByText('The map is tidied up')).toBeVisible();
  expect((await placesNow(page)).regions.some((r) => r.by)).toBe(false);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => placesNow(page)).toEqual(arranged);

  // From the palette the map shows the whole of it too, and the address keeps where one looks.
  await page.goto(`/map?at=${middle.x},${middle.y},${zoom}`);
  await expect(card).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox').fill('Tidy up');
  await page.getByRole('option', { name: /^Tidy up/ }).click();
  await expect(page.getByText('The map is tidied up').first()).toBeVisible();
  await expect.poll(() => zoomOf(page)).not.toBe(zoom);
  await expect(page).toHaveURL(new RegExp(`[?&]at=(?!.*${zoom}$)`));
  for (const id of ids) {
    await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
  }
});

test('a small map shows where one is while the window has only a part, and goes there', async ({
  page,
}) => {
  await open(page, MANY);
  const small = page.locator('[data-map-small]');
  await expect(small).toHaveCount(0);
  await page.keyboard.press('1');
  await expect(small).toBeVisible();
  const frame = page.locator('[data-map-small-frame]');
  const before = await frame.boundingBox();
  const box = await small.boundingBox();
  if (!box || !before) throw new Error('no small map');
  await page.mouse.click(box.x + 20, box.y + 30);
  await expect
    .poll(async () => {
      const now = await frame.boundingBox();
      return now ? Math.round(now.x + now.width / 2 - box.x) : 0;
    })
    .toBeLessThanOrEqual(24);
  // A card one works with in that corner is not covered: the small map goes until it is elsewhere.
  await page.keyboard.press('w');
  await page.keyboard.press('1');
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'near');
  await expect(chosen(page)).toBeVisible();
  await expect.poll(() => zoomOf(page)).toBe(100);
  await expect(small).toBeVisible();
  const card = await chosen(page).boundingBox();
  const all = await stage(page).boundingBox();
  if (!card || !all) throw new Error('no card');
  const by = {
    x: all.x + all.width - 30 - (card.x + card.width),
    y: all.y + all.height - 30 - (card.y + card.height),
  };
  await page.mouse.move(all.x + all.width / 2, all.y + all.height / 2);
  await page.mouse.wheel(-by.x, -by.y);
  await expect(small).toHaveCount(0);
  await page.mouse.wheel(by.x, by.y);
  await expect(small).toBeVisible();
  // In a hand it stays until that lets go of it, though the map goes on under it to the same place.
  const held = await frame.boundingBox();
  if (!held) throw new Error('no frame');
  const grip = { x: held.x + held.width / 2, y: held.y + held.height / 2 };
  const share = held.width / all.width;
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x - by.x * share, grip.y - by.y * share, { steps: 6 });
  await expect
    .poll(async () => Math.round(((await chosen(page).boundingBox())?.x ?? 0) - card.x - by.x))
    .toBeLessThan(60);
  await expect(small).toBeVisible();
  await page.mouse.up();
  await expect(small).toHaveCount(0);
  await page.mouse.move(all.x + all.width / 2, all.y + all.height / 2);
  await page.mouse.wheel(by.x, by.y);
  await expect(small).toBeVisible();
  // Nor does a session in the hand go under it.
  const top = await chosen(page).boundingBox();
  if (!top) throw new Error('no card');
  await page.mouse.move(top.x + top.width / 2, top.y + 12);
  await page.mouse.down();
  await page.mouse.move(top.x + top.width / 2 + 30, top.y + 30, { steps: 4 });
  await expect(small).toHaveCSS('opacity', '0');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(small).toHaveCSS('opacity', '1');
  await page.keyboard.press('0');
  await expect(small).toHaveCount(0);
});

// ------------------------------------------------------------------ on a phone

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  });

  const sheet = (page: Page) => page.locator('[data-map-sheet]');
  /** The middle of a card. */
  const middle = async (page: Page, id: string) => {
    const box = await page.locator(`[data-map-card="s:${id}"]`).boundingBox();
    if (!box) throw new Error(`${id} is no card`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  /** Puts a finger down, moves it in steps as a hand does, and lifts it. */
  const swipe = async (
    page: Page,
    from: { x: number; y: number },
    by: { x: number; y: number },
  ): Promise<void> => {
    const touch = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });
    await send('touchStart', from.x, from.y);
    for (let i = 1; i <= 8; i++) {
      await send('touchMove', from.x + (by.x * i) / 8, from.y + (by.y * i) / 8);
    }
    await send('touchEnd');
  };
  /** What stands in the bar, from left to right: no part may lie on the next. */
  const inBar = (page: Page) =>
    page.evaluate(() => {
      const bar = document.querySelector('[data-page-name]')?.closest('header');
      const parts = [...(bar?.querySelectorAll('[data-page-name], button, [aria-live]') ?? [])];
      const boxes = parts
        .map((el) => ({
          name: el.textContent || el.getAttribute('aria-label'),
          box: el.getBoundingClientRect(),
        }))
        .filter(({ box }) => box.width > 0)
        .sort((a, b) => a.box.left - b.box.left);
      return boxes.map(({ name, box }, i) => ({
        name,
        wide: Math.round(box.width),
        free: Math.round((boxes[i + 1]?.box.left ?? window.innerWidth) - box.right),
      }));
    });
  /** Goes to a session; its card's middle once the map rests there, which the address says. */
  const arrive = async (page: Page, id = '') => {
    await page.goto(`/map?to=s:${id}`);
    await expect(page).toHaveURL(/[?&]at=[^&]*100$/);
    await expect(chosen(page)).toBeInViewport();
    return middle(page, id);
  };

  test('the map opens on the region that waits; a tap shows one session live, and writes to it', async ({
    page,
  }) => {
    const asked = await live(page);
    const { list, map } = await open(page, 60);
    // Three cards side by side, the one that waits longest among them.
    await expect(stage(page)).toHaveAttribute('data-map-stage', 'mid');
    const longest = list.sessions
      .filter((s) => s.status === 'waiting' && map.places.nodes.some((n) => n.key === `s:${s.id}`))
      .sort((a, b) => (a.activeAt ?? 0) - (b.activeAt ?? 0))[0];
    const own = await page.locator(`[data-map-card="s:${longest?.id}"]`).boundingBox();
    if (!own) throw new Error('not in sight');
    expect(own.width).toBeGreaterThan(110);
    const bar = await inBar(page);
    expect(bar.map((part) => part.name)).toContain('Map');
    expect(bar.filter((part) => part.free < 0 || part.wide < 20)).toEqual([]);
    expect(own.x).toBeGreaterThanOrEqual(0);
    expect(own.x + own.width).toBeLessThanOrEqual(393);

    // However near one comes it stays a card, and nothing is followed until one is asked for.
    const idle = list.sessions.find((s) => s.status === 'idle' && s.state === 'running');
    const at = await arrive(page, idle?.id);
    await expect(stage(page)).toHaveAttribute('data-map-stage', 'mid');
    await expect(page.locator('[data-map-small]')).toHaveCount(0);
    expect(asked).toEqual([]);

    const sent: ChatPromptRequest[] = [];
    await page.route(/\/chat\/prompt$/, (route) => {
      sent.push(route.request().postDataJSON() as ChatPromptRequest);
      return route.fulfill({ json: { session: idle } });
    });
    await page.touchscreen.tap(at.x, at.y);
    await expect(sheet(page)).toContainText('Six tests pass.');
    expect(asked).toEqual([[idle?.id]]);
    // Its own card's head is what one sees over the sheet, under the name of its region, which lies
    // over the map's first 28 px.
    await expect
      .poll(async () => {
        const head = await page.locator(`[data-map-card="s:${idle?.id}"]`).boundingBox();
        const top = (await sheet(page).boundingBox())?.y ?? 0;
        const bar = (await stage(page).boundingBox())?.y ?? 0;
        return head !== null && head.y >= bar + 28 && head.y + 40 <= top;
      })
      .toBe(true);
    const box = sheet(page).locator('textarea');
    // The keyboard comes only for who wants to write, and a phone zooms into smaller letters.
    await expect(box).not.toBeFocused();
    expect(await box.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))).toBe(16);
    await box.tap();
    await box.fill('Round it once, at the end');
    await sheet(page).getByRole('button', { name: 'Send', exact: true }).tap();
    await expect.poll(() => sent.map((s) => s.text)).toEqual(['Round it once, at the end']);
    await expect(box).toHaveValue('');
    // Its menu takes the sheet's place, and closed again with nothing chosen it gives it back.
    await sheet(page)
      .getByRole('button', { name: /: more$/ })
      .tap();
    await expect(sheet(page)).toHaveCount(0);
    await page.locator('[data-sheet-menu]').getByRole('button', { name: 'Cancel' }).tap();
    await expect(sheet(page)).toContainText('Six tests pass.');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);

    await sheet(page).getByRole('button', { name: 'Close' }).tap();
    await expect(sheet(page)).toHaveCount(0);
    await expect(stage(page)).toBeVisible();
    // A reader goes on where it was, and so does the map, with nothing of it pale.
    await expect(page.locator(`[data-map-node="s:${idle?.id}"]`)).toBeFocused();
    const back = async () => {
      const now = await middle(page, idle?.id ?? '');
      return Math.hypot(now.x - at.x, now.y - at.y);
    };
    await expect.poll(back).toBeLessThan(2);
    await expect(page.locator('[data-map-card].opacity-50')).toHaveCount(0);

    // A swipe down closes it too; a short one does not.
    await page.touchscreen.tap(at.x, at.y);
    const head = async () => {
      const box = await sheet(page).boundingBox();
      return { x: 120, y: (box?.y ?? 0) + 30 };
    };
    await expect(sheet(page)).toContainText('Six tests pass.');
    await expect.poll(async () => (await sheet(page).boundingBox())?.y ?? 0).toBeLessThan(600);
    await swipe(page, await head(), { x: 0, y: 24 });
    await expect(sheet(page)).toHaveAttribute('data-state', 'open');
    await swipe(page, await head(), { x: 4, y: 260 });
    await expect(sheet(page)).toHaveCount(0);
    await expect.poll(back).toBeLessThan(2);

    // From far its tiles are too small for a finger: a tap goes to their region, and opens nothing.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/map?at=0,0,8');
    await expect(stage(page)).toHaveAttribute('data-map-stage', 'far');
    await page.getByRole('button', { name: 'Fit', exact: true }).tap();
    // It is there at once, without a flight, and the address says where.
    await expect.poll(() => new URL(page.url()).searchParams.get('at')).not.toBe('0,0,8');
    const all = await stage(page).boundingBox();
    if (!all) throw new Error('no map');
    const far = await page.evaluate(() => {
      const [x = 0, y = 0, percent = 1] = (new URL(location.href).searchParams.get('at') ?? '')
        .split(',')
        .map(Number);
      return { x, y, zoom: percent / 100 };
    });
    const spot = map.places.nodes.find((n) => n.key === `s:${idle?.id}`);
    const place = map.places.regions.find((r) => r.key === spot?.region);
    if (!spot || !place) throw new Error('no place');
    const tile = nodeRect(place, spot);
    await page.touchscreen.tap(
      all.x + all.width / 2 + (tile.x + tile.w / 2 - far.x) * far.zoom,
      all.y + all.height / 2 + (tile.y + tile.h / 2 - far.y) * far.zoom,
    );
    await expect(stage(page)).toHaveAttribute('data-map-stage', 'mid');
    await expect(page.locator(`[data-map-card="s:${idle?.id}"]`)).toBeInViewport();
    await expect(sheet(page)).toHaveCount(0);
  });

  test('the sheet gone the map is where one looked, also when the phone was turned; two quick taps from far open nothing', async ({
    page,
  }) => {
    await live(page);
    const { list, map } = await open(page, 60);
    const idle = list.sessions.find((s) => s.status === 'idle' && s.state === 'running');
    const spot = map.places.nodes.find((n) => n.key === `s:${idle?.id}`);
    const region = map.places.regions.find((r) => r.key === spot?.region);
    if (!spot || !region) throw new Error('no place');
    const rect = nodeRect(region, spot);
    const own = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    /** What the middle of the window shows, by where the card stands in it, at 100 %. */
    const looked = async () => {
      const box = await stage(page).boundingBox();
      const card = await middle(page, idle?.id ?? '');
      if (!box) throw new Error('no map');
      return {
        x: own.x - (card.x - box.x - box.width / 2),
        y: own.y - (card.y - box.y - box.height / 2),
      };
    };
    const written = () => {
      const [x = 0, y = 0] = (new URL(page.url()).searchParams.get('at') ?? '')
        .split(',')
        .map(Number);
      return { x, y };
    };
    const apart = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.hypot(a.x - b.x, a.y - b.y);
    await arrive(page, idle?.id);

    // Moved twice and tapped before the address was written again: it says where one looked then.
    const first = page.url();
    await swipe(page, { x: 200, y: 560 }, { x: -24, y: -60 });
    await expect(page).not.toHaveURL(first);
    await swipe(page, { x: 200, y: 560 }, { x: -24, y: -60 });
    const card = await middle(page, idle?.id ?? '');
    const was = await looked();
    await page.touchscreen.tap(card.x, card.y);
    await expect(sheet(page)).toContainText('Six tests pass.');
    await expect.poll(async () => apart(written(), was)).toBeLessThan(3);

    // Turned while the sheet is up, and back again after it.
    await page.setViewportSize({ width: 852, height: 393 });
    await expect
      .poll(async () => (await stage(page).boundingBox())?.width ?? 0)
      .toBeGreaterThan(600);
    await sheet(page).getByRole('button', { name: 'Close' }).tap();
    await expect(sheet(page)).toHaveCount(0);
    await expect.poll(async () => apart(await looked(), was)).toBeLessThan(3);
    await page.setViewportSize({ width: 393, height: 852 });
    await expect.poll(async () => apart(await looked(), was)).toBeLessThan(3);

    // In a browser with its own bars the head of its card stands whole over the sheet as well.
    await page.setViewportSize({ width: 393, height: 659 });
    await expect.poll(async () => apart(await looked(), was)).toBeLessThan(3);
    const low = await middle(page, idle?.id ?? '');
    await page.touchscreen.tap(low.x, low.y);
    await expect(sheet(page)).toContainText('Six tests pass.');
    await expect
      .poll(async () => {
        const head = await page.locator(`[data-map-card="s:${idle?.id}"]`).boundingBox();
        const top = (await sheet(page).boundingBox())?.y ?? 0;
        const bar = (await stage(page).boundingBox())?.y ?? 0;
        return head !== null && head.y >= bar + 28 && head.y + 62 <= top;
      })
      .toBe(true);
    await sheet(page).getByRole('button', { name: 'Close' }).tap();
    await expect(sheet(page)).toHaveCount(0);

    // From far the second of two quick taps lands on a card the first one brought there.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/map?at=${own.x},${own.y},8`);
    await expect(stage(page)).toHaveAttribute('data-map-stage', 'far');
    const box = await stage(page).boundingBox();
    if (!box) throw new Error('no map');
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const touch = await page.context().newCDPSession(page);
    const finger = (type: 'touchStart' | 'touchEnd') =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [at],
      });
    await Promise.all([
      finger('touchStart'),
      finger('touchEnd'),
      finger('touchStart'),
      finger('touchEnd'),
    ]);
    await expect(stage(page)).toHaveAttribute('data-map-stage', 'mid');
    await page.waitForTimeout(600);
    await expect(sheet(page)).toHaveCount(0);
    await page.touchscreen.tap(at.x, at.y);
    await expect(sheet(page)).toBeVisible();
  });

  test('a tap right after a swipe opens its session, also where the browser makes no click of it', async ({
    page,
  }) => {
    await live(page);
    const { list } = await open(page, 60);
    const idle = list.sessions.find((s) => s.status === 'idle' && s.state === 'running');
    await arrive(page, idle?.id);
    // A browser may take the tap for the end of the swipe and make no click of it: none of its own
    // may be needed, and none may come as a second press.
    await page.evaluate(() => {
      document.documentElement.dataset.clicks = '0';
      window.addEventListener(
        'click',
        (event) => {
          if (!event.isTrusted) return;
          event.stopImmediatePropagation();
          const { dataset } = document.documentElement;
          dataset.clicks = String(Number(dataset.clicks) + 1);
        },
        true,
      );
    });
    await swipe(page, { x: 200, y: 560 }, { x: -24, y: -60 });
    const card = await middle(page, idle?.id ?? '');
    await page.touchscreen.tap(card.x, card.y);
    await expect(sheet(page)).toContainText('Six tests pass.');
    await expect(page.locator('html')).toHaveAttribute('data-clicks', '0');
  });

  test('what a session asks is answered from its sheet, read to its end first', async ({
    page,
  }) => {
    await live(page);
    const { list, map } = await open(page, 60);
    const asks = list.sessions.find(
      (s) => s.status === 'waiting' && map.places.nodes.some((n) => n.key === `s:${s.id}`),
    );
    let request: ChatRequest | null = question(asks?.claudeSessionId ?? '');
    await page.route(/\/api\/chat\/requests$/, (route) =>
      route.fulfill({ json: { requests: request ? [request] : [] } }),
    );
    await page.route(/\/chat\/requests\/asked$/, (route) => {
      request = null;
      return route.fulfill({ json: { outcome: 'answered', ended: null } });
    });
    const at = await arrive(page, asks?.id);
    await page.touchscreen.tap(at.x, at.y);
    await expect(sheet(page).locator('textarea')).toHaveCount(0);
    await sheet(page).getByRole('button', { name: 'Answer…' }).tap();
    const allowed = sheet(page).getByRole('button', { name: /^Allow once/ });
    await expect(allowed).toBeInViewport();
    await expect(allowed).toBeDisabled();
    await sheet(page)
      .locator('pre')
      .evaluate((el) => {
        const box = el.closest('[tabindex="0"]') ?? el;
        box.scrollTop = box.scrollHeight;
      });
    await expect(allowed).toBeEnabled();
    // Back to what it said before, and to the request again.
    await sheet(page).getByRole('button', { name: 'Back to what it said' }).tap();
    await expect(allowed).toHaveCount(0);
    await expect(sheet(page)).toContainText('Six tests pass.');
    await sheet(page).getByRole('button', { name: 'Answer…' }).tap();
    await sheet(page)
      .locator('pre')
      .evaluate((el) => {
        const box = el.closest('[tabindex="0"]') ?? el;
        box.scrollTop = box.scrollHeight;
      });
    await expect(allowed).toBeEnabled();
    // Answered, its card is over at once, though the list still says that the session waits.
    await allowed.tap();
    await expect(allowed).toHaveCount(0);
    await expect(sheet(page).getByRole('button', { name: 'Answer…' })).toBeVisible();
    await expect(sheet(page)).not.toContainText('in its terminal');

    // One that is accepted by itself says when.
    const asked = question(asks?.claudeSessionId ?? '');
    request = { ...asked, auto: { at: Date.now() + 90_000, rule: 'commands' } };
    const auto = await arrive(page, asks?.id);
    await page.touchscreen.tap(auto.x, auto.y);
    await sheet(page).getByRole('button', { name: 'Answer…' }).tap();
    await expect(sheet(page)).toContainText(/Accepted by itself in \d+ s/);

    // A plan that shows whole was read: nothing holds it back.
    request = { ...asked, kind: 'plan', tool: 'ExitPlanMode', target: null, plan: 'Two steps.' };
    const again = await arrive(page, asks?.id);
    await page.touchscreen.tap(again.x, again.y);
    await sheet(page).getByRole('button', { name: 'Answer…' }).tap();
    await expect(sheet(page).getByRole('button', { name: /^Approve/ })).toBeEnabled();
  });

  test('a finger that rests opens the row’s menu, one that wanders moves the map alone', async ({
    page,
  }) => {
    const { list } = await open(page, 60);
    const idle = list.sessions.find((s) => s.status === 'idle' && s.state === 'running');
    const at = await arrive(page, idle?.id);
    let puts = 0;
    await page.route(/\/api\/map\/places$/, (route) => {
      puts += 1;
      return route.abort();
    });
    const touch = await page.context().newCDPSession(page);
    const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = at.x, y = at.y) =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });

    // The chosen one is taken along by a mouse; a finger always moves the map.
    await finger('touchStart');
    for (let i = 1; i <= 8; i++) await finger('touchMove', at.x - i * 10, at.y - i * 10);
    await finger('touchEnd');
    await expect
      .poll(async () => Math.abs((await middle(page, idle?.id ?? '')).x - at.x + 80))
      .toBeLessThan(2);
    const now = await middle(page, idle?.id ?? '');
    await expect(sheet(page)).toHaveCount(0);
    expect(puts).toBe(0);

    await finger('touchStart', now.x, now.y);
    const menu = page.locator('[data-sheet-menu]');
    await expect(menu).toBeVisible();
    await finger('touchEnd');
    // Lifted, the finger neither closes it nor opens the other sheet.
    await expect(menu.getByRole('button', { name: 'Rename' })).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);

    // Its name is edited in the list's row at a desk, here in a dialog of its own.
    const named: unknown[] = [];
    await page.route(/\/api\/hosted-sessions\/[^/]+$/, (route) => {
      named.push(route.request().postDataJSON());
      return route.fulfill({ json: { session: idle } });
    });
    await menu.getByRole('button', { name: 'Rename' }).tap();
    const dialog = page.getByRole('dialog');
    const field = dialog.getByRole('textbox', { name: 'Rename' });
    await expect(field).toBeFocused();
    await field.fill('Not this one');
    // The cross leaves the name as it was; only Save saves it.
    await dialog.getByRole('button', { name: 'Close' }).tap();
    await expect(dialog).toHaveCount(0);
    // The focus is back where it was and the map stays: this card is cut off at the window's edge.
    const own = page.locator(`[data-map-node="s:${idle?.id}"]`);
    await expect(own).toBeFocused();
    const moved = async () => {
      const here = await middle(page, idle?.id ?? '');
      return Math.hypot(here.x - now.x, here.y - now.y);
    };
    await page.waitForTimeout(450);
    expect(await moved()).toBeLessThan(2);
    await finger('touchStart', now.x, now.y);
    await expect(menu).toBeVisible();
    await finger('touchEnd');
    await menu.getByRole('button', { name: 'Rename' }).tap();
    await field.fill('Totals once more');
    await dialog.getByRole('button', { name: 'Save' }).tap();
    await expect.poll(() => named).toEqual([{ title: 'Totals once more' }]);
    await expect(dialog).toHaveCount(0);
    await expect(own).toBeFocused();
    await page.waitForTimeout(450);
    expect(await moved()).toBeLessThan(2);

    // Several chosen: the bar holds what is done with them, and nothing lies on it.
    await finger('touchStart', now.x, now.y);
    await expect(menu).toBeVisible();
    await finger('touchEnd');
    await menu.getByRole('button', { name: /^Choose/ }).tap();
    await expect(page.locator('[data-map-picked]')).toBeVisible();
    const bar = await inBar(page);
    expect(bar.map((part) => part.name)).toContain('Message 1…');
    expect(bar.filter((part) => part.free < 0)).toEqual([]);
    await page.getByRole('button', { name: 'Clear the choice' }).tap();
    await expect(page.locator('[data-map-picked]')).toHaveCount(0);
  });

  test('More leads to the map', async ({ page }) => {
    await page.goto('/sessions');
    await page.locator('nav[data-phone-bar]').getByRole('button', { name: 'More' }).tap();
    await page.getByRole('dialog').getByText('Map', { exact: true }).tap();
    await expect(page).toHaveURL(/\/map/);
    await expect(stage(page)).toBeVisible();
  });
});
