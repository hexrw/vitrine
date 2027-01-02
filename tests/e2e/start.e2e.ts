// Where the app opens, against the seeded store: `/` is the Sessions page's home pane (never the
// last session open), its link leads to Everything (the board's page now), an old board link keeps
// its filters under /everything, and the list grouped by Ticket puts two sessions of one key under
// one heading.
import { expect, type Page, test } from '@playwright/test';
import type { HostedSessionResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { undoneAfterEachTest } from './after-test.ts';
import { openListView } from './column.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);
const afterTest = undoneAfterEachTest();

const TICKET = 'PRJ-4242';
// A row shows the key in its own span, then a space, then the rest of the title (session-list.tsx).
const titled = (rest: string) => `${TICKET} ${rest}`;

/** Starts a session Vitrine runs in the shop project; its id. */
async function start(page: Page, headers: Record<string, string>, title: string) {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  const started = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title, cols: 100, rows: 30 },
  });
  expect(started.status()).toBe(201);
  return ((await started.json()) as HostedSessionResponse).session.id;
}

test('the app opens on Sessions; Everything holds the board, old links keep their view; Ticket groups', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  // Both titled with one key: the list reads the ticket from the title (src/core/derive.ts).
  const ids = [
    await start(page, headers, `${TICKET} start one`),
    await start(page, headers, `${TICKET} start two`),
  ];

  afterTest(async () => {
    for (const id of ids) await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
  });
  await page.setViewportSize({ width: 1440, height: 900 });

  // `/` is the Sessions page with nothing open: the home pane.
  await page.goto('/');
  await expect(page).toHaveURL(/\/sessions$/);
  const home = page.locator('[data-home]');
  await expect(home).toBeVisible();

  // A session open, then `/` again: the home pane first, the session not restored.
  await page
    .locator('[data-session-link]', { hasText: titled('start one') })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/sessions/${ids[0]}$`));
  await page.goto('/');
  await expect(page).toHaveURL(/\/sessions$/);
  await expect(home).toBeVisible();

  // The pane's link leads to Everything, which the column marks as the page (its icon, or More
  // when that holds it).
  await home.getByRole('link', { name: 'Everything they produced' }).click();
  await expect(page).toHaveURL(/\/everything$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Everything' })).toBeVisible();
  await expect(
    page.locator(
      '[data-slot="sidebar-header"] :is([data-column-icon="board"], button[aria-label="More pages"])[data-active="true"]',
    ),
  ).toBeVisible();

  // An old link to the board, with a project and a grouping: the same view under /everything.
  await page.goto('/?project=shop&group=sessions');
  await expect(page).toHaveURL(/\/everything\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get('project')).toBe('shop');
  expect(url.searchParams.get('group')).toBe('sessions');
  await expect(page.getByRole('heading', { level: 1, name: 'Everything' })).toBeVisible();
  await expect(page).toHaveTitle(/shop/);

  // Grouped by Ticket, the two sessions come under one heading named by the key.
  await page.goto('/sessions');
  await openListView(page);
  await page.getByRole('menuitemradio', { name: 'Ticket', exact: true }).click();
  await page.keyboard.press('Escape');
  const group = page.locator(`section[data-group="t:${TICKET}"]`);
  await expect(group).toHaveAttribute('aria-label', TICKET);
  await expect(group.locator('[data-session-link]')).toHaveCount(2);
  await expect(group).toContainText(titled('start one'));
  await expect(group).toContainText(titled('start two'));
  // The seeded sessions without a ticket come last, under No ticket.
  const keys = await page
    .locator('section[data-group^="t:"]')
    .evaluateAll((all) => all.map((s) => s.getAttribute('data-group')));
  expect(keys.indexOf(`t:${TICKET}`)).toBeGreaterThanOrEqual(0);
  if (keys.includes('t:')) expect(keys.at(-1)).toBe('t:');
  expect(errors).toEqual([]);
});
