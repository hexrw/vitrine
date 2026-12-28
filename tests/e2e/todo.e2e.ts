// The To do page against the seeded store (seed.ts, fixture.ts): action items from two
// sessions, a draft copied exactly as written, an item's history, marking one done (the
// sidebar's count and the session follow), and the closed view with an expired item. It runs
// after app.e2e.ts (files run in name order) because it changes what the board shows.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import type { HostedSessionResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { ACTIONS, OPEN_QUESTION, SESSIONS } from './fixture.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The count beside To do in the sidebar. */
const badge = (page: Page) => page.locator('[data-sidebar="menu-badge"]', { hasText: 'Needs you' });

/** An item of the list, by its title (not a dialog of Claude Code's that asks the same). */
const item = (page: Page, title: string): Locator =>
  page.getByRole('main').locator('li[data-todo]').filter({ hasText: title });

test('the first item stands in the first screen, the filters in one row with a count of those on', async ({
  page,
}) => {
  const first = page.getByRole('main').locator('li[data-todo]').first();
  for (const size of [
    { width: 1440, height: 900 },
    { width: 393, height: 852 },
  ]) {
    await page.setViewportSize(size);
    await page.goto('/todo');
    await expect(first).toBeVisible();
    expect((await first.boundingBox())?.y ?? size.height).toBeLessThan(size.height - 100);
    const view = await page.getByRole('radiogroup', { name: 'Open or closed' }).boundingBox();
    const more = await page.getByRole('button', { name: /^Filters/ }).boundingBox();
    expect(Math.abs((view?.y ?? 0) - (more?.y ?? 99))).toBeLessThan(6);
  }

  // The kind and the grouping are behind Filters, which counts them.
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByRole('menuitemradio', { name: /^Questions/ }).click();
  await expect(page).toHaveURL(/kind=question/);
  await expect(page.getByRole('menuitemradio', { name: 'By session' })).toBeChecked();
  await page.getByRole('menuitemradio', { name: 'By project' }).click();
  await expect(page).toHaveURL(/group=project/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Filters, 2 on' })).toBeVisible();
});

test('several answers waiting for the next prompt fold into one line, one stays a row', async ({
  page,
}) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const asked: string[] = [];
  /** A question on a session nobody runs, answered for its next prompt. */
  const answer = async (text: string) => {
    const res = await page.request.post(`/api/sessions/${SESSIONS.checkout.id}/records`, {
      data: { kind: 'question', text },
    });
    expect(res.status()).toBe(201);
    const id = ((await res.json()) as { record: { id: string } }).record.id;
    asked.push(id);
    const kept = await page.request.post('/api/hosted-sessions/answers', {
      headers,
      data: { question: id, text: 'Yes', via: 'next' },
    });
    expect(kept.ok()).toBe(true);
  };
  const main = page.getByRole('main');
  const rows = main.locator('[data-waiting-answer]');
  const line = main.getByRole('button', { name: '3 answers wait to go with the next prompt' });
  try {
    await answer('Keep the cart for a week?');
    await page.goto('/todo');
    await expect(rows).toHaveCount(1);
    await expect(main.locator('[data-answers-fold]')).toHaveCount(0);

    await answer('Show the total twice?');
    await answer('Send the receipt at once?');
    for (const size of [
      { width: 1440, height: 900 },
      { width: 393, height: 852 },
    ]) {
      await page.setViewportSize(size);
      await page.goto('/todo');
      await expect(line).toBeVisible();
      await expect(rows).toHaveCount(0);
      // One line high, so the items still begin on the first screen under all that stands above.
      const fold = await main.locator('[data-answers-fold]').boundingBox();
      expect(fold?.height ?? size.height).toBeLessThan(60);
      const first = await main.locator('li[data-todo]').first().boundingBox();
      expect(first?.y ?? size.height).toBeLessThan(size.height);
    }

    // It opens to the rows, each with its own way back.
    await line.click();
    await expect(rows).toHaveCount(3);
    await expect(rows.getByRole('button', { name: 'Withdraw' })).toHaveCount(3);
  } finally {
    for (const id of asked)
      await page.request.delete(`/api/hosted-sessions/answers/${id}`, { headers });
    if (asked.length > 0) {
      await page.request.post('/api/todo/close', { data: { ids: asked, state: 'dropped' } });
    }
  }
});

test('what Claude Code asks comes first, in the first screen', async ({ page }) => {
  const main = page.getByRole('main');
  const asks = main.getByRole('region', { name: 'Claude Code asks', exact: true });
  for (const size of [
    { width: 1440, height: 900 },
    { width: 393, height: 852 },
  ]) {
    await page.setViewportSize(size);
    await page.goto('/todo');
    await expect(asks).toBeVisible();
    await expect(main.getByRole('region').first()).toHaveAccessibleName('Claude Code asks');
    const dialog = await asks.locator('li[data-native-dialog]').first().boundingBox();
    expect(dialog?.y ?? size.height).toBeLessThan(size.height * 0.6);
    // The folded checks stand under it, not over it.
    const checks = await main.getByRole('region', { name: 'Waiting for your check' }).boundingBox();
    expect(checks?.y ?? 0).toBeGreaterThan(dialog?.y ?? size.height);
  }
});

test('before a first item the page says how it fills, and offers nothing to answer', async ({
  page,
}) => {
  const none = { items: [], dialogs: [], waiting: [], waitingGone: [] };
  const empty = { ...none, reminders: [], improvements: [] };
  await page.route(/\/api\/todo\?/, async (route) => {
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), ...empty } });
  });
  await page.route('**/api/sessions', async (route) => {
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), sessions: [] } });
  });
  await page.goto('/todo');
  const main = page.getByRole('main');
  await expect(main.getByText('Nothing waits on you yet.')).toBeVisible();
  await expect(main.getByText('expires.')).toHaveCount(0);
  const oneByOne = main.getByRole('link', { name: 'Answer one by one' });
  await expect(oneByOne).toHaveAttribute('aria-disabled', 'true');
  await oneByOne.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/todo$/);
});

/** While a session waits in a folder Claude Code has not been told to trust. */
async function whileAskingTrust(page: Page, look: (id: string) => Promise<void>) {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const folder = join(dirname(shop), 'labels');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, '.untrusted'), '');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: folder, title: 'Print the labels', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  try {
    await look(session.id);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
    rmSync(folder, { recursive: true, force: true });
  }
}

test('a session that asks to trust its folder: counted and listed, with Open to where it is answered', async ({
  page,
}) => {
  await page.goto('/todo');
  const main = page.getByRole('main');
  const asks = main.getByRole('region', { name: 'Claude Code asks', exact: true });
  await expect(asks).toBeVisible();
  await whileAskingTrust(page, async (id) => {
    const row = asks.locator(`li[data-screen-ask="${id}"]`);
    await expect(row).toContainText('Asks to trust this folder', { timeout: 15_000 });
    await expect(row).toContainText('Print the labels');
    await row.getByRole('link', { name: 'Open: Print the labels' }).click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${id}$`));
  });
});

test('the needs-you panel has it too, with Open and no answer', async ({ page }) => {
  await page.goto('/panel');
  const panel = page.locator('[data-panel]');
  await whileAskingTrust(page, async (id) => {
    const labels = panel.locator('[data-panel-session]').filter({ hasText: 'Print the labels' });
    // Those the panel answers itself come first.
    await expect(async () => {
      if (!(await labels.isVisible())) await page.keyboard.press('s');
      await expect(labels).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    const card = panel.locator('[data-panel-card]');
    await expect(card).toContainText('Asks to trust this folder');
    await expect(card.getByRole('button')).toHaveCount(0);
    await expect(panel.getByRole('link', { name: 'Open', exact: true })).toHaveAttribute(
      'href',
      `/sessions/${id}`,
    );
  });
});

test('to do: items from two sessions, a draft copied, its history, done, and the closed view', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/todo');
  await expect(page.getByRole('heading', { level: 1, name: 'To do' })).toBeVisible();
  // Two open action items, the open question, the dialog checkout waits on and the invoices waiting
  // for a check: five.
  await expect(badge(page)).toHaveText('Needs you: 5');
  // The check is one folded line above the items.
  await expect(page.locator('[data-check-session]')).toHaveCount(0);
  await page.getByRole('button', { name: /^Waiting for your check/ }).click();
  await expect(page.locator('[data-check-session]')).toHaveCount(1);
  const reply = item(page, ACTIONS.cart.title);
  const message = item(page, ACTIONS.checkout.title);
  // Each item stands under its session's title, said once and a link to its page.
  const under = (name: string) =>
    page.getByRole('main').getByRole('region', { name: new RegExp(literal(name)) });
  for (const [name, one] of [
    [SESSIONS.cart.name, ACTIONS.cart.title],
    [SESSIONS.checkout.name, ACTIONS.checkout.title],
  ] as const) {
    await expect(under(name).locator('li[data-todo]').filter({ hasText: one })).toBeVisible();
    await expect(under(name).getByRole('link', { name: new RegExp(literal(name)) })).toHaveCount(1);
  }
  await expect(message).toContainText(`to ${ACTIONS.checkout.to}`);
  // The keys: Skip to the list lands on an item, and the arrows go by its session's heading too.
  const first = page.getByRole('main').locator('li[data-todo]').first();
  await first.getByRole('checkbox').focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('[data-todo-session]').first().getByRole('link').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(first.getByRole('checkbox')).toBeFocused();
  await expect(item(page, OPEN_QUESTION)).toBeVisible();

  // The draft, exactly as written: leading spaces, the blank line and the last newline.
  await reply.getByRole('button', { name: 'Copy the draft' }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(ACTIONS.cart.draft);

  // Its history: two versions, the newest first, with the draft that changed.
  await reply.getByRole('button', { name: /^History, 2 versions/ }).click();
  const versions = reply.getByRole('list', { name: 'Versions' }).getByRole('listitem');
  await expect(versions).toHaveCount(2);
  await expect(versions.first()).toContainText('Version 2');
  await expect(versions.first()).toContainText('the old endpoint stays for one release');
  await expect(versions.last()).toContainText('Version 1');

  // Done: it leaves the list; the count and the session follow.
  await reply.getByRole('button', { name: 'Mark done' }).click();
  await expect(reply).toHaveCount(0);
  await expect(badge(page)).toHaveText('Needs you: 4');

  // The closed view: the item just done, and the one nobody touched, expired.
  await page.getByRole('radio', { name: 'Closed' }).click();
  await expect(page).toHaveURL(/view=closed/);
  await expect(item(page, ACTIONS.cart.title)).toContainText(/Done in Vitrine /);
  await expect(item(page, ACTIONS.expired.title)).toContainText('Expired');
  const expired = item(page, ACTIONS.expired.title);
  await expect(expired.getByRole('button', { name: 'Reopen' })).toBeVisible();
  // One line each; the line opens the rest of the item under it, and folds it again.
  expect((await expired.boundingBox())?.height ?? 99).toBeLessThanOrEqual(60);
  const line = expired.locator('[data-todo-closed]');
  await line.click();
  await expect(expired.getByRole('button', { name: /^History/ })).toBeVisible();
  await expect(expired.getByRole('button', { name: 'Reopen' })).toHaveCount(1);
  await line.click();
  await expect(expired.getByRole('button', { name: /^History/ })).toBeHidden();

  await page.goto(`/s/${SESSIONS.cart.id}`);
  await showEntry(page, 'Work');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SESSIONS.cart.name);
  const row = page.getByRole('main').getByRole('region', { name: 'Action items', exact: true });
  await expect(row).toContainText('All closed');
  await expect(page.getByRole('list', { name: 'Open action items' })).toHaveCount(0);

  expect(errors, 'console errors').toEqual([]);
});
