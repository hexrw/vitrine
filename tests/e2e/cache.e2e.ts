// Each session's prompt cache on the Sessions page: sessions resumed from transcripts whose last
// request used the cache at chosen times (alive, nearly out, alive a little longer, expired) and a
// new one with nothing to go on. Each row shows the right mark and words, the terminal's bar says
// it on focus, the order "Cache: soonest to expire" puts them as specified, the mark turns to
// running out as the page's clock passes ten minutes left, the filter keeps the live ones, a line
// of a card's facts that the mark starts keeps its height, and at 390 px the list, the terminal's
// bar, the board and a session's page do not scroll sideways. The transcripts are invented,
// shaped as Claude Code 2.1.33x writes them.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { openListFilters, openListView } from './column.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const MIN = 60_000;
const encode = (cwd: string) => cwd.replace(/[^A-Za-z0-9-]/g, '-');

/** A transcript whose one request was sent at `sentAt`, reading and writing the cache for an hour. */
function transcript(id: string, cwd: string, sentAt: number, cached: number): string {
  const iso = (ms: number) => new Date(ms).toISOString();
  const lines = [
    {
      type: 'user',
      sessionId: id,
      cwd,
      isSidechain: false,
      timestamp: iso(sentAt - 1000),
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content: 'Tidy the cart totals' },
    },
    {
      type: 'api-request',
      sessionId: id,
      id: `req-${id}`,
      timestamp: iso(sentAt),
      querySource: 'repl_main_thread',
    },
    {
      parentUuid: 'p',
      isSidechain: false,
      message: {
        model: 'claude-opus-5-5',
        id: `msg-${id}`,
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: 'Done: the totals are rounded once.' }],
        usage: {
          input_tokens: 2,
          output_tokens: 30,
          cache_read_input_tokens: cached - 1000,
          cache_creation_input_tokens: 1000,
          cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 },
        },
      },
      requestRef: `req-${id}`,
      promptCacheRequested: '1h',
      type: 'assistant',
      timestamp: iso(sentAt + 20_000),
      sessionId: id,
      cwd,
    },
  ];
  return lines.map((l) => `${JSON.stringify(l)}\n`).join('');
}

/** How far the page scrolls sideways at each text size setting. */
const sideways = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    const was = root.dataset.textSize;
    const out: Record<string, number> = {};
    for (const size of ['small', 'default', 'large', 'larger', 'largest']) {
      root.dataset.textSize = size;
      out[size] = root.scrollWidth - window.innerWidth;
    }
    if (was === undefined) delete root.dataset.textSize;
    else root.dataset.textSize = was;
    return out;
  });

const mark = (page: Page, title: string) =>
  page
    .getByRole('navigation', { name: 'Sessions running in Vitrine' })
    .locator('[data-session-link]', { hasText: title })
    .locator('[data-cache-mark]');

test("each session's cache: its mark and words, the order soonest to expire, the clock, the filter", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const now = Date.now();

  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  // The e2e server's Claude Code folder sits beside the work folder (tests/e2e/seed.ts).
  const transcripts = join(dirname(dirname(shop)), 'claude', 'projects', encode(shop));
  mkdirSync(transcripts, { recursive: true });

  const sessions = [
    { title: 'Coupon totals', id: 'e2ecac4e-0000-4000-8000-000000000001', sent: now - 5 * MIN },
    { title: 'Cart rounding', id: 'e2ecac4e-0000-4000-8000-000000000002', sent: now - 54 * MIN },
    { title: 'Search ranking', id: 'e2ecac4e-0000-4000-8000-000000000003', sent: now - 48.5 * MIN },
    { title: 'Tax report', id: 'e2ecac4e-0000-4000-8000-000000000004', sent: now - 180 * MIN },
  ];
  for (const s of sessions) {
    writeFileSync(join(transcripts, `${s.id}.jsonl`), transcript(s.id, shop, s.sent, 412_000));
  }
  const made: HostedSession[] = [];
  const start = async (title: string, resume: string | null) => {
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title, resume, cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    const { session } = (await res.json()) as HostedSessionResponse;
    made.push(session);
    return session;
  };
  try {
    const alive = await start('Coupon totals', sessions[0]?.id ?? null);
    for (const s of sessions.slice(1)) await start(s.title, s.id);
    await start('Fresh start', null);

    // The page's clock starts where the transcripts were written; it runs on from there.
    await page.clock.install({ time: now });
    await page.goto(`/sessions/${alive.id}`);

    // At rest a row shows its cache only once it runs out, with the minutes left; the others say
    // theirs in the row's description (and its tooltip).
    const link = (title: string) =>
      page
        .getByRole('navigation', { name: 'Sessions running in Vitrine' })
        .locator('[data-session-link]', { hasText: title });
    await expect(mark(page, 'Cart rounding')).toHaveAttribute('data-cache-mark', 'ending', {
      timeout: 30_000,
    });
    await expect(mark(page, 'Cart rounding')).toHaveAttribute(
      'title',
      /^Cache running out: [56] min left · 412 k tokens cached\nClaude reads a conversation cheaply/,
    );
    await expect(mark(page, 'Cart rounding').locator('span[aria-hidden="true"]')).toHaveText(
      /^[56]m$/,
    );
    await expect(link('Coupon totals')).toHaveAccessibleDescription(
      /Cache alive for 5\d min · 412 k tokens cached/,
    );
    await expect(link('Tax report')).toHaveAccessibleDescription(
      /Cache expired 2 h ago · next prompt re-reads 412 k tokens/,
      { timeout: 30_000 },
    );
    for (const title of ['Coupon totals', 'Search ranking', 'Tax report', 'Fresh start']) {
      await expect(mark(page, title)).toHaveCount(0);
    }

    // The terminal's bar: the minutes left, and the words in a tooltip that focus opens.
    const bar = page.locator('[data-terminal-bar] [data-cache-mark]');
    await expect(bar).toHaveText(/^5\dm$/);
    await bar.focus();
    await expect(page.getByRole('tooltip')).toContainText(/Cache alive for 5\d min/);

    // Ordered by cache: alive by time left, then expired, then nothing known.
    await openListView(page);
    await page.getByRole('menuitemradio', { name: 'Cache: soonest to expire' }).click();
    await page.keyboard.press('Escape');
    const titles = sessions.map((s) => s.title).concat('Fresh start');
    const order = async () =>
      (
        await page
          .getByRole('navigation', { name: 'Sessions running in Vitrine' })
          .locator('[data-session-link]')
          .allInnerTexts()
      )
        .map((text) => titles.find((t) => text.includes(t)))
        .filter(Boolean);
    await expect
      .poll(order)
      .toEqual(['Cart rounding', 'Search ranking', 'Coupon totals', 'Tax report', 'Fresh start']);

    // Ordered by it, every row shows its cache: alive, running out, expired and quiet, or nothing.
    await expect(mark(page, 'Coupon totals')).toHaveAttribute('data-cache-mark', 'alive');
    await expect(mark(page, 'Search ranking')).toHaveAttribute('data-cache-mark', 'alive');
    await expect(mark(page, 'Tax report')).toHaveAttribute('data-cache-mark', 'expired');
    await expect(mark(page, 'Tax report')).toContainText(/Cache expired 2 h ago/);
    await expect(mark(page, 'Fresh start')).toHaveCount(0);

    // Two minutes on, the next one is in its last ten minutes too: the mark turns by itself.
    await page.clock.fastForward('02:00');
    await expect(mark(page, 'Search ranking')).toHaveAttribute('data-cache-mark', 'ending');
    await expect(mark(page, 'Search ranking').locator('span[aria-hidden="true"]')).toHaveText(
      /^\dm$/,
    );

    // The filter keeps the sessions whose cache is alive, and says so in a chip.
    await openListFilters(page);
    await page.getByRole('menuitemcheckbox', { name: /^Cache alive/ }).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Remove the filter Cache alive' })).toBeVisible();
    await expect.poll(order).toEqual(['Cart rounding', 'Search ranking', 'Coupon totals']);

    // A card's line of facts wraps; a line the mark starts is as tall as the others, at each
    // density and text size, so the line below it is not cut into a sliver. The line is made as
    // narrow as the mark, which puts the next fact on a line of its own.
    await page.goto('/everything');
    const onCard = page.locator('main a[href^="/s/"] [data-cache-mark]').first();
    await expect(onCard).toBeVisible({ timeout: 30_000 });
    const lines = await onCard.evaluate((mark) => {
      const line = mark.parentElement;
      const next = mark.nextElementSibling;
      if (!line || !next) return [];
      const root = document.documentElement;
      const kept = { density: root.dataset.density, textSize: root.dataset.textSize };
      line.style.flex = 'none';
      const out: { at: string; height: number; line: number }[] = [];
      for (const density of ['comfortable', 'compact']) {
        for (const textSize of ['default', 'largest']) {
          Object.assign(root.dataset, { density, textSize });
          line.style.width = `${mark.getBoundingClientRect().width}px`;
          out.push({
            at: `${density}, ${textSize}`,
            height: next.getBoundingClientRect().top - line.getBoundingClientRect().top,
            line: Number.parseFloat(getComputedStyle(line).lineHeight),
          });
        }
      }
      line.style.cssText = '';
      for (const [key, value] of Object.entries(kept)) {
        if (value === undefined) delete root.dataset[key];
        else root.dataset[key] = value;
      }
      return out;
    });
    expect(lines).toHaveLength(4);
    for (const l of lines) expect(l.height, l.at).toBeCloseTo(l.line, 1);
    const sessionPage = await onCard.evaluate((m) => m.closest('a')?.getAttribute('href') ?? '');

    // A phone: the list, the terminal's bar, the board's cards and a session's page with the
    // mark's words fit its width, marks and all, at every text size.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/sessions');
    await expect(mark(page, 'Coupon totals')).toBeVisible();
    const list = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('[aria-label="Sessions running in Vitrine"]');
      return nav ? nav.scrollWidth - nav.clientWidth : 0;
    });
    expect(list).toBe(0);
    const fits = { small: 0, default: 0, large: 0, larger: 0, largest: 0 };
    expect(await sideways(page), '/sessions').toEqual(fits);
    for (const path of [`/sessions/${alive.id}`, '/', sessionPage]) {
      await page.goto(path);
      const shown = page.locator('[data-cache-mark]').filter({ visible: true });
      await expect(shown.first()).toBeVisible({ timeout: 30_000 });
      expect(await sideways(page), path).toEqual(fits);
    }
    expect(problems).toEqual([]);
  } finally {
    for (const s of made) {
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
    // Later specs list the folder's sessions to resume: these were only for this one.
    for (const s of sessions) rmSync(join(transcripts, `${s.id}.jsonl`), { force: true });
  }
});
