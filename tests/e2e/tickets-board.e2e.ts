// A project's tickets by status (docs/tickets-board.md) against the e2e server, with the fake GitHub
// and the fake Jira: the columns of both, those that are over folded; a source that fails says why
// over its last tickets; Start opens New session filled in and starts nothing; the keys; the list on
// a phone, where nothing scrolls sideways and a finger has 44 px; the line on the project's page, the
// palette's entry, the project's heading in the Sessions list, and a project none of whose trackers is read.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  ProjectsResponse,
  TicketBoardResponse,
  TicketSourceSettings,
} from '../../src/shared/types.ts';
import { undoneAfterEachTest } from './after-test.ts';
import { asDevice, DEVICE_ORIGIN } from './device.ts';
import { PULL_REQUESTS, SESSIONS, TICKET_BOARD_SEED, WORK_ITEMS } from './fixture.ts';
import { hostedHeaders } from './hosted.ts';
import { setJira } from './jira.ts';
import { keysReady } from './keys.ts';
import { resetState } from './reset.ts';
import { changeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);
const afterTest = undoneAfterEachTest();

const MORE_ISSUES = TICKET_BOARD_SEED.jira.map((issue) => ({ ...issue }));
test.beforeAll(() => setJira({ issues: MORE_ISSUES }));

const RECEIPTS = 'github.com/example/shop#31';
const INVOICES = 'github.com/example/shop#12';
const CLOSED = 'github.com/example/shop#24';
const GONE = `github.com/example/shop#${TICKET_BOARD_SEED.gone.number}`;
const TRACKER = 'https://github.com/example/shop/issues/31';
/** The page's one sentence where the board does not open; the word for this computer differs by build. */
const ONLY_THERE = /^A project’s tickets open only on the (Mac|computer) that runs Vitrine\.$/;

async function shop(page: Page): Promise<string> {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const found = projects.find((p) => p.name === 'shop');
  if (!found) throw new Error('no project shop');
  return found.id;
}

const board = (page: Page) => page.locator('[data-ticket-view]');
const column = (page: Page, id: string) => page.locator(`[data-column="${id}"]`);
const ticket = (page: Page, ref: string) => page.locator(`[data-ticket="${ref}"]`);
/** A ticket's own link: what the arrows move between. */
const title = (page: Page, ref: string) => ticket(page, ref).locator('[data-row-focus]');
const newSession = (page: Page) => page.getByRole('dialog', { name: 'New session' });

async function openBoard(page: Page, search = ''): Promise<string> {
  const id = await shop(page);
  await page.goto(`/p/${id}/tickets${search}`);
  await expect(page.getByRole('heading', { name: 'Tickets', level: 1 })).toBeVisible();
  await expect(page.getByText('Read just now')).toBeVisible();
  return id;
}

const hostedCount = async (page: Page): Promise<number> => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const res = await page.request.get('/api/hosted-sessions', {
    headers: { 'X-Vitrine-Token': token },
  });
  return ((await res.json()) as { sessions: unknown[] }).sessions.length;
};

/** How far the page reaches past the window's width, its scrolling region on a phone included. */
const sideways = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      document.documentElement.scrollWidth - window.innerWidth,
      ...Array.from(
        document.querySelectorAll('[data-page-scroll]'),
        (el) => el.scrollWidth - el.clientWidth,
      ),
    ),
  );

test('GitHub’s issues stand in the columns worked out, Jira’s in its own', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openBoard(page);
  await expect(board(page)).toHaveAttribute('data-ticket-view', 'columns');
  await expect(page.getByText('Columns worked out from sessions and pull requests')).toBeVisible();

  // No session had it: to do, and its title leads to GitHub.
  const todo = column(page, 'worked:todo');
  await expect(todo.getByRole('heading')).toHaveText(/^To do\s*1$/);
  const receipts = todo.locator(`[data-ticket="${RECEIPTS}"]`);
  await expect(receipts).toContainText('Receipts as PDF');
  await expect(receipts).toContainText('receipts');
  const out = title(page, RECEIPTS);
  await expect(out).toHaveAttribute('href', TRACKER);
  await expect(out).toHaveAttribute('target', '_blank');
  await expect(out).toHaveAccessibleName(/opens GitHub in a new tab/);

  // The invoices session had it: in work, with its session, its pull request and what does not fit.
  const invoices = column(page, 'worked:work').locator(`[data-ticket="${INVOICES}"]`);
  await expect(invoices).toContainText(WORK_ITEMS.invoices.title);
  await expect(invoices).toContainText(SESSIONS.invoices.name);
  await expect(invoices).toContainText(`#${PULL_REQUESTS.invoices.number}`);
  await expect(invoices).toContainText('Merged, ticket open');
  await expect(title(page, INVOICES)).toHaveAttribute('href', /^\/w\//);

  // Nothing in review: its name and no button. What is over, or not there any more, is folded.
  const review = page.locator('[data-rail="worked:review"]');
  await expect(review).toContainText('In review');
  await expect(review.getByRole('button')).toHaveCount(0);
  await expect(ticket(page, CLOSED)).toHaveCount(0);
  await page.getByRole('button', { name: 'Show Done, 1' }).click();
  await expect(ticket(page, CLOSED)).toBeVisible();
  const fold = page.getByRole('button', { name: 'Fold Done' });
  await expect(fold).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ticket(page, CLOSED)).toHaveCount(0);
  await page.getByRole('button', { name: 'Show Not on the board any more, 1' }).click();
  await expect(ticket(page, GONE)).toContainText(TICKET_BOARD_SEED.gone.title);

  // Jira's own statuses, and what waits for the owner.
  await page.getByRole('radio', { name: 'Jira' }).click();
  await expect(page).toHaveURL(/[?&]source=jira\b/);
  await expect(page.getByText('Columns worked out from sessions and pull requests')).toHaveCount(0);
  const waiting = column(page, 'own:To Do').locator(`[data-ticket="${WORK_ITEMS.checkout.key}"]`);
  await expect(waiting).toContainText(WORK_ITEMS.checkout.title);
  await expect(waiting).toContainText('Waits for you');
  await expect(column(page, 'own:To Do').locator('[data-ticket]')).toHaveCount(2);
  const progress = column(page, 'own:In Progress');
  // One of its two waits, and the heading says so: it may be far down a long column.
  await expect(progress.getByRole('heading')).toHaveAccessibleName(
    /^In Progress 2\b.*1 waits for you$/,
  );
  await expect(ticket(page, WORK_ITEMS.cart.key)).toContainText(`#${PULL_REQUESTS.cart.number}`);
  await expect(page.getByRole('button', { name: 'Show Done, 1' })).toBeVisible();

  // The choice is in the address: it is there again after a reload, as a list when that is chosen.
  await page.getByRole('radio', { name: 'List' }).click();
  await expect(board(page)).toHaveAttribute('data-ticket-view', 'list');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Jira' })).toBeChecked();
  await expect(board(page)).toHaveAttribute('data-ticket-view', 'list');
  await expect(ticket(page, WORK_ITEMS.cart.key)).toBeVisible();
});

test('the tickets kept show while the trackers are asked, with nothing over them', async ({
  page,
}) => {
  await openBoard(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/tickets/read', async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  const refresh = page.getByRole('button', { name: 'Refresh' });
  await expect(ticket(page, RECEIPTS)).toBeVisible();
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByRole('status', { name: 'Loading the tickets' })).toHaveCount(0);
  release();
  await expect(refresh).toHaveAttribute('aria-busy', 'false');
});

test('a source that fails says why over its last tickets, and no more once it answers', async ({
  page,
}) => {
  await openBoard(page, '?source=jira');
  await expect(ticket(page, 'SHOP-77')).toBeVisible();
  const problem = page.getByText(
    /^The last reading failed: Jira at 127\.0\.0\.1:\d+ had a problem \(HTTP 500\)\. These tickets are from /,
  );
  const refresh = page.getByRole('button', { name: 'Refresh' });
  await setJira({ issues: MORE_ISSUES, fail: '500' });
  // What was asked a moment ago is not asked again: pressed until it is.
  await expect(async () => {
    await refresh.click();
    await expect(problem).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(ticket(page, 'SHOP-77')).toBeVisible();
  await expect(page.getByText('Read just now')).toHaveCount(0);
  // The other source is as it was.
  await page.getByRole('radio', { name: 'GitHub' }).click();
  await expect(ticket(page, RECEIPTS)).toBeVisible();
  await expect(problem).toHaveCount(0);
  await page.getByRole('radio', { name: 'Jira' }).click();
  await expect(problem).toBeVisible();
  await setJira({ issues: MORE_ISSUES });
  await expect(async () => {
    await refresh.click();
    await expect(problem).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  await expect(ticket(page, 'SHOP-77')).toBeVisible();
});

test('Start opens New session filled in and starts nothing; a ticket with a session opens it', async ({
  page,
}) => {
  await openBoard(page);
  const before = await hostedCount(page);
  await ticket(page, RECEIPTS).hover();
  const start = ticket(page, RECEIPTS).getByRole('button', { name: 'Start: #31' });
  await start.click();
  const dialog = newSession(page);
  await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('shop');
  await expect(dialog.getByRole('combobox', { name: 'Ticket' })).toContainText('#31');
  await expect(dialog.getByRole('combobox', { name: 'Ticket' })).toContainText('Receipts as PDF');
  await expect(dialog.getByRole('textbox', { name: 'First prompt' })).toHaveValue(
    /#31[\s\S]*Receipts as PDF/,
  );
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(start).toBeFocused();
  expect(await hostedCount(page)).toBe(before);

  // The same and the rest in the row's menu, by what the ticket has.
  await ticket(page, RECEIPTS).click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveText([
    /^Open in GitHub/,
    /^Start/,
    /^Copy the ticket key/,
  ]);
  await page.keyboard.press('Escape');
  await ticket(page, INVOICES).hover();
  await expect(
    ticket(page, INVOICES).getByRole('link', { name: 'Open session: #12' }),
  ).toHaveAttribute('href', `/s/${SESSIONS.invoices.id}`);
  await ticket(page, INVOICES).getByRole('button', { name: '#12: more' }).click();
  await expect(page.getByRole('menuitem')).toHaveText([
    /^Open the ticket/,
    /^Open session/,
    /^Open in GitHub/,
    /^Start/,
    /^Copy the ticket key/,
  ]);
  await page.getByRole('menuitem', { name: 'Start' }).click();
  await expect(dialog.getByRole('combobox', { name: 'Ticket' })).toContainText('#12');
});

test('by keys: the arrows between tickets, s, the filter, Enter', async ({ page }) => {
  await openBoard(page);
  await expect(ticket(page, INVOICES)).toBeVisible();
  await keysReady(page);
  await page.keyboard.press('ArrowDown');
  await expect(title(page, RECEIPTS)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(title(page, INVOICES)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(title(page, RECEIPTS)).toBeFocused();

  // s starts the ticket in focus; the board's keys rest while the dialog is open.
  await page.keyboard.press('s');
  await expect(newSession(page).getByRole('combobox', { name: 'Ticket' })).toContainText('#31');
  await page.keyboard.press('Escape');
  await expect(newSession(page)).toBeHidden();
  await expect(title(page, RECEIPTS)).toBeFocused();

  // / filters, the words in the address; Escape clears them; Down goes on into the tickets.
  await page.keyboard.press('/');
  const filter = page.getByRole('searchbox', { name: 'Filter the tickets' });
  await expect(filter).toBeFocused();
  await page.keyboard.type('no such ticket');
  await expect(page.getByText('No ticket has “no such ticket”.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(filter).toHaveValue('');
  await expect(ticket(page, RECEIPTS)).toBeVisible();
  await page.keyboard.type('csv');
  await expect(ticket(page, RECEIPTS)).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]q=csv\b/);
  await page.keyboard.press('ArrowDown');
  await expect(title(page, INVOICES)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/w\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(WORK_ITEMS.invoices.title);
});

test('the project’s page says how its tickets stand and leads to the board, as the palette does', async ({
  page,
}) => {
  const id = await openBoard(page);
  await page.goto(`/p/${id}`);
  const line = page.getByRole('link', { name: /^Tickets/ });
  // GitHub's #31 and two of Jira's; #12 and two of Jira's; the cart's and the checkout's session.
  await expect(line).toContainText('3 to do, 3 in work');
  await expect(line).toContainText('2 wait for you');
  await line.click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}/tickets$`));

  await page.goto('/todo');
  await expect(page.getByRole('heading', { name: 'To do', level: 1 })).toBeVisible();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await expect(page.getByRole('dialog').getByRole('combobox')).toBeFocused();
  await page.keyboard.type('Tickets of shop');
  await page.getByRole('option', { name: 'Tickets of shop' }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}/tickets$`));
});

test('the project’s heading in the Sessions list leads to the board', async ({ page }) => {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const project = projects.find((p) => p.name === 'shop');
  const headers = await hostedHeaders(page);
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: project?.roots[0]?.path, title: 'Receipts', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  afterTest(() => page.request.delete(`/api/hosted-sessions/${session.id}`, { headers }));
  await page.goto('/sessions');
  await page.locator(`[data-group-heading="p:${project?.id}"]`).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open its tickets' }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${project?.id}/tickets$`));
  await expect(ticket(page, RECEIPTS)).toBeVisible();
});

test('six statuses are a board from 1280 px on: it scrolls in itself, the page never does', async ({
  page,
}) => {
  const names = ['To Do', 'Ready', 'In Progress', 'In Review', 'In Test', 'Blocked'];
  await page.route(/\/api\/projects\/[^/]+\/tickets(\/read)?$/, (route) =>
    changeAnswer<TicketBoardResponse>(route, (body) => {
      const one = body.tickets.find((t) => t.ref === WORK_ITEMS.checkout.key);
      if (!one) return body;
      return {
        ...body,
        sources: body.sources.map((source) =>
          source.source === 'jira'
            ? {
                ...source,
                columns: names.map((name) => ({ id: `own:${name}`, name, stage: 'work' })),
              }
            : source,
        ),
        tickets: names.map((name, i) => ({
          ...one,
          ref: `SHOP-${900 + i}`,
          key: `SHOP-${900 + i}`,
          title: `${name}: the totals are rounded once per region and not once per line`,
          column: `own:${name}`,
        })),
      };
    }),
  );
  const first = column(page, 'own:To Do');
  const last = column(page, 'own:Blocked');
  const scroller = page.locator('[data-board-scroll]');
  const left = async (at: Locator) => Math.round((await at.boundingBox())?.x ?? -1);

  await page.setViewportSize({ width: 1280, height: 860 });
  await openBoard(page, '?source=jira');
  await expect(board(page)).toHaveAttribute('data-ticket-view', 'columns');
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  // None is narrower than its least width, and a title has its two lines there.
  expect((await last.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(176);
  expect((await title(page, 'SHOP-905').boundingBox())?.height ?? 0).toBeGreaterThan(30);

  // At the far end the first column still stands at the left edge, and the last one is whole.
  const before = await left(first);
  await scroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(last.getByRole('heading')).toBeInViewport({ ratio: 1 });
  await expect(first.getByRole('heading')).toBeInViewport({ ratio: 1 });
  expect(Math.abs((await left(first)) - before)).toBeLessThanOrEqual(1);
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  // An arrow leads to a card the first column hid: it comes out from under it.
  await title(page, 'SHOP-900').focus();
  await page.keyboard.press('ArrowRight');
  await expect(title(page, 'SHOP-901')).toBeFocused();
  const edge = await first.evaluate((el) => el.getBoundingClientRect().right);
  await expect.poll(() => left(ticket(page, 'SHOP-901'))).toBeGreaterThanOrEqual(Math.floor(edge));

  // Narrower than that they are the list, as before; wide enough, all stand whole.
  await page.setViewportSize({ width: 1180, height: 860 });
  await expect(board(page)).toHaveAttribute('data-ticket-view', 'list');
  await page.setViewportSize({ width: 1920, height: 1000 });
  await expect(board(page)).toHaveAttribute('data-ticket-view', 'columns');
  await expect(scroller).toHaveCount(0);
});

test('a paired device keeps the heading without a link, and the board says where it opens', async ({
  page,
  baseURL,
}) => {
  const id = await shop(page);
  await asDevice(page, baseURL);
  const asked: string[] = [];
  page.on('request', (request) => {
    if (/\/api\/projects\/[^/]+\/tickets/.test(request.url())) asked.push(request.url());
  });
  await page.goto(`${DEVICE_ORIGIN}/p/${id}`);
  await expect(page.getByRole('heading', { name: /^Tickets\s*\d+$/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Tickets/ })).toHaveCount(0);

  await page.goto(`${DEVICE_ORIGIN}/p/${id}/tickets`);
  await expect(page.getByText(ONLY_THERE)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
  expect(asked).toEqual([]);
});

test('a board the server refuses says where it opens, and is not asked for again', async ({
  page,
}) => {
  const id = await shop(page);
  let readings = 0;
  await page.route(/\/api\/projects\/[^/]+\/tickets(\/read)?$/, (route) => {
    if (route.request().method() === 'POST') readings += 1;
    return route.fulfill({ status: 403, json: { error: 'Only on the Mac.' } });
  });
  await page.clock.install();
  await page.goto(`/p/${id}/tickets`);
  await expect(page.getByText(ONLY_THERE)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await page.clock.fastForward('10:00');
  await expect(page.getByText(ONLY_THERE)).toBeVisible();
  expect(readings).toBeLessThanOrEqual(1);

  await page.goto(`/p/${id}`);
  await expect(page.getByRole('heading', { name: /^Tickets\s*\d+$/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Tickets/ })).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  /** Whether a finger 21 px over and under the middle still meets it. */
  const reaches = (target: Locator) =>
    target.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const middle = box.top + box.height / 2;
      return [middle - 21, middle + 21].every((y) => {
        const at = document.elementFromPoint(x, y);
        return at !== null && (at === el || el.contains(at));
      });
    });

  test('the list, with nothing sideways, 44 px for a finger and Start in a ticket’s sheet', async ({
    page,
  }) => {
    await openBoard(page);
    await expect(board(page)).toHaveAttribute('data-ticket-view', 'list');
    await expect(ticket(page, RECEIPTS)).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    const filter = page.getByRole('searchbox', { name: 'Filter the tickets' });
    expect((await filter.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect((await title(page, RECEIPTS).boundingBox())?.height).toBeGreaterThanOrEqual(44);
    const more = ticket(page, RECEIPTS).getByRole('button', { name: '#31: more' });
    const box = await more.boundingBox();
    expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(44);
    expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    for (const name of ['GitHub', 'Jira', 'Board', 'List']) {
      await expect.poll(() => reaches(page.getByRole('radio', { name })), name).toBe(true);
    }

    await more.tap();
    const sheet = page.locator('[data-sheet-menu]');
    const start = sheet.getByRole('button', { name: 'Start', exact: true });
    await expect(start).toBeVisible();
    expect((await start.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await start.tap();
    await expect(newSession(page).getByRole('combobox', { name: 'Ticket' })).toContainText('#31');
    // The ticket's address is one long word: the prompt's box stays in the dialog all the same.
    const prompt = await newSession(page)
      .getByRole('textbox', { name: 'First prompt' })
      .boundingBox();
    expect((prompt?.x ?? 0) + (prompt?.width ?? 999)).toBeLessThanOrEqual(393);
    await page.keyboard.press('Escape');
    await expect(newSession(page)).toBeHidden();

    // Chosen, the columns stand one under another.
    await page.getByRole('radio', { name: 'Board' }).tap();
    await expect(board(page)).toHaveAttribute('data-ticket-view', 'stacked');
    await expect(ticket(page, INVOICES)).toContainText('Merged, ticket open');
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});

test('with no tracker read, the page says why and leads to Ticket sources', async ({ page }) => {
  const id = await shop(page);
  const off: TicketSourceSettings = {
    github: false,
    jira: false,
    jiraSite: null,
    jiraProject: null,
    jiraJql: null,
  };
  expect((await page.request.put(`/api/projects/${id}/ticket-sources`, { data: off })).ok()).toBe(
    true,
  );
  await page.goto(`/p/${id}/tickets`);
  await expect(page.getByText('No tickets are read for this project')).toBeVisible();
  await expect(
    page.getByText('GitHub is turned off in the project’s Ticket sources.'),
  ).toBeVisible();
  await expect(page.getByText('Jira is turned off in the project’s Ticket sources.')).toBeVisible();
  await page.getByRole('link', { name: 'Ticket sources' }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}#ticket-sources$`));
  await expect(page.getByRole('heading', { name: 'Ticket sources' })).toBeFocused();
  // The list of the project's page keeps the heading it had, with the way to them beside it.
  await expect(page.getByRole('heading', { name: /^Tickets\s*\d+$/ })).toBeVisible();
});
