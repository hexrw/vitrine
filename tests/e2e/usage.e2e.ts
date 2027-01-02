// The Usage page on the seeded store (docs/usage.md): cost at list price against the period before,
// the ranges (today, 30 days, custom, by keyboard too), the chart split by model in the colours of
// its list, which also filters it, a longer range's calendar, the most expensive sessions and one
// session's part; a flagged session's mark on its card and its notice with the
// link to its part of the page; a session removed for good named plainly, with no link, and its
// part in one line; nothing scrolls sideways at 390 px. Its Inbox notification is
// checked by inbox.e2e.ts, which runs earlier and empties the Inbox. The plan's limits are one line
// on it, which leads to their own page (/usage/limits): a card per subscription with its state, at a
// phone's width too; Read now; Forget on another account asks first.
import { expect, type Page, test } from '@playwright/test';
import type { SessionSpendResponse, UsageHistoryResponse } from '../../src/shared/types.ts';
import { choosePage } from './column.ts';
import { SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';
import { changeAnswer, wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

function guard(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  return problems;
}

const wide = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('a slow cold load of /usage logs no console error', async ({ page }) => {
  const problems = guard(page);
  // As on a cold server: the board's answer, which the app's first paint waits on, comes past the
  // time the router shows a pending page, and the page's chunk comes late.
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  await page.route(
    (url) => url.pathname === '/api/sessions',
    async (route) => {
      await wait(2500);
      await route.continue();
    },
  );
  await page.route(/\/assets\/usage-route[^/]*\.js$/, async (route) => {
    await wait(1500);
    await route.continue();
  });
  await page.goto('/usage');
  await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeVisible();
  await expect(page.getByRole('navigation').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('a click on Usage while the server restarts: an error page within seconds, then the page', async ({
  page,
}) => {
  // As a restart left a page: its chunk refused at the click, and the page's own "does the server
  // answer" probe (HEAD /) refused on and on while everything else answered again. Before, the
  // page waited on that probe for up to five minutes, showing the board, no note, no way on.
  await page.goto('/everything');
  await expect(page.getByRole('heading', { level: 1, name: 'Everything' })).toBeVisible();
  let away = true;
  await page.route(/\/assets\/usage-route[^/]*\.js$/, (route) =>
    away ? route.abort('connectionrefused') : route.continue(),
  );
  await page.route(
    (url) => url.pathname === '/',
    (route) =>
      away && route.request().method() === 'HEAD'
        ? route.abort('connectionrefused')
        : route.continue(),
  );
  const clicked = Date.now();
  await choosePage(page, 'Usage');
  const failed = page.getByRole('heading', { name: 'Vitrine’s server is not answering' });
  await expect(failed).toBeVisible({ timeout: 8000 });
  expect(Date.now() - clicked).toBeLessThan(8000);
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  // The server answers again: the page comes by itself, or by Try again.
  away = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeVisible();
});

test('the Usage page: ranges, the split, the most expensive sessions and one session', async ({
  page,
}) => {
  const problems = guard(page);
  await page.goto('/usage');
  await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.getByText('Cost at list price', { exact: true })).toBeVisible();
  await expect(
    main.getByText(/^List price is what the Claude API charges per token/),
  ).toBeVisible();
  const report = main.getByRole('region', { name: /^Cost at list price per day, split by/ });
  await expect(report).toBeVisible();
  // The answer, the limits, the chart and what took most of it stand in the first screen; the cost
  // is the one large figure.
  const answer = main.locator('[data-usage-figure]');
  await expect(answer).toHaveCSS('font-size', '30px');
  await expect(answer).toHaveText(/^\$/);
  for (const of of ['tokens', 'sessions', 'work']) {
    await expect(main.locator(`[data-usage-tile="${of}"]`)).toBeVisible();
  }
  const row = report.locator('[data-usage-parts] li').first();
  await expect(row).toBeVisible();
  const height = page.viewportSize()?.height ?? 0;
  const first = await row.boundingBox();
  expect((first?.y ?? height) + (first?.height ?? 0)).toBeLessThanOrEqual(height);
  expect((await main.locator('[data-slot="chart"]').boundingBox())?.height).toBeGreaterThan(200);
  // The chart is named by its heading, not by its axis labels.
  await expect(
    main.getByRole('application', { name: /^Cost at list price per day, split by/ }),
  ).toBeVisible();
  // Its axes' words take the muted ink in dark too, not the chart library's own grey.
  await page.emulateMedia({ colorScheme: 'dark' });
  const word = main.locator('[data-slot="chart"] svg text').first();
  await expect(word).toBeVisible();
  await expect(word).toHaveCSS('fill', 'rgb(178, 178, 186)');
  await page.emulateMedia({ colorScheme: null });

  // Ranges: 30 days and today by pointer, back to 7 days by keyboard, then a custom one.
  await page.getByRole('radio', { name: '30 days' }).click();
  await expect(page).toHaveURL(/range=30d/);
  await page.getByRole('radio', { name: 'Today' }).click();
  await expect(page).toHaveURL(/range=today/);
  await page.getByRole('radio', { name: 'Today' }).focus();
  await page.keyboard.press('ArrowRight');
  // The toggle group moves the focus in a timer, which Chromium may run after the next key.
  await expect(page.getByRole('radio', { name: '7 days' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page).not.toHaveURL(/range=/);
  await page.getByRole('radio', { name: 'Custom' }).click();
  await expect(page).toHaveURL(/range=custom&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
  await expect(main.getByLabel('From')).toBeVisible();
  await page.getByRole('radio', { name: '7 days' }).click();

  // A month has a calendar, whose days lead to their own pages; a week has none.
  await expect(main.getByRole('region', { name: 'Day by day' })).toHaveCount(0);
  await page.getByRole('radio', { name: '30 days' }).click();
  const calendar = main.getByRole('region', { name: 'Day by day' });
  await expect(calendar.locator('[data-usage-day]')).toHaveCount(30);
  await expect(calendar.locator('[data-step="4"]').first()).toHaveAttribute(
    'aria-label',
    /: \$.+ sessions?$/,
  );
  await page.getByRole('radio', { name: '7 days' }).click();

  // The split by model names the models the seeded sessions used.
  await page.getByRole('radio', { name: 'Model' }).click();
  await expect(page).toHaveURL(/split=model/);
  const models = main.locator('[data-usage-parts="model"]');
  await expect(models.getByText('Sonnet 4.5', { exact: true })).toBeVisible();
  // The list is the chart's key: a press draws only that model, Show all every one again. A
  // model's colour in the list is the one it has in the first tile.
  const part = models.getByRole('button', { name: /^Sonnet 4\.5/ });
  await part.click();
  await expect(part).toHaveAttribute('aria-pressed', 'true');
  await main.getByRole('button', { name: 'Show all' }).click();
  await expect(part).toHaveAttribute('aria-pressed', 'false');
  const ink = (of: string) =>
    main
      .locator(of)
      .filter({ hasText: 'Sonnet 4.5' })
      .locator('[data-usage-key]')
      .first()
      .evaluate((key) => getComputedStyle(key).backgroundColor);
  expect(await ink('[data-usage-parts="model"] li')).toBe(await ink('[data-usage-answer] li'));

  // The most expensive sessions link to their part of the page.
  const top = main.getByRole('region', { name: 'Most expensive sessions' });
  await expect(top.getByRole('link', { name: SESSIONS.cart.name })).toBeVisible();
  await top.getByRole('link', { name: SESSIONS.cart.name }).click();
  await expect(page).toHaveURL(new RegExp(`session=${SESSIONS.cart.id}`));
  const one = main.locator(`[data-usage-session="${SESSIONS.cart.id}"]`);
  await expect(one.getByRole('link', { name: SESSIONS.cart.name })).toBeVisible();
  await expect(one.getByText('Its own conversation')).toBeVisible();
  await one.getByRole('button', { name: 'All sessions' }).click();
  await expect(page).not.toHaveURL(/session=/);

  // Working time and turns stay below, grouped by project.
  await page.getByRole('radio', { name: 'By project' }).click();
  await expect(page).toHaveURL(/by=project/);
  await expect(
    main.getByRole('region', { name: 'Working time and turns' }).getByText('shop', { exact: true }),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test('a flagged session: its mark and its notice linking to its usage, at 390 px', async ({
  page,
}) => {
  const problems = guard(page);
  const mark = 'Heavy use: 4.2x usual for your sessions';

  // Its card, in the Ended group. Searched for: a group of more than 40 cards draws only the rows
  // in view, and every session another spec left there is newer than this one.
  await page.goto(`/everything?q=${encodeURIComponent(SESSIONS.shipping.name)}`);
  const ended = page.getByRole('region', { name: /^Ended/ });
  const toggle = ended.getByRole('button', { name: /^Ended/ }).first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(ended.getByRole('img', { name: mark }).first()).toBeVisible();

  await page.goto(`/s/${SESSIONS.shipping.id}`);
  const notice = page.getByRole('region', { name: 'Heavy use' });
  await expect(notice.getByText('This session uses 4.2x usual')).toBeVisible();
  await expect(notice.getByText(/at list price so far/)).toBeVisible();
  await notice.getByRole('link', { name: 'See its usage' }).click();
  await expect(page).toHaveURL(new RegExp(`/usage\\?session=${SESSIONS.shipping.id}`));
  await expect(
    page.locator(`[data-usage-session="${SESSIONS.shipping.id}"]`).getByRole('img', { name: mark }),
  ).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/usage', `/s/${SESSIONS.shipping.id}`, '/']) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    if (path === '/usage') {
      await expect(page.getByText('Cost at list price', { exact: true })).toBeVisible();
    } else if (path !== '/') {
      await expect(page.getByRole('region', { name: 'Heavy use' })).toBeVisible();
    }
    expect(await wide(page), path).toBeLessThanOrEqual(0);
  }
  expect(problems).toEqual([]);
});

test('Forget on another account asks first: Cancel keeps its reading, Forget drops it', async ({
  page,
}) => {
  const problems = guard(page);
  const now = Date.now();
  const account = (key: string, label: string, active: boolean, pct: number) => ({
    key,
    label,
    active,
    readAt: now - 60_000,
    plan: 'max',
    source: 'sdk' as const,
    windows: [
      {
        key: 'seven_day',
        kind: 'weekly' as const,
        label: 'Weekly, all models',
        usedPercent: pct,
        resetsAt: now + 86_400_000,
      },
    ],
  });
  const active = account('ana@example.com', 'an…@example.com', true, 30);
  const other = account('ben@example.com', 'be…@example.com', false, 55);
  const answer = (accounts: (typeof active)[]) => ({
    limits: { readAt: active.readAt, plan: 'max', windows: active.windows },
    reason: null,
    checkedAt: active.readAt,
    nextReadAt: null,
    warnAt: 80,
    now,
    accounts,
  });
  let forgot: string[] = [];
  await page.route(
    (url) => url.pathname === '/api/usage/limits',
    (route) => route.fulfill({ json: answer(forgot.length ? [active] : [active, other]) }),
  );
  await page.route(
    (url) => url.pathname === '/api/usage/limits/forget',
    (route) => {
      forgot = [...forgot, JSON.parse(route.request().postData() ?? '{}').account];
      return route.fulfill({ json: answer([active]) });
    },
  );

  await page.goto('/usage/limits');
  const group = page.locator('[data-limit-account="ben@example.com"]');
  await expect(group).toBeVisible();
  const forget = group.getByRole('button', { name: 'Forget the limits of be…@example.com' });

  // Forget asks first, naming the account; Cancel keeps its reading.
  await forget.click();
  const dialog = page.getByRole('alertdialog', { name: 'Forget the limits of be…@example.com?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('the next time be…@example.com is the active account');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(group).toBeVisible();
  expect(forgot).toEqual([]);

  // Confirmed, the reading goes.
  await forget.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Forget', exact: true }).click();
  await expect(group).toBeHidden();
  expect(forgot).toEqual(['ben@example.com']);
  expect(problems).toEqual([]);
});

test('the spend comes first; the plan limits are one line under it that leads to their page', async ({
  page,
}) => {
  const problems = guard(page);
  const now = Date.now();
  const readAt = now - 2 * 86_400_000;
  const windows = [
    {
      key: 'seven_day',
      kind: 'weekly',
      label: 'Weekly, all models',
      usedPercent: 30,
      resetsAt: now + 86_400_000,
    },
  ];
  await page.route(
    (url) => url.pathname === '/api/usage/limits',
    (route) =>
      route.fulfill({
        json: {
          limits: { readAt, plan: 'max', windows },
          reason: null,
          checkedAt: readAt,
          nextReadAt: null,
          warnAt: 80,
          now,
        },
      }),
  );
  await page.goto('/usage');
  const spend = page.getByText('Cost at list price', { exact: true }).first();
  await expect(spend).toBeVisible();
  const line = page.locator('[data-limits-line="known"]');
  await expect(line).toContainText('1 subscription · not known now · week 30% · next reset');
  await expect(line).toContainText('Old reading');
  const [top, row] = [await spend.boundingBox(), await line.boundingBox()];
  expect(top?.y ?? 999).toBeLessThan(row?.y ?? 0);
  expect(top?.y ?? 999).toBeLessThan(500);
  expect(row?.height ?? 999).toBeLessThan(90);
  await line.click();
  await expect(page).toHaveURL(/\/usage\/limits$/);
  // An old reading is said to be old, never shown as now.
  const card = page.locator('[data-limit-account]');
  await expect(card).toHaveAttribute('data-state', 'old');
  await expect(card.locator('[data-limit-state]')).toHaveText('Old reading');
  await expect(card).toContainText('active when last read');
  await expect(card.locator('[data-limit-source]')).toHaveText('Read 2 d ago by Claude Code');
  await expect(card.locator('[data-limit-window="seven_day"]')).toContainText('30%');
  expect(problems).toEqual([]);
});

test('a session removed for good: its short id with no link, and its part in one plain line', async ({
  page,
}) => {
  const problems = guard(page);
  // The seeded store has none: the server's answers are taken as they come and one top session
  // is marked removed, as the server marks one (removed: true, no name left).
  const gone = 'feedface-0000-4000-8000-000000000001';
  await page.route(
    (url) => url.pathname === '/api/usage/history',
    (route) =>
      changeAnswer<UsageHistoryResponse>(route, (body) => {
        const [first, ...rest] = body.topSessions;
        if (!first) return body;
        const unnamed = { name: null, givenTitle: null, cwd: null, ticket: null };
        const removed = { ...first, ...unnamed, id: gone, removed: true };
        return { ...body, topSessions: [removed, ...rest] };
      }),
  );
  const spend = (await (
    await page.request.get(`/api/sessions/${SESSIONS.cart.id}/spend`)
  ).json()) as SessionSpendResponse;
  await page.route(
    (url) => url.pathname === `/api/sessions/${gone}/spend`,
    (route) =>
      route.fulfill({
        json: {
          ...spend,
          sessionId: gone,
          session: { name: null, cwd: null, ticket: null, project: null, startedAt: null },
          removed: true,
        } satisfies SessionSpendResponse,
      }),
  );
  await page.goto('/usage');
  const top = page.getByRole('main').getByRole('region', { name: 'Most expensive sessions' });
  await expect(top.getByText('Removed session feedface', { exact: true })).toBeVisible();
  await expect(top.getByRole('link', { name: /Removed session/ })).toHaveCount(0);

  await page.goto(`/usage?session=${gone}`);
  const part = page.locator(`[data-usage-session="${gone}"]`);
  await expect(part.getByText('Removed for good; its usage is kept in the totals.')).toBeVisible();
  await expect(part.getByRole('heading', { name: 'Removed session feedface' })).toBeVisible();
  await expect(part.getByRole('link')).toHaveCount(0);
  await expect(part.getByText(/could not be loaded/)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('nothing used yet: one line in place of the figures, then the plan limits', async ({
  page,
}) => {
  // A new install's answer: the seeded store has usage, so its figures are taken out here.
  await page.route(/\/api\/usage\/history/, async (route) => {
    const response = await wholeAnswer(route);
    const real = (await response.json()) as UsageHistoryResponse;
    const none = Object.fromEntries(
      Object.entries(real.total).map(([key, value]) => [
        key,
        typeof value === 'number' ? 0 : value,
      ]),
    ) as unknown as UsageHistoryResponse['total'];
    const unused: UsageHistoryResponse = {
      ...real,
      total: none,
      previous: { ...real.previous, total: none, sessions: 0 },
      sessions: 0,
      days: [],
      byProject: [],
      byModel: [],
      byKind: [],
      topSessions: [],
      topAgents: [],
      nothingYet: true,
    };
    await route.fulfill({ response, json: unused });
  });
  await page.route(/\/api\/usage\?/, async (route) => {
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), rows: [] } });
  });
  await page.goto('/usage');
  const main = page.getByRole('main');
  await expect(
    main.getByText('What your sessions use shows here after the first one works.', { exact: true }),
  ).toBeVisible();
  await expect(main.getByRole('link', { name: /^Plan limits/ })).toBeVisible();
  await expect(main.locator('#usage-chart')).toHaveCount(0);
  await expect(main.locator('#usage-time')).toHaveCount(0);
  await expect(main).not.toContainText('about the same');
  await expect(main).not.toContainText('Nothing used in these days.');
  await expect(main).not.toContainText('retention');
});

test('the usage cannot be loaded: said once, in words that do not contradict, with Try again', async ({
  page,
}) => {
  let away = true;
  await page.route(/\/api\/usage\/?(history|\?|$)/, (route) =>
    away ? route.abort('connectionrefused') : route.continue(),
  );
  await page.goto('/usage');
  const main = page.getByRole('main');
  const said = main.getByText('The usage could not be loaded', { exact: true });
  await expect(said).toHaveCount(1, { timeout: 30_000 });
  await expect(main).not.toContainText('The server said');
  away = false;
  await main.getByRole('button', { name: 'Try again' }).click();
  await expect(said).toHaveCount(0);
  await expect(main.locator('#usage-chart')).toBeVisible();
});

test('a limit at this rate: the mark of an even use, when it runs out, all accounts together, what waits', async ({
  page,
}) => {
  const now = Date.now();
  const resetsAt = now + 2 * 3_600_000;
  const emptyAt = now + 80 * 60_000;
  const forecast = { even: 60, ahead: 28, says: 'runs-out', emptyAt };
  const account = (key: string, label: string, active: boolean) => ({
    key,
    label,
    active,
    readAt: now,
    plan: 'max',
    source: 'sdk',
    windows: [
      { key: 'five_hour', kind: 'five-hour', label: '5-hour', usedPercent: 88, resetsAt, forecast },
    ],
  });
  const accounts = [
    account('ana@example.com', 'an…@example.com', true),
    account('ben@example.com', 'be…@example.com', false),
  ];
  await page.route(
    (url) => url.pathname === '/api/usage/limits',
    (route) =>
      route.fulfill({
        json: {
          limits: { readAt: now, plan: 'max', windows: accounts[0]?.windows },
          reason: null,
          checkedAt: now,
          nextReadAt: null,
          warnAt: 95,
          now,
          accounts,
          together: [
            {
              kind: 'five-hour',
              accounts: 2,
              used: 88,
              ahead: 28,
              says: 'runs-out',
              emptyAt,
              resetsAt,
            },
          ],
          held: { why: 'plan-share', about: 'five-hour', until: resetsAt, left: 12, ahead: null },
        },
      }),
  );
  await page.goto('/usage/limits');
  await expect(page.locator('[data-limit-account="ana@example.com"]')).toHaveAttribute(
    'data-state',
    'ahead',
  );
  const row = page.locator(
    '[data-limit-account="ana@example.com"] [data-limit-window="five_hour"]',
  );
  await expect(row.getByRole('img', { name: 'an even use would stand at 60%' })).toBeVisible();
  await expect(row).toContainText(/At this rate spent at .+, 40 min before it resets/);
  await expect(page.locator('[data-plan-limits-together]')).toContainText('Across 2 accounts');
  await expect(page.locator('[data-plan-held]')).toContainText('Routines, wake-ups and sessions');
  // The rail's mark says it before the limit is near.
  await expect(page.locator('[data-plan-limit]').first()).toHaveAccessibleName(
    /88%\. At this rate/,
  );
  await expect(page.locator('[data-plan-limit]').first()).toHaveAttribute('href', '/usage/limits');
  // Nothing is wider than a phone.
  await page.setViewportSize({ width: 393, height: 852 });
  // The page takes the phone's layout a moment after the size changes.
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(0);
});

test('every subscription on a phone: the active one first, its word and its reset in sight, Read now', async ({
  page,
}) => {
  const problems = guard(page);
  await page.setViewportSize({ width: 393, height: 852 });
  let asked = 0;
  const answer = () => {
    const now = Date.now();
    const readAt = asked ? now : now - 20 * 60_000;
    const resetsAt = now + 70 * 60_000;
    const window = (kind: 'five-hour' | 'weekly', usedPercent: number, at: number) => ({
      key: kind === 'weekly' ? 'seven_day' : 'five_hour',
      kind,
      label: kind,
      usedPercent,
      resetsAt: at,
    });
    const week = now + 3 * 86_400_000;
    const spent = [window('five-hour', 100, resetsAt), window('weekly', 60, week)];
    return {
      limits: { readAt, plan: 'max', windows: spent },
      reason: null,
      checkedAt: readAt,
      nextReadAt: readAt + 5 * 60_000,
      warnAt: 90,
      now,
      accounts: [
        {
          key: 'ana@example.com',
          label: 'an…@example.com',
          active: true,
          readAt,
          plan: 'max',
          source: 'sdk',
          windows: spent,
        },
        {
          key: 'ben@example.com',
          label: 'be…@example.com',
          active: false,
          readAt: now - 6 * 60_000,
          plan: null,
          source: 'file',
          windows: [window('five-hour', 5, resetsAt), window('weekly', 26, week)],
        },
      ],
      unread: [{ key: 'cleo@example.com', label: 'cl…@example.com' }],
      accountsFrom: { path: '~/switcher/usage.json', found: true },
      activeReadAt: readAt,
    };
  };
  await page.route(
    (url) => url.pathname === '/api/usage/limits',
    (route) => {
      if (new URL(route.request().url()).searchParams.get('refresh') === '1') asked++;
      return route.fulfill({ json: answer() });
    },
  );
  await page.goto('/usage/limits');
  await expect(page.locator('[data-limits-overview]')).toHaveText(
    /^1\snot\sknown\snow · week\s43%\stogether · next\sreset\s/,
  );
  // Which one Claude Code uses and how it stands comes first, then which one to use now and when the
  // other is back, by name.
  await expect(page.locator('[data-limits-active]')).toHaveText(
    /^Claude Code uses an…@example\.com\s*Spent until .+: 5-hour window 100%, week 60%$/,
  );
  await expect(page.locator('[data-limits-usable] p')).toHaveText([
    /^Usable now: be…\u2060@example\.com\s\(\d+%\sused\)$/,
    /^an…\u2060@example\.com again from .*\d/,
  ]);
  const cards = page.locator('[data-limit-account]');
  await expect(cards.locator('[data-limit-state]')).toHaveText([
    /^Spent until /,
    'Fine',
    'Never read',
  ]);
  await expect(cards.nth(0)).toContainText('active now');
  await expect(cards.nth(0)).toContainText(/resets in 1 h (9|10) min \(/);
  await expect(cards.nth(1)).toContainText('From the account switcher’s file, 6 min ago');
  await expect(cards.nth(2)).toContainText('No reading yet.');
  await expect(page.locator('[data-limits-from]')).toContainText('~/switcher/usage.json');

  // The first card's word and its reset stand on the first screen; the cards are one column, their
  // bars as wide as the card, and nothing scrolls sideways.
  const word = await cards.nth(0).locator('[data-limit-state]').boundingBox();
  expect((word?.y ?? 999) + (word?.height ?? 0)).toBeLessThan(700);
  const [first, second] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()];
  expect(second?.x).toBe(first?.x);
  const bar = await cards.nth(0).getByRole('progressbar').first().boundingBox();
  expect(bar?.width ?? 0).toBeGreaterThan(300);
  // Two cards with their meters fit on one screen of a phone, one above the other.
  expect((first?.height ?? 999) + (second?.height ?? 999)).toBeLessThan(600);
  // Their colours say how they stand, each beside its word.
  await expect(cards.nth(0).getByRole('progressbar').first()).toHaveAttribute(
    'data-level',
    'spent',
  );
  await expect(cards.nth(1).getByRole('progressbar').first()).toHaveAttribute('data-level', 'ok');
  expect(await wide(page)).toBeLessThanOrEqual(0);

  // Read now asks once, then waits for its five minutes, saying from when.
  const readNow = page.getByRole('button', { name: 'Read now' });
  await readNow.click();
  await expect(cards.nth(0).locator('[data-limit-source]')).toHaveText(
    'Read just now by Claude Code',
  );
  await expect(readNow).toBeDisabled();
  await expect(page.getByText(/; again from /)).toBeVisible();
  expect(asked).toBe(1);

  // Back leads to Usage.
  await page.locator('[data-bar-back]').click();
  await expect(page).toHaveURL(/\/usage$/);
  expect(problems).toEqual([]);
});

test('the palette finds the plan limits by the words people type', async ({ page }) => {
  await page.goto('/usage');
  // The page listens for the key once it is drawn.
  await expect(page.getByRole('link', { name: 'Search everything', exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog');
  await palette.getByRole('combobox').fill('subscriptions');
  await palette.getByRole('option', { name: 'Plan limits' }).click();
  await expect(page).toHaveURL(/\/usage\/limits$/);
});
