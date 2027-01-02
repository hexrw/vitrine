// The helper against the e2e server, its model a few rules (tests/e2e/helper-sdk.ts) and its tools
// real: opened with its key, a question answered as it streams with a session to open; a message
// written during an answer waiting and sent after it, or kept by Esc; a setting changed and undone
// while its answer is written, a late reply to Undo not undoing that answer's end; a proposed
// session opening New session filled in, its first prompt never in
// the address; the conversation kept across a reload; the panel as a sheet at 390 px. Every
// setting it changes is back at its default when it ends.
import { expect, type Page, test } from '@playwright/test';
import type { HostedSessionResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { undoneAfterEachTest } from './after-test.ts';
import { SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);
const afterTest = undoneAfterEachTest();

const panel = (page: Page) => page.getByRole('region', { name: 'Helper', exact: true });
const input = (page: Page) => panel(page).getByRole('textbox', { name: 'Message the helper' });

async function open(page: Page) {
  await page.keyboard.press('ControlOrMeta+j');
  await expect(panel(page)).toBeVisible();
  await expect(input(page)).toBeFocused();
}

/** Sends a message once the answer before it has ended (one answer at a time). */
async function ask(page: Page, words: string) {
  await input(page).fill(words);
  // Send waits for words, for the chat to be read and for the last answer to end.
  await expect(panel(page).getByRole('button', { name: 'Send' })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(input(page)).toHaveValue('');
}

// Only what it changes: the seed's own settings (SEEDED_SETTINGS) stay for the specs after it.
test.afterAll(async ({ request }) => {
  expect((await request.post('/api/settings/reset', { data: { keys: ['theme'] } })).ok()).toBe(
    true,
  );
});

test('with no session yet, the empty chat offers a newcomer’s questions', async ({ page }) => {
  await page.goto('/usage');
  // The page listens for the key once it is drawn.
  await expect(page.getByRole('button', { name: 'Ask the helper' })).toBeVisible();
  await open(page);
  const usual = panel(page).getByRole('button', { name: 'Which sessions need me?' });
  const first = panel(page).getByRole('button', { name: 'How do I start a session?' });
  await expect(usual).toBeVisible();
  await expect(first).toHaveCount(0);

  await page.route(/\/api\/sessions(\?|$)/, async (route) => {
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), sessions: [] } });
  });
  await page.route(/\/api\/hosted-sessions$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), sessions: [] } });
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Ask the helper' })).toBeVisible();
  if (!(await panel(page).isVisible())) await open(page);
  await expect(first).toBeVisible();
  await expect(
    panel(page).getByRole('button', { name: 'How do I bring in older sessions?' }),
  ).toBeVisible();
  await expect(usual).toHaveCount(0);
});

test('the helper: ask, open what it found, change and undo, a proposal, a reload, a phone', async ({
  page,
}) => {
  await page.goto('/everything');
  await expect(page.getByRole('button', { name: 'Ask the helper' })).toBeVisible();
  await open(page);
  await expect(
    panel(page).getByText('Ask about your sessions, or tell it what to change.'),
  ).toBeVisible();

  // A question: the answer streams in after a quiet line for the tool it used; what it found is
  // a row to open. Esc closes the panel; the key opens it again on the same conversation.
  await ask(page, 'find the cart session');
  await expect(panel(page).getByText('find the cart session')).toBeVisible();
  await expect(panel(page).getByText('One session matches: the cart total fix.')).toBeVisible();
  await expect(panel(page).getByText(/^Searched sessions for “cart”: \d+ match/)).toBeVisible();
  const row = panel(page).getByRole('link', { name: `Open ${SESSIONS.cart.name}` });
  await expect(row).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  // The panel draws its rows anew once it has read the chat; then it follows it.
  const read = page.waitForResponse((r) => r.url().endsWith('/api/helper/stream'));
  await open(page);
  await read;
  // ArrowUp from the empty input reaches the rows, the arrows move along them, Enter opens one.
  await page.keyboard.press('ArrowUp');
  await expect(panel(page).locator('[data-helper-row]').last()).toBeFocused();
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/(s/${SESSIONS.cart.id}|sessions/[0-9a-f-]{36})$`));
  // The page opened behind the panel; the focus stays in the panel, past the page's own settling.
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SESSIONS.cart.name);
  await page.waitForTimeout(500);
  await expect(row).toBeFocused();

  // A message written while an answer is being written waits under the input and goes once that
  // answer ends. Esc stops an answer and keeps the waiting message, unsent, in the input.
  await input(page).focus();
  const waits = panel(page).getByText('Sends when this answer ends:');
  await ask(page, 'answer slowly');
  await input(page).fill('what is running');
  await page.keyboard.press('Enter');
  await expect(waits).toBeVisible();
  await expect(input(page)).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(panel(page).getByText('Stopped.')).toBeVisible();
  await expect(waits).toBeHidden();
  await expect(input(page)).toHaveValue('what is running');
  await expect(panel(page)).toBeVisible();
  await input(page).fill('');
  await ask(page, 'answer slowly');
  await input(page).fill('switch to dark, slowly');
  await page.keyboard.press('Enter');
  await expect(waits).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Edit the waiting message' })).toBeVisible();

  // It went: a setting changed at once, said in a line with Undo; Undo, pressed while that answer
  // is still being written, puts it back. Undo's reply, held back here until the answer has ended,
  // is older than what the stream said meanwhile: the ended answer stays ended.
  await expect(waits).toBeHidden({ timeout: 15_000 });
  const change = panel(page).getByText('Theme: System → Dark');
  await expect(change).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.route('**/api/helper/undo', async (route) => {
    const response = await route.fetch();
    await panel(page).getByRole('button', { name: 'Send' }).waitFor();
    await route.fulfill({ response });
  });
  const undoReply = page.waitForResponse('**/api/helper/undo');
  await panel(page).getByRole('button', { name: 'Undo' }).click();
  await expect(panel(page).getByText('Undone')).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  await undoReply;
  await page.waitForTimeout(300);
  await expect(panel(page).getByText('The theme is dark now.')).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Send' })).toBeVisible();
  await page.unroute('**/api/helper/undo');

  // A proposed session: nothing starts; its button opens New session filled in.
  await ask(page, 'start a session to fix refund rounding');
  await expect(panel(page).getByText('Nothing has started; you decide.')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Open New session' }).click();
  const dialog = page.getByRole('dialog', { name: 'New session' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('shop');
  await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('Fix refund rounding');
  await expect(dialog.getByRole('textbox', { name: 'First prompt' })).toHaveValue(
    'Fix the rounding of refunds paid with a coupon.',
  );
  expect(page.url()).not.toContain('rounding');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(panel(page)).toBeVisible();

  // A reload keeps the conversation: it belongs to the server.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SESSIONS.cart.name);
  await open(page);
  await expect(panel(page).getByText('find the cart session')).toBeVisible();
  await expect(panel(page).getByText('Theme: System → Dark')).toBeVisible();
  await expect(panel(page).getByText('Undone')).toBeVisible();

  // On a phone the panel is a sheet across the bottom, its input and Send in reach.
  await page.setViewportSize({ width: 390, height: 844 });
  const box = await panel(page).boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(389);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThanOrEqual(843);
  await expect(input(page)).toBeInViewport();
  await expect(panel(page).getByRole('button', { name: 'Send' })).toBeInViewport();
  expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= 390).toBe(true);
  // Nothing in it is wider than the sheet.
  expect(await panel(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('beside a session’s chat the panel stands over the message box: Send stays free', async ({
  page,
}) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const cwd = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd, title: 'Helper beside', cols: 80, rows: 24 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  afterTest(() => page.request.delete(`/api/hosted-sessions/${session.id}`, { headers }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sessions');
  await page.evaluate(() => localStorage.setItem('vitrine.sessions.pane', 'chat'));
  await page.goto(`/sessions/${session.id}`);
  const box = page.locator('[data-chat-view] [data-chat-input]');
  await expect(box).toBeVisible({ timeout: 15_000 });
  await open(page);
  const gap = async () => {
    const [under, over] = [await box.boundingBox(), await panel(page).boundingBox()];
    return under && over ? under.y - (over.y + over.height) : null;
  };
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  // It follows the box as what is written grows it, and the box takes a click beside it.
  await box.click();
  await box.fill('one\ntwo\nthree\nfour\nfive');
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  await box.fill('');
  // Another page has no box under it: the corner again.
  await page.goto('/everything');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached();
  await open(page);
  await expect
    .poll(async () => {
      const at = await panel(page).boundingBox();
      return at ? Math.round(900 - at.y - at.height) : null;
    })
    .toBe(16);
});

test('a how-to question is answered from the guide, its searches and reads shown as steps', async ({
  page,
}) => {
  await page.goto('/everything');
  await page.getByRole('button', { name: 'Ask the helper' }).click();
  await expect(input(page)).toBeVisible();
  await ask(page, 'how do I pair a device');
  await expect(
    panel(page).getByText(/^Searched the guide for “how do I pair a device”: \d+ pages?/),
  ).toBeVisible();
  await expect(
    panel(page).getByText('Read the guide: “Pair a phone or another device”'),
  ).toBeVisible();
  const answer = panel(page).getByText(/^From the guide, Pair a phone or another device:/);
  await expect(answer).toContainText('2. Press Pair a device.');
});
