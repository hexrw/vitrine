// How sessions confirmed their work, against the seeded store (seed.ts, fixture.ts): the
// cart's Verified block, collapsed to one line and open to each check (how it was confirmed,
// its command seen running, its steps, a line for the owner that copies), what was not checked;
// the owner's "Not right" with a note; the board's check state and its "Waiting for your
// check" filter; the same group on the To do page. Runs after todo.e2e.ts (files run in name
// order) because it changes what the board shows. Then what the records say of each other: the
// check that met a criterion, a check watched failing first, findings and what was left out; and
// one shot at two widths.
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type {
  BoardResponse,
  ProjectsResponse,
  RecordKind,
  SessionResponse,
  WorkRecord,
} from '../../src/shared/types.ts';
import { CART_ITEMS, CHECKS, SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';
import { openLine } from './todo-frame.ts';

test.beforeAll(resetState);

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const having = (text: string) => new RegExp(literal(text));

/** The Verified block of the session page that is open. */
const block = (page: Page) =>
  page.getByRole('main').getByRole('region', { name: 'Verified', exact: true });

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

/** The sessions these tests record on. */
const RECORDED = [SESSIONS.cart.id, SESSIONS.invoices.id, SESSIONS.search.id];
/** A record is never deleted: the state that takes back what a test wrote. */
const TAKEN_BACK: Partial<Record<RecordKind, string>> = {
  human: 'retracted',
  verification: 'blocked',
  criterion: 'dropped',
};

async function recordsOf(page: Page, sessionId: string): Promise<WorkRecord[]> {
  const res = await page.request.get(`/api/sessions/${sessionId}`);
  return ((await res.json()) as SessionResponse).work?.records ?? [];
}

let before = new Set<string>();
test.beforeEach(async ({ page }) => {
  before = new Set();
  for (const id of RECORDED) for (const r of await recordsOf(page, id)) before.add(r.id);
});
// Passed or not, the sessions wait for the owner's check as they did: "Not right" on the cart,
// "Looks right" on the invoices and the search's checks and criteria are taken back, so the spec
// can run again on the same server.
test.afterEach(async ({ page }) => {
  for (const id of RECORDED) {
    for (const r of await recordsOf(page, id)) {
      const state = TAKEN_BACK[r.kind];
      if (before.has(r.id) || !state) continue;
      const res = await page.request.patch(`/api/records/${r.id}`, { data: { state } });
      expect(res.ok(), `taken back: ${r.kind} ${r.id}`).toBe(true);
    }
  }
});

test('verified: the block, a line to copy, Not right with a note, the board and To do', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`/s/${SESSIONS.cart.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SESSIONS.cart.name);
  await showEntry(page, 'Verified');
  const verified = block(page);
  const toggle = verified.getByRole('button', { name: /^Verified/ });
  // Chosen in the index it is open, its state in one line: the test ran (once, though run twice),
  // the browser check was seen, one thing was not checked.
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toContainText('1 ran, 1 seen · 1 not checked');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  const testCheck = verified.getByRole('listitem').filter({ hasText: CHECKS.command });
  await expect(testCheck).toHaveCount(1);
  await expect(testCheck).toContainText('Ran');
  await expect(testCheck).toContainText('Watched failing first');
  await expect(testCheck).toContainText('Seen in this session');

  const browser = verified.getByRole('listitem').filter({ hasText: CHECKS.browser });
  await expect(browser).toContainText('Seen');
  await expect(browser.getByRole('link', { name: CHECKS.at })).toHaveAttribute('href', CHECKS.at);
  const steps = browser.getByRole('list', { name: 'Steps to reproduce' }).getByRole('listitem');
  await expect(steps).toHaveText([...CHECKS.steps]);
  await expect(browser).toContainText(`Expected: ${CHECKS.expect}`);
  const yourself = browser.getByRole('figure', { name: 'Check it yourself' });
  await expect(yourself).toContainText(CHECKS.yourself);
  await yourself.getByRole('button', { name: 'Copy how to check it' }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(CHECKS.yourself);

  const notChecked = verified.getByRole('region', { name: 'Not checked' });
  await expect(notChecked).toContainText(CHECKS.notChecked);
  await expect(notChecked).toContainText(CHECKS.why);

  // The owner says it is not right, with a note: shown on the block and its line.
  await verified.getByRole('button', { name: 'Not right' }).click();
  await verified.getByLabel('What is not right (optional)').fill(CHECKS.note);
  await verified.getByRole('button', { name: 'Send' }).click();
  await expect(verified).toContainText('You said it is not right');
  await expect(verified).toContainText(CHECKS.note);
  await expect(toggle).toContainText('Not right');

  // Everything: the cart's card says so; the filter keeps the session that waits for a check.
  await page.goto('/everything');
  await expect(page.getByRole('heading', { level: 1, name: 'Everything' })).toBeVisible();
  const main = page.getByRole('main');
  const cart = main.getByRole('link', { name: having(SESSIONS.cart.name) }).first();
  await expect(cart).toContainText('Not right');
  // The mark comes before everything that may drop into the card's "+N", so it always shows.
  const mark = cart.locator('p > [data-check-state]:first-child');
  await expect(mark).toHaveText('Not right');
  await page.setViewportSize({ width: 800, height: 900 });
  await mark.scrollIntoViewIfNeeded();
  await expect(mark).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  const filter = page.getByRole('menuitemcheckbox', { name: /^Waiting for your check/ });
  await expect(filter).toContainText('1');
  await filter.click();
  await expect(page).toHaveURL(/check=true/);
  await page.keyboard.press('Escape');
  const invoices = main.getByRole('link', { name: having(SESSIONS.invoices.name) }).first();
  await expect(invoices).toContainText('Verified');
  await expect(main.getByRole('link', { name: having(SESSIONS.cart.name) })).toHaveCount(0);

  // To do: the same session, in its own group; it opens the checks, ready to answer.
  await page.goto('/todo');
  const group = page.getByRole('main').getByRole('region', { name: 'Waiting for your check' });
  await expect(group.getByRole('listitem')).toHaveCount(1);
  await expect(group).toContainText(SESSIONS.invoices.name);
  const badge = page.locator('[data-sidebar="menu-badge"]', { hasText: 'Needs you' });
  await expect(badge).toHaveText(/^Needs you: \d+$/);
  const open = Number(((await badge.textContent()) ?? '').replace(/\D/g, ''));
  const checks = await openLine(page, group.getByRole('listitem'));
  await checks.getByRole('link', { name: 'Look at the checks' }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${SESSIONS.invoices.id}#verified$`));
  const theirs = block(page);
  await expect(theirs.getByRole('button', { name: /^Verified/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(theirs).toContainText(CHECKS.invoices);
  await expect(theirs.getByRole('figure', { name: 'Check it yourself' })).toContainText(
    CHECKS.invoicesYourself,
  );
  await theirs.getByRole('button', { name: 'Looks right' }).click();
  await expect(theirs).toContainText('You checked it: looks right');
  // It no longer waits, so the sidebar's count is one lower.
  if (open > 1) await expect(badge).toHaveText(`Needs you: ${open - 1}`);
  else await expect(badge).toHaveCount(0);

  expect(errors, 'console errors').toEqual([]);
});

/** Runs the `vitrine` command as this session would, on the server's store. */
async function asSession(page: Page, sessionId: string, args: string[]) {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  return promisify(execFile)(
    join(process.cwd(), 'scripts', 'pinned-bun'),
    [join(process.cwd(), 'src', 'cli', 'main.ts'), ...args],
    {
      cwd: shop,
      env: {
        PATH: process.env.PATH ?? '',
        ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
        HOME: root,
        VITRINE_HOME: join(root, 'vitrine'),
        CLAUDE_CONFIG_DIR: join(root, 'claude'),
        CLAUDE_CODE_SESSION_ID: sessionId,
        VITRINE_PROVIDER_SYNC: 'off',
        VITRINE_CLASSIFIER_MODEL: 'off',
      },
    },
  );
}

test('a check the session says the owner did is told as its report, until the owner confirms it', async ({
  page,
}) => {
  const { id } = SESSIONS.invoices;
  await asSession(page, id, ['human', 'They counted the rows of March', '--checked', '--asked']);
  await page.goto(`/s/${id}#verified`);
  const verified = block(page);
  const word = verified.locator('[data-verdict]');
  await expect(word).toContainText('The session says you checked it: looks right');
  await expect(word).toContainText('They counted the rows of March');
  await expect(word).not.toContainText('You checked it: looks right');
  await expect(verified.getByRole('button', { name: /^Verified/ })).toContainText(
    'Reported as checked by you',
  );
  const { stdout } = await asSession(page, id, ['verified']);
  expect(stdout).toContain('Reported as checked by you, until you confirm it on the page:');
  expect(stdout).toContain('- They counted the rows of March');

  // Confirm says what Looks right would, so that one is not beside it.
  await expect(verified.getByRole('button', { name: 'Looks right' })).toHaveCount(0);
  await verified.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(word).toContainText('You checked it: looks right');
  await expect(word).toContainText('They counted the rows of March');
  await expect(word).toContainText('Reported by the session');
  await expect(verified).not.toContainText('Reported as checked by you');
  await expect(verified.getByRole('button', { name: 'Looks right' })).toBeVisible();
});

test('a report that is not what the owner said is taken back, and the session waits as before', async ({
  page,
}) => {
  const { id } = SESSIONS.invoices;
  await asSession(page, id, ['human', 'They opened every invoice', '--checked', '--asked']);
  await page.goto(`/s/${id}#verified`);
  const verified = block(page);
  await verified.getByRole('button', { name: 'That is not what I said' }).click();
  await expect(verified.locator('[data-disputed]')).toContainText('They opened every invoice');
  await expect(verified.locator('[data-verdict]')).toHaveCount(0);
  await expect(verified.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
  await expect(verified.getByRole('button', { name: 'Looks right' })).toBeVisible();
  const report = (await recordsOf(page, id)).find((r) => r.text === 'They opened every invoice');
  expect(report).toMatchObject({ state: 'retracted', ownerWord: { word: 'disputed' } });
  const res = await page.request.get('/api/sessions');
  const { sessions } = (await res.json()) as BoardResponse;
  expect(sessions.find((s) => s.id === id)?.checks).toMatchObject({ waiting: true });
});

/** Adds a record to a session, as the page's own writes do; its id. */
async function record(page: Page, sessionId: string, data: Record<string, unknown>) {
  const res = await page.request.post(`/api/sessions/${sessionId}/records`, { data });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { record: { id: string } }).record.id;
}

/** A row of the session page under an entry of its index, opened. */
async function openRow(page: Page, entry: string, name: string) {
  const row = page.getByRole('main').getByRole('region', { name, exact: true });
  await showEntry(page, entry);
  const closed = row.getByRole('button', {
    name: new RegExp(`^${literal(name)}`),
    expanded: false,
  });
  await expect(row).toBeVisible();
  if (await closed.isVisible()) await closed.click();
  return row;
}

test('criteria: each says what will show it met, and the check that did', async ({ page }) => {
  const { id } = SESSIONS.search;
  const met = await record(page, id, {
    kind: 'criterion',
    text: 'A search answers within 200 ms',
    state: 'met',
    doneWhen: 'bun run bench search passes',
  });
  const unchecked = await record(page, id, {
    kind: 'criterion',
    text: 'Typing stays smooth',
    state: 'met',
  });
  await record(page, id, {
    kind: 'verification',
    text: 'The search benchmark',
    state: 'passed',
    method: 'command',
    command: 'bun run bench search',
    meets: [met],
  });
  await page.goto(`/s/${id}`);
  const criteria = await openRow(page, 'Work', 'Goal and acceptance criteria');
  const first = criteria.locator(`[data-record="${met}"]`);
  await expect(first).toContainText('Done when: bun run bench search passes');
  await expect(first).toContainText('Met by: The search benchmark (Ran)');
  const bare = criteria.locator(`[data-record="${unchecked}"]`);
  await expect(bare).toContainText('Met, without a check');
  // Its check is one press away, in the Verified block.
  await first.getByRole('link', { name: 'The search benchmark' }).click();
  await expect(block(page)).toContainText('bun run bench search');
});

test('a check says how it was watched failing first', async ({ page }) => {
  const { id } = SESSIONS.search;
  const check = await record(page, id, {
    kind: 'verification',
    text: 'The search ranking test',
    state: 'passed',
    method: 'test',
    red: 'without the fix the exact match came third',
  });
  await page.goto(`/s/${id}#verified`);
  // By its id: an earlier run's check has the same words.
  const item = block(page).locator(`[data-record="${check}"]`);
  await expect(item).toContainText('The search ranking test');
  await expect(item).toContainText(
    'Watched failing first: without the fix the exact match came third',
  );
});

test('the session decisions: what it checked, what it chose, what it left out', async ({
  page,
}) => {
  const { id } = SESSIONS.search;
  await record(page, id, { kind: 'decision', text: 'Index the names only' });
  await record(page, id, {
    kind: 'decision',
    text: 'The ticket says the database is slow; the log shows the network is',
    finding: true,
  });
  await record(page, id, {
    kind: 'decision',
    text: 'Suppliers are searched the old way',
    why: 'Another ticket covers them',
    outOfScope: true,
  });
  await page.goto(`/s/${id}`);
  const decisions = await openRow(page, 'Work', 'Session decisions');
  await expect(decisions.getByRole('heading', { level: 4 })).toHaveText([
    'Findings',
    'Decisions',
    'Left out',
  ]);
  await expect(decisions.getByRole('region', { name: 'Left out' })).toContainText(
    'Suppliers are searched the old way',
  );
  await expect(decisions.getByRole('region', { name: 'Findings' })).toContainText(
    'the log shows the network is',
  );
  await expect(decisions.getByRole('region', { name: 'Decisions', exact: true })).toContainText(
    'Index the names only',
  );
});

test('one shot at two widths: one titled row, the widths side by side', async ({ page }) => {
  // The cart's two screenshots, as `vitrine shot --widths 1440,400` would have published them.
  const { id } = SESSIONS.cart;
  await page.route(`**/api/sessions/${id}`, async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as SessionResponse;
    const widths = [1440, 400];
    const shots: string[] = [CART_ITEMS.before, CART_ITEMS.after];
    for (const item of json.items) {
      const width = widths[shots.indexOf(item.title ?? '')];
      if (!width) continue;
      item.title = `Cart overview (${width} px)`;
      item.section = 'Cart overview';
      item.meta = { viewport: { width, height: 800 }, widths };
    }
    await route.fulfill({ response, json });
  });
  await page.goto(`/s/${id}`);
  const pair = await openRow(page, 'Evidence', 'Cart overview');
  await expect(pair.getByRole('heading', { level: 4 })).toHaveText(['1440 px wide', '400 px wide']);
  await expect(pair.getByRole('button', { name: 'Enlarge: Cart overview (400 px)' })).toBeVisible();
});
