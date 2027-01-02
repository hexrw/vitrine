// All screens (docs/map.md, "All screens"): the map's sessions as tiles that show their screens, in a
// grid that fills the window. That the map opens with them while they can be read, and not with more;
// who stands first; what is asked of the server for 12 and for 300 of them, and nothing once the page
// is hidden; that a press goes closer to the session itself and Escape back out, to the tiles and then
// to where the map was; the keys, the search, the setting and the palette; and a phone. The sessions
// and what they show are invented here (map-rows.ts), as the server would answer it.
import { expect, type Page, test } from '@playwright/test';
import type { MapPreviewEvent, MapStill } from '../../src/shared/types.ts';
import { keysReady } from './keys.ts';
import { type MapRows, mapRows } from './map-rows.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const MANY = 300;
const MOST_LIVE = 12;
const MOST_ASKED = 100;

const stage = (page: Page) => page.locator('[data-map-stage]');
const grid = (page: Page) => page.locator('[data-map-screens]');
const cards = (page: Page) => page.locator('[data-map-card]');
const stills = (page: Page) => page.locator('[data-map-still]');
const button = (page: Page) => page.getByRole('button', { name: 'All screens', exact: true });
const links = (page: Page) =>
  page.getByRole('navigation', { name: 'Sessions on the map' }).getByRole('link');

interface Asked {
  /** The ids of each request for stills, and of each stream. */
  stills: string[][];
  live: string[][];
}

/** The page with so many sessions; what they show is answered here. */
async function open(page: Page, count: number, at = '', change?: (rows: MapRows) => void) {
  const rows = mapRows(count);
  change?.(rows);
  const asked: Asked = { stills: [], live: [] };
  const idsOf = (url: string) => {
    const q = new URL(url).searchParams;
    return ['chat', 'screen'].flatMap((as) =>
      (q.get(as) ?? '')
        .split(',')
        .filter(Boolean)
        .map((one) => one.split('~') as [id: string, v?: string]),
    );
  };
  await page.addInitScript(() => localStorage.setItem('vitrine.sessions.pane', 'chat'));
  await page.route(/\/api\/hosted-sessions(\?.*)?$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: rows.list }) : route.continue(),
  );
  await page.route(/\/api\/map$/, (route) => route.fulfill({ json: rows.map }));
  await page.route(/\/api\/map\/stills/, (route) => {
    const ids = idsOf(route.request().url());
    asked.stills.push(ids.map(([id]) => id));
    const found = ids.map(
      ([id, v]): MapStill =>
        v
          ? { t: 'same', id }
          : {
              t: 'chat',
              id,
              v: '1',
              lines: [
                { by: 'you', text: 'Look at how it is done now.' },
                { by: 'claude', text: `The end of ${Number(id.slice(-12))}.` },
              ],
            },
    );
    return route.fulfill({ json: { stills: found } });
  });
  await page.route(/\/api\/map\/previews/, (route) => {
    const ids = idsOf(route.request().url()).map(([id]) => id);
    asked.live.push(ids);
    const body = ids.map((id): string => {
      const event: MapPreviewEvent = {
        t: 'chat',
        id,
        items: [
          {
            kind: 'text',
            id: `${id}-t`,
            pos: 1,
            sub: 0,
            at: Date.now() - 60_000,
            text: 'Six tests pass.',
            messageId: 'm',
          },
        ],
        writing: null,
      };
      return `${JSON.stringify(event)}\n`;
    });
    return route.fulfill({ contentType: 'application/x-ndjson', body: body.join('') });
  });
  await page.goto(`/map${at}`);
  await expect(links(page)).toHaveCount(rows.map.places.nodes.length);
  return { ...rows, asked };
}

test('a few sessions: the map opens with every screen, whole in the window, who waits first', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { list, asked } = await open(page, 12);
  await expect(grid(page)).toBeVisible();
  await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(cards(page)).toHaveCount(12);
  await expect(stills(page)).toHaveCount(12);
  const ended = /The end of \d+\.|Six tests pass\./;
  for (const tile of await stills(page).all()) await expect(tile).toContainText(ended);

  const room = await stage(page).boundingBox();
  const boxes = await cards(page).evaluateAll((all) =>
    all.map((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom, needs: el.hasAttribute('data-needs') };
    }),
  );
  if (!room) throw new Error('no map');
  for (const [i, a] of boxes.entries()) {
    expect(a.right - a.left).toBeGreaterThanOrEqual(199);
    expect(a.left).toBeGreaterThanOrEqual(room.x);
    expect(a.top).toBeGreaterThanOrEqual(room.y);
    expect(a.right).toBeLessThanOrEqual(room.x + room.width);
    expect(a.bottom).toBeLessThanOrEqual(room.y + room.height);
    for (const b of boxes.slice(i + 1)) {
      const apart =
        a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      expect(apart).toBe(true);
    }
  }
  // A reader's list and Tab follow the tiles: the one that waits longest is the first.
  const waits = list.sessions
    .filter((s) => s.status === 'waiting')
    .sort((a, b) => (a.activeAt ?? 0) - (b.activeAt ?? 0));
  if (waits[0]) await expect(links(page).first()).toContainText(waits[0].title ?? '');
  expect(asked.stills.flat().length).toBeGreaterThan(0);
  for (const ids of asked.live) expect(ids.length).toBeLessThanOrEqual(MOST_LIVE);
});

test('a press goes closer to the session itself, Escape back to the tiles and then to the map', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { list } = await open(page, 12, '?at=1000,700,40');
  // Where one looked on the map is what the address says: it opens there.
  await expect(grid(page)).toHaveCount(0);
  await button(page).click();
  await expect(grid(page)).toBeVisible();
  await expect(page).toHaveURL(/[?&]all=true/);

  const idle = list.sessions.find((s) => s.status === 'idle' && s.state === 'running');
  const tile = page.locator(`[data-map-card="s:${idle?.id}"]`);
  const small = await tile.boundingBox();
  // On the way the tile's words only grow to their size there: never past it, to jump back.
  await expect(tile.locator('[data-map-still]')).toBeVisible();
  await tile.evaluate((el: HTMLElement) => {
    const look = () => {
      const words = el.querySelector('[data-map-preview] p, [data-map-still] p');
      if (words) {
        const scale = el.getBoundingClientRect().width / el.offsetWidth;
        const size = Number.parseFloat(getComputedStyle(words).fontSize) * scale;
        el.dataset.largest = String(Math.max(Number(el.dataset.largest ?? 0), size));
      }
      requestAnimationFrame(look);
    };
    look();
  });
  await tile.click({ position: { x: 60, y: 60 } });
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'near');
  await expect(tile.locator('[data-map-preview]')).toContainText('Six tests pass.');
  await expect(
    page.getByRole('region', { name: `Message to ${idle?.title}` }).getByRole('textbox'),
  ).toBeVisible();
  await expect
    .poll(async () => (await tile.boundingBox())?.width ?? 0)
    .toBeGreaterThan((small?.width ?? 0) * 1.5);
  const largest = Number(await tile.getAttribute('data-largest'));
  expect(largest).toBeGreaterThan(12);
  expect(largest).toBeLessThanOrEqual(18);

  await keysReady(page);
  await page.keyboard.press('Escape');
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'mid');
  await expect(cards(page)).toHaveCount(12);
  await page.keyboard.press('Escape');
  await expect(grid(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/all=/);
  // Where one looked on the map before, give or take what the address rounds.
  const at = (new URL(page.url()).searchParams.get('at') ?? '').split(',').map(Number);
  expect(at).toHaveLength(3);
  for (const [i, was] of [1000, 700, 40].entries()) {
    expect(Math.abs((at[i] ?? 0) - was)).toBeLessThanOrEqual(1);
  }
});

test('the keys: A, the arrows from tile to tile, Enter closer and then into it, and Back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 12, '?at=1000,700,40');
  await keysReady(page);
  await page.keyboard.press('a');
  await expect(grid(page)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  const chosen = page.locator('[data-map-chosen]');
  await expect(chosen).toHaveCount(1);
  const first = await chosen.getAttribute('data-map-card');
  await page.keyboard.press('ArrowRight');
  await expect(chosen).not.toHaveAttribute('data-map-card', first ?? '');
  const second = (await chosen.getAttribute('data-map-card')) ?? '';
  await page.keyboard.press('Enter');
  await expect(stage(page)).toHaveAttribute('data-map-stage', 'near');
  await expect(chosen).toHaveAttribute('data-map-card', second);
  // The flight ends before the next one counts.
  await expect(chosen.locator('[data-map-preview]')).toBeVisible();
  await expect(async () => {
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/sessions/${second.slice(2)}`), { timeout: 1000 });
  }).toPass();
  await page.goBack();
  await expect(grid(page)).toBeVisible();
});

test('300 sessions: the map opens as the map; all screens scroll, in a few requests and no elements', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { asked } = await open(page, MANY);
  await expect(grid(page)).toHaveCount(0);
  expect(asked.stills).toEqual([]);

  await button(page).click();
  await expect(grid(page)).toBeVisible();
  const line = page.locator('[data-map-shown]');
  await expect(line).toHaveText(/^\d+ of 300 shown: the ones that need you, then the most recent$/);
  await expect.poll(() => new Set(asked.stills.flat()).size).toBeGreaterThan(MANY - 1 - MOST_LIVE);
  for (const ids of asked.stills) expect(ids.length).toBeLessThanOrEqual(MOST_ASKED);
  for (const ids of asked.live) expect(ids.length).toBeLessThanOrEqual(MOST_LIVE);

  // A wheel's notch goes down the tiles, not closer. The longest task of the page is told for who
  // measures it (docs/map.md, "What it costs"); the limit is for two slow shared cores.
  const names = page.locator('[data-map-stage] canvas').first();
  const before = await names.screenshot();
  const longest = await page.evaluate(async () => {
    const el = document.querySelector('[data-map-stage]');
    if (!el) throw new Error('no map');
    const box = el.getBoundingClientRect();
    const tasks: number[] = [];
    const seen = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push(entry.duration);
    });
    seen.observe({ entryTypes: ['longtask'] });
    await new Promise<void>((done) => {
      const start = performance.now();
      const step = () => {
        el.dispatchEvent(
          new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            deltaY: 24,
            clientX: box.left + box.width / 2,
            clientY: box.top + box.height / 2,
          }),
        );
        if (performance.now() - start < 1000) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    seen.disconnect();
    return Math.max(0, ...tasks);
  });
  console.log(`300 tiles, scrolled for a second: the longest task ${Math.round(longest)} ms`);
  expect(longest, 'the longest task of the page, in ms').toBeLessThan(250);
  await expect(grid(page)).toBeVisible();
  expect((await names.screenshot()).equals(before)).toBe(false);

  // The map's own search narrows them.
  await page.getByRole('button', { name: 'Search the map' }).click();
  await page.getByRole('textbox', { name: 'Search the map' }).fill('coupon');
  await expect.poll(() => links(page).count()).toBeLessThan(MANY / 4);
  await expect(line).toHaveCount(0);
  await expect(links(page).first()).toContainText(/coupon/i);
  await page.keyboard.press('Escape');
  await expect(links(page)).toHaveCount(MANY);
});

test('nothing is asked once the page is hidden, and at once as it comes back', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 1100 });
  const { asked } = await open(page, 30, '?all=true');
  await expect(grid(page)).toBeVisible();
  await expect.poll(() => asked.stills.length).toBeGreaterThan(1);
  const turn = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await turn(true);
  // One that was under way, and the stream, which is let go after five seconds.
  await page.waitForTimeout(6_000);
  const before = [asked.stills.length, asked.live.length];
  await page.waitForTimeout(5_000);
  expect([asked.stills.length, asked.live.length]).toEqual(before);
  await turn(false);
  await expect.poll(() => asked.stills.length).toBeGreaterThan(before[0] ?? 0);
});

test('turned off in Settings the map opens as the map; the palette still shows all screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.request.patch('/api/settings', { data: { mapAllScreens: false } });
  await open(page, 12);
  await expect(cards(page).first()).toBeVisible();
  await expect(grid(page)).toHaveCount(0);
  await keysReady(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox').fill('Show all screens');
  await page.getByRole('option', { name: /^Show all screens/ }).click();
  await expect(grid(page)).toBeVisible();
  await page.request.post('/api/settings/reset', { data: { keys: ['mapAllScreens'] } });
});

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  });

  test('two tiles across, and a tap brings one session up in its sheet', async ({ page }) => {
    const { asked } = await open(page, 24);
    // It opens on a region, as before: its tiles would be too small to read.
    await expect(grid(page)).toHaveCount(0);
    await button(page).tap();
    await expect(grid(page)).toBeVisible();
    await expect(page.locator('[data-map-shown]')).toHaveText(/^\d+ of 24 shown$/);
    await expect.poll(() => new Set(asked.stills.flat()).size).toBe(24);
    expect(asked.live).toEqual([]);

    const box = await stage(page).boundingBox();
    if (!box) throw new Error('no map');
    // The middle of the first tile's lower half: under its group's name.
    await page.touchscreen.tap(box.x + 95, box.y + 110);
    const sheet = page.locator('[data-map-sheet]');
    await expect(sheet).toContainText('Six tests pass.');
    expect(asked.live.at(-1)).toHaveLength(1);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(393);
  });

  test('a small tile asks for the icon that was chosen for its session', async ({ page }) => {
    const asked: string[] = [];
    await page.route(/\/api\/icons\?names=/, (route) => {
      const names = (new URL(route.request().url()).searchParams.get('names') ?? '').split(',');
      asked.push(...names);
      const drawing = {
        body: '<circle cx="12" cy="12" r="9" fill="currentColor"/>',
        width: 24,
        height: 24,
      };
      const icons = Object.fromEntries(names.map((name) => [name, drawing]));
      return route.fulfill({ json: { icons, pending: [] } });
    });
    // All screens at once: no row and no card on the page has drawn these before.
    await open(page, 24, '?all=true', ({ list }) => {
      for (const [i, s] of list.sessions.entries()) {
        s.icon = { name: `tabler:number-${i}`, color: 'teal', by: 'owner' };
      }
    });
    await expect(grid(page)).toBeVisible();
    // Down the tiles, each as it comes into the window.
    await expect
      .poll(async () => {
        await stage(page).dispatchEvent('wheel', { deltaY: 200, clientX: 200, clientY: 400 });
        return new Set(asked).size;
      })
      .toBe(24);
  });
});
