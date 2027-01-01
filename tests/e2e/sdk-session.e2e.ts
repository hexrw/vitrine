// A session through the Agent SDK on its page (docs/web.md, "A session's page by kind"), against
// the e2e server, whose daemon loads a fake SDK in place of the real one (tests/fake-sdk-module.ts):
// New session refused in a folder not trusted yet, in the server's words under Runs in, then
// started; its text as it comes; a permission answered on its card; a message that waits its turn
// and one sent with Send now; Interrupt; asleep, the command that goes on with it elsewhere, and
// opening it wakes nothing; its mark in the list. No terminal anywhere, and no terminal socket.
// Then, each on a session of its own: the header's mode and model, the / menu, an image in a
// message, Restore files, the ways to the other kind.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type {
  ChatPromptRequest,
  ChatPromptResponse,
  HostedSessionCreate,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  SdkSendRequest,
  StartOptionsResponse,
} from '../../src/shared/types.ts';
import { openListFilters } from './column.ts';
import { hostedHeaders, hostedSessions } from './hosted.ts';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

const NAME = 'Notes without a terminal';
const KIND = 'Runs through the Agent SDK';

test('a session through the Agent SDK: its chat, its cards, Send now, and never a terminal', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const sockets: string[] = [];
  page.on('websocket', (ws) => sockets.push(new URL(ws.url()).pathname));

  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  // A folder no earlier run used: once a session ran in it, it is a project, and the dialog opens
  // on that project instead of on Another folder.
  const folder = realpathSync(mkdtempSync(join(root, 'sdk-notes-')));
  // Where Claude Code keeps which folders it was told to trust.
  const trustFile = join(root, 'claude', '.claude.json');
  const before = existsSync(trustFile) ? readFileSync(trustFile, 'utf8') : null;

  let id: string | null = null;
  const session = async () => (await hostedSessions(page)).find((s) => s.id === id);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    const set = await page.request.patch('/api/settings', { data: { sdkSessions: true } });
    expect(set.ok()).toBe(true);
    const info = (await (
      await page.request.get('/api/hosted-sessions/start-options', { headers })
    ).json()) as StartOptionsResponse;
    expect(info.sdk).toMatchObject({ applies: true });

    // New session: Runs in is offered, and refused in a folder Claude Code was not told to trust.
    await page.goto(`/sessions?new=1&folder=${encodeURIComponent(folder)}`);
    const dialog = page.getByRole('dialog', { name: 'New session' });
    await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('Another folder');
    await dialog.getByRole('textbox', { name: 'Folder' }).fill(folder);
    await dialog.getByTestId('start-options').click();
    await dialog.getByRole('textbox', { name: 'Title' }).fill(NAME);
    await dialog.getByRole('combobox', { name: 'Runs in' }).click();
    await page.getByRole('option', { name: 'The Agent SDK' }).click();
    // Said once the kind and the folder are chosen, before Start; Start then refuses in the same words.
    const refused = dialog.getByTestId('start-runs-in-refused');
    await expect(refused).toContainText('has not been asked to trust this folder yet');
    const start = dialog.getByRole('button', { name: 'Start session' });
    const answered = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/hosted-sessions',
    );
    await start.click();
    expect((await answered).status()).toBe(409);
    await expect(refused).toContainText('has not been asked to trust this folder yet');
    await expect(dialog.getByRole('alert')).toHaveCount(1);

    const known = before ? (JSON.parse(before) as { projects?: Record<string, unknown> }) : {};
    writeFileSync(
      trustFile,
      JSON.stringify({
        ...known,
        projects: { ...known.projects, [folder]: { hasTrustDialogAccepted: true } },
      }),
    );
    const created = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === '/api/hosted-sessions' &&
        r.status() === 201,
    );
    await start.click();
    const answer = await created;
    expect((answer.request().postDataJSON() as HostedSessionCreate).backing).toBe('chat');
    id = ((await answer.json()) as HostedSessionResponse).session.id;
    await expect(page).toHaveURL(new RegExp(`/sessions/${id}`));

    // Its page: the chat, whatever this browser's view is, and no terminal to switch to.
    const chat = page.locator('[data-chat-view]');
    const box = chat.locator('[data-chat-input]');
    await expect(box).toBeVisible();
    await expect(page.locator('[data-terminal]')).toHaveCount(0);
    await expect(page.locator('[data-pane-switch]').getByText('Terminal')).toHaveCount(0);

    // Nothing said yet: the line that says where to write stands just over the box.
    const empty = await chat.locator('[data-chat-empty]').boundingBox();
    const field = await box.boundingBox();
    if (!empty || !field) throw new Error('no first screen');
    expect(field.y - (empty.y + empty.height)).toBeGreaterThan(0);
    expect(field.y - (empty.y + empty.height)).toBeLessThan(80);

    // A message, and the reply as it comes.
    await box.fill('hello there');
    await box.press('Enter');
    await expect(chat.locator('[data-chat-rows]')).toContainText('reply: hello there');
    // It is ahead of the transcript (the fake writes none): the note about an empty chat is gone.
    await expect(chat.locator('[data-chat-empty]')).toHaveCount(0);

    // A permission: the server's heading, nothing about a terminal; what is written meanwhile stays.
    await box.fill('ask ls notes');
    await box.press('Enter');
    const card = chat.locator('[data-request-card]');
    await expect(card).toContainText('Claude wants to run ls notes');
    await expect(card).not.toContainText('terminal');
    await expect(chat.getByText('Claude waits on a dialog: answer it first.')).toBeVisible();
    await box.fill('kept until then');
    await box.press('Enter');
    await expect(box).toHaveValue('kept until then');
    await card.getByRole('button', { name: 'Allow once' }).click();
    await expect(chat.locator('[data-request-ended="answered"]')).toContainText('Allowed once');
    await expect(chat.locator('[data-chat-rows]')).toContainText('answer: allow');

    // A turn that runs: Send waits its turn, Send now goes with `now`.
    // The answered turn ends first: while the page still holds it as waiting, Enter keeps the text.
    await box.fill('work');
    await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await expect(chat.locator('[data-send-now]')).toHaveCount(0);
    await box.press('Enter');
    const now = chat.locator('[data-send-now]');
    // Nothing written: Interrupt stands in Send's place, and Send now has nothing to send.
    await expect(chat.locator('[data-chat-interrupt]')).toBeVisible();
    await expect(now).toHaveCount(0);
    await box.fill('this one waits');
    await box.press('Enter');
    await expect(chat.locator('[data-chat-queue], [data-chat-queued-count]').first()).toBeVisible();
    await box.fill('read this first');
    const sent = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/chat/prompt'),
    );
    await now.click();
    const prompted = await sent;
    expect(prompted.ok()).toBe(true);
    expect(prompted.request().postDataJSON() as ChatPromptRequest).toMatchObject({
      text: 'read this first',
      now: true,
    });
    await expect(box).toHaveValue('');

    // Interrupt: the turn ends with a line that says so, and what waited goes on, the first first.
    await chat.locator('[data-chat-interrupt]').click();
    await expect(chat.locator('[data-chat-line="result"]').first()).toContainText(
      'The turn was interrupted',
    );
    await expect(chat.locator('[data-chat-rows]')).toContainText('reply: read this first');
    await expect(chat.locator('[data-chat-rows]')).toContainText('reply: this one waits');

    // Its row's description says it, and Show the terminal is disabled with why in its menu.
    const row = page.locator(`[data-session-row="${id}"]`);
    await expect(row.locator('[data-session-link]')).toHaveAccessibleDescription(new RegExp(KIND));
    await row.locator('[data-row-more]').click();
    await expect(page.getByRole('menuitem', { name: /Show the terminal/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    // Nothing in it takes a terminal it does not have.
    await expect(page.getByRole('menuitem', { name: /^End and take off the list/ })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Remove terminal/ })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // In place of the terminal: what it runs in; the command only once it sleeps.
    const panel = page.locator('[data-sdk-panel]');
    await page.locator('[data-sdk-panel-toggle]').click();
    await expect(panel).toContainText(KIND);
    await expect(panel.locator('[data-sdk-continue]')).toHaveCount(0);
    const stopped = await page.request.post(`/api/hosted-sessions/${id}/stop`, { headers });
    expect(stopped.ok()).toBe(true);
    await expect(panel.locator('[data-sdk-continue]')).toContainText('claude --resume ');

    // A link to its terminal shows the same, and wakes nothing.
    await page.goto(`/sessions/${id}?pane=terminal`);
    await expect(panel.locator('[data-sdk-continue]')).toBeVisible();
    await expect(box).toHaveAttribute('placeholder', 'Sleeping: sending wakes it');
    // The owner stopped it: it has ended, and the line is for one Vitrine put to sleep, as this one
    // then is by the list the page reads (tests/lifecycle.test.ts puts one to sleep).
    const asleep = chat.locator('[data-chat-asleep]');
    await expect(asleep).toHaveCount(0);
    await page.route('**/api/hosted-sessions', async (route) => {
      const answer = await wholeAnswer(route, { 'sec-fetch-site': 'same-origin' });
      const list = (await answer.json()) as HostedSessionsResponse;
      for (const s of list.sessions) if (s.id === id && s.state === 'exited') s.state = 'sleeping';
      await route.fulfill({ response: answer, json: list });
    });
    await page.reload();
    await expect(asleep).toHaveText('Asleep. Sending a message wakes it.');
    await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
    await page.waitForTimeout(1000);
    expect((await session())?.state).not.toBe('running');

    // A message does.
    await box.fill('good morning');
    await box.press('Enter');
    await expect(chat.locator('[data-chat-rows]')).toContainText('reply: good morning');
    await expect(asleep).toHaveCount(0);
    await expect(panel.locator('[data-sdk-continue]')).toHaveCount(0);

    await expect(page.locator('[data-terminal]')).toHaveCount(0);
    expect(sockets.filter((path) => path.endsWith('/terminal'))).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    // The list is read again as the session goes: an answer still on its way ends with the page.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    if (id) await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
    await page.request.patch('/api/settings', { data: { sdkSessions: false } });
    if (before === null) rmSync(trustFile, { force: true });
    else writeFileSync(trustFile, before);
  }
});

/** A session through the Agent SDK of its own, open on its page; everything is put back after. */
async function onOwnSession(
  page: Page,
  name: string,
  run: (own: { id: string; headers: Record<string, string> }) => Promise<void>,
): Promise<void> {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  // Beside the shop, not above it: a clone goes where most projects are (usualParent,
  // src/core/clone.ts), which clone.e2e.ts expects to be the shop's folder.
  const beside = join(dirname(shop), name);
  mkdirSync(beside, { recursive: true });
  const folder = realpathSync(beside);
  const trustFile = join(root, 'claude', '.claude.json');
  const before = existsSync(trustFile) ? readFileSync(trustFile, 'utf8') : null;
  const known = before ? (JSON.parse(before) as { projects?: Record<string, unknown> }) : {};
  let id: string | null = null;
  try {
    writeFileSync(
      trustFile,
      JSON.stringify({
        ...known,
        projects: { ...known.projects, [folder]: { hasTrustDialogAccepted: true } },
      }),
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.request.patch('/api/settings', { data: { sdkSessions: true } });
    const made = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: folder, title: name, backing: 'chat' } satisfies HostedSessionCreate,
    });
    expect(made.status()).toBe(201);
    id = ((await made.json()) as HostedSessionResponse).session.id;
    await page.goto(`/sessions/${id}`);
    const message = page.locator('[data-chat-view] [data-chat-input]');
    await expect(message).toBeVisible();
    // Arrived at a desk, the keys are in the message box: it has no terminal to take them. Where a
    // finger points, nothing takes the focus: the keyboard would come up over the chat.
    const finger = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
    if (!finger) await expect(message).toBeFocused();
    await run({ id, headers });
  } finally {
    if (id) await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
    await page.request.patch('/api/settings', { data: { sdkSessions: false } });
    if (before === null) rmSync(trustFile, { force: true });
    else writeFileSync(trustFile, before);
  }
}

/** Sends a message and waits for the fake's reply to it. */
async function say(page: Page, text: string): Promise<void> {
  const chat = page.locator('[data-chat-view]');
  await chat.locator('[data-chat-input]').fill(text);
  await chat.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(chat.locator('[data-chat-rows]')).toContainText(`reply: ${text}`);
}

test('its header names the permission mode and the model, and changes them', async ({ page }) => {
  await onOwnSession(page, 'sdk-modes', async ({ id }) => {
    // Before its first turn it has said neither: the mode it was started with.
    const both = page.locator('[data-sdk-controls]');
    await expect(both).toHaveAccessibleName('Permission mode: Ask first, Model');
    await say(page, 'hello');
    // One button for both, whose menu holds the choices of each.
    await expect(both).toHaveCount(1);
    await expect(both).toHaveAccessibleName('Permission mode: Ask first, Model: Haiku 5.5');
    const mode = both.locator('[data-sdk-control="mode"]');
    await expect(mode).toHaveText('Ask first');
    await expect(both.locator('[data-sdk-control="model"]')).toContainText('Haiku 5.5');
    await both.click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitemcheckbox', { name: /^Ask first/ })).toBeChecked();
    await expect(menu.getByRole('menuitemcheckbox', { name: 'Haiku' })).toBeChecked();
    await expect(menu.getByText('Bypass permissions', { exact: true })).toHaveCount(0);
    await menu.getByRole('menuitemcheckbox', { name: /^Plan only/ }).click();
    await expect(mode).toHaveText('Plan only');
    // The next turn runs in it, and says so.
    await say(page, 'and now');
    await expect
      .poll(async () => (await hostedSessions(page)).find((s) => s.id === id)?.sdk?.mode)
      .toBe('plan');
    await expect(mode).toHaveText('Plan only');
    // The bar's menu leaves out what that button does.
    await page.keyboard.press('Escape');
    await page
      .locator('[data-terminal-bar]')
      .getByRole('button', { name: /: more$/ })
      .click();
    await expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Permission mode' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: 'Model', exact: true })).toHaveCount(0);
  });
});

test('at 1440 with the sidebar open, its header shows a title of 40 characters whole', async ({
  page,
}) => {
  const title = 'Round the totals once at the end of cart';
  expect(title).toHaveLength(40);
  await onOwnSession(page, title, async () => {
    await say(page, 'hello');
    const bar = page.locator('[data-terminal-bar]');
    // The sidebar is open: the bar has no switcher, and is narrower than the window by the list.
    await expect(page.locator('[data-terminal-bar] [data-switcher-title]')).toHaveCount(0);
    await expect(bar.locator('[data-sdk-control="mode"]')).toBeVisible();
    // Folded, the model is still in the button's name and tooltip.
    await expect(bar.locator('[data-sdk-control="model"]')).toBeHidden();
    await expect(bar.locator('[data-sdk-controls]')).toHaveAttribute(
      'title',
      'Permission mode: Ask first, Model: Haiku 5.5',
    );
    const shown = bar.locator('[data-terminal-title]');
    await expect(shown).toHaveText(title);
    await expect
      .poll(() => shown.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(0);
    // One row: nothing in the bar is taller than it, and nothing pushes it sideways.
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
});

test('its / menu lists the commands it said it has, without a terminal’s', async ({ page }) => {
  await onOwnSession(page, 'sdk-commands', async () => {
    const box = page.locator('[data-chat-view] [data-chat-input]');
    const menu = page.locator('[data-composer-menu="command"]');
    await say(page, 'hello');
    await box.fill('/');
    await expect(menu.getByRole('option')).toHaveCount(3);
    await expect(menu).toContainText('/notes-tidy');
    await expect(menu).not.toContainText('/theme');
    await box.pressSequentially('notes');
    await box.press('Enter');
    await expect(box).toHaveValue('/notes-tidy ');
  });
});

test('an image attached goes with the message as an image', async ({ page }) => {
  await onOwnSession(page, 'sdk-images', async () => {
    const chat = page.locator('[data-chat-view]');
    const dot =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await chat.locator('input[type="file"]').setInputFiles({
      name: 'dot.png',
      mimeType: 'image/png',
      buffer: Buffer.from(dot, 'base64'),
    });
    const chip = chat.locator('[data-attached="ready"]');
    await expect(chip).toContainText('dot.png');
    await expect(chip.locator('img')).toBeVisible();
    await chat.locator('[data-chat-input]').fill('What colour is it?');
    const sent = page.waitForResponse((r) => r.url().endsWith('/sdk/send'));
    await chat.getByRole('button', { name: 'Send', exact: true }).click();
    const answer = await sent;
    expect(answer.ok()).toBe(true);
    const body = answer.request().postDataJSON() as SdkSendRequest;
    expect([body.text, body.images.length]).toEqual(['What colour is it?', 1]);
    await expect(chip).toHaveCount(0);
    await expect(chat.locator('[data-chat-rows]')).toContainText(
      'reply: What colour is it? [image]',
    );
  });
});

test('the list’s Filters keep the sessions without a terminal', async ({ page }) => {
  await onOwnSession(page, 'sdk-filter', async ({ id, headers }) => {
    const { projects } = (await (
      await page.request.get('/api/projects')
    ).json()) as ProjectsResponse;
    const cwd = projects.find((p) => p.name === 'shop')?.roots[0]?.path ?? '';
    const made = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd, title: 'with a terminal', backing: 'terminal' } satisfies HostedSessionCreate,
    });
    const other = ((await made.json()) as HostedSessionResponse).session.id;
    try {
      await expect(page.locator(`[data-session-row="${other}"]`)).toBeVisible();
      await openListFilters(page);
      await page.getByRole('menuitemcheckbox', { name: /^Without a terminal/ }).click();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(page.locator(`[data-session-row="${other}"]`)).toHaveCount(0);
      await expect(page.locator(`[data-session-row="${id}"]`)).toBeVisible();
      await page.getByRole('button', { name: 'Remove the filter Without a terminal' }).click();
      await expect(page.locator(`[data-session-row="${other}"]`)).toBeVisible();
    } finally {
      await page.request.delete(`/api/hosted-sessions/${other}`, { headers });
    }
  });
});

test('Restore files… lists what would change, and puts back what was listed', async ({ page }) => {
  await onOwnSession(page, 'sdk-files', async ({ id, headers }) => {
    const cwd = (await hostedSessions(page)).find((s) => s.id === id)?.cwd ?? '';
    const file = join(cwd, 'cart.txt');
    writeFileSync(file, 'two plums\n');
    const sent = await page.request.post(`/api/hosted-sessions/${id}/sdk/send`, {
      headers,
      data: { text: 'write cart.txt', images: [] } satisfies SdkSendRequest,
    });
    expect(sent.status()).toBe(200);
    const { uuid } = (await sent.json()) as ChatPromptResponse;
    await expect.poll(() => readFileSync(file, 'utf8')).toBe('write cart.txt\n');
    // The fake writes no transcript, which is where the chat reads a prompt and its id.
    const at = async () => (await hostedSessions(page)).find((s) => s.id === id);
    await expect.poll(async () => (await at())?.claudeSessionId ?? null).not.toBeNull();
    const sessionId = (await at())?.claudeSessionId ?? '';
    const named = cwd.replace(/[^A-Za-z0-9-]/g, '-');
    const folder = join(dirname(dirname(cwd)), 'claude', 'projects', named);
    mkdirSync(folder, { recursive: true });
    const line = { sessionId, cwd, isSidechain: false, parentUuid: null, userType: 'external' };
    writeFileSync(
      join(folder, `${sessionId}.jsonl`),
      `${JSON.stringify({
        ...line,
        type: 'user',
        uuid,
        timestamp: new Date().toISOString(),
        message: { role: 'user', content: 'write cart.txt' },
      })}\n`,
    );
    // The reply it still draws may reach the page before the transcript does: the prompt stands over
    // it all the same.
    const first = /\/conversation\?after=0$/;
    await page.route(first, async (route) => {
      await page.waitForTimeout(1500);
      await route.continue();
    });
    await page.reload();
    const rows = page.locator('[data-chat-view] article');
    await expect(rows).toHaveText([/reply: write cart\.txt/]);

    const asked = rows.filter({ hasText: 'You' }).filter({ hasText: 'write cart.txt' });
    await expect(asked).toBeVisible({ timeout: 30_000 });
    await page.unroute(first);
    const open = async () => {
      await asked.hover();
      await asked.getByRole('button', { name: 'write cart.txt: more' }).click();
      await page.getByRole('menuitem', { name: 'Restore files…' }).click();
    };
    await open();
    const dialog = page.locator('[data-rewind-dialog="files"]');
    const files = dialog.getByRole('list', { name: 'Files that would change' });
    await expect(files).toHaveText('cart.txt');
    // Looked at, nothing changed; Cancel leaves it so.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(readFileSync(file, 'utf8')).toBe('write cart.txt\n');

    // Edited after the list was shown: nothing is put back, and it is read again.
    await open();
    await expect(files).toHaveText('cart.txt');
    writeFileSync(file, 'by hand, and longer\n');
    await dialog.getByRole('button', { name: 'Restore 1 file' }).click();
    await expect(dialog).toContainText('not what you were shown');
    expect(readFileSync(file, 'utf8')).toBe('by hand, and longer\n');

    await dialog.getByRole('button', { name: 'Restore 1 file' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Restored 1 file.')).toBeVisible();
    expect(readFileSync(file, 'utf8')).toBe('two plums\n');

    // As it was already: said, with nothing to press.
    await open();
    await expect(dialog).toContainText('No file is different');
    await expect(dialog.getByRole('button', { name: /^Restore/ })).toHaveCount(0);
  });
});

test('an MCP server’s question is a card: its form, no time limit, an address', async ({
  page,
}) => {
  await onOwnSession(page, 'sdk-elicit', async () => {
    const chat = page.locator('[data-chat-view]');
    const box = chat.locator('[data-chat-input]');
    const card = chat.locator('[data-request-card="elicitation"]');
    const rows = chat.locator('[data-chat-rows]');
    await box.fill('elicit');
    await box.press('Enter');
    await expect(card).toContainText('shop asks you for input');
    await expect(card).toContainText('Which one goes in the parcel?');
    // The daemon holds it for the card, so no seconds are counted down.
    await expect(card.locator('[data-elicit-left]')).toHaveCount(0);
    const send = card.getByRole('button', { name: 'Send', exact: true });
    await expect(send).toBeDisabled();
    await card.getByRole('combobox', { name: 'Size' }).click();
    await page.getByRole('option', { name: 'Large' }).click();
    await card.getByRole('textbox', { name: 'How many' }).fill('0');
    await expect(card).toContainText('At least 1.');
    await expect(send).toBeDisabled();
    await card.getByRole('textbox', { name: 'How many' }).fill('2');
    await send.click();
    await expect(rows).toContainText(
      'elicited: {"action":"accept","content":{"size":"Large","count":2}}',
    );
    await expect(card).toHaveCount(0);

    await box.fill('elicit url');
    await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await box.press('Enter');
    await expect(card.getByRole('link')).toHaveAttribute(
      'href',
      'https://shop.example.com/sign-in',
    );
    await expect(
      card.getByRole('button', { name: 'Cancel the request' }),
    ).toHaveAccessibleDescription('The tool is told you gave no answer');
    await card.getByRole('button', { name: 'Decline' }).click();
    await expect(rows).toContainText('elicited: {"action":"decline"}');
  });
});

test('the model refuses: another one answers, or the prompt comes back to be changed', async ({
  page,
}) => {
  await onOwnSession(page, 'sdk-refuses', async () => {
    const chat = page.locator('[data-chat-view]');
    const box = chat.locator('[data-chat-input]');
    const card = chat.locator('[data-request-card="refusal"]');
    const rows = chat.locator('[data-chat-rows]');
    await box.fill('refuse');
    await box.press('Enter');
    await expect(card).toContainText('Opus 5.6 refused to answer');
    await expect(card).toContainText('Opus 5.6 does not answer this.');
    await card.getByRole('button', { name: 'Answer with Sonnet 5.6' }).click();
    await expect(rows).toContainText('reply: from another model');
    await expect(card).toHaveCount(0);

    await box.fill('refuse');
    await expect(chat.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
    await box.press('Enter');
    await card.getByRole('button', { name: 'Change the prompt' }).click();
    await expect(card).toHaveCount(0);
    await expect(box).toHaveValue('refuse');
    await expect(chat).toContainText('The prompt the model refused');
  });
});

test('not logged in: a terminal for the login, and the turn once more', async ({ page }) => {
  await onOwnSession(page, 'sdk-login', async ({ id, headers }) => {
    const chat = page.locator('[data-chat-view]');
    const box = chat.locator('[data-chat-input]');
    const offer = chat.getByRole('region', { name: 'Not logged in' });
    const rows = chat.locator('[data-chat-rows]');
    const find = async (title: string) =>
      (await hostedSessions(page)).find((s) => s.title === title);
    await expect(offer).toHaveCount(0);
    await box.fill('log out');
    await box.press('Enter');
    await expect(rows).toContainText('Claude Code is not logged in, or its login was refused');
    await expect(offer).toContainText('Log in once in a terminal, then try again here.');
    try {
      await offer.getByRole('button', { name: 'Open a terminal to log in' }).click();
      await expect.poll(async () => (await find('Log in to Claude Code'))?.state).toBe('running');
      const login = await find('Log in to Claude Code');
      expect(login?.backing).not.toBe('chat');
      await expect(page).toHaveURL(new RegExp(`/sessions/${login?.id}`));
      // Back in the chat, the terminal that still runs is shown again, not a second one.
      await page.getByRole('button', { name: 'Back to the chat' }).click();
      await expect(page).toHaveURL(new RegExp(`/sessions/${id}`));
      await expect(offer.getByRole('button', { name: 'Show the login' })).toBeVisible();

      // Logged in, which the Claude Code that was refused does not know: it starts anew.
      const own = (await hostedSessions(page)).find((s) => s.id === id);
      rmSync(join(own?.cwd ?? '', '.sdk-logged-out'));
      await offer.getByRole('button', { name: 'Try again' }).click();
      await expect(rows).toContainText('reply: Claude Code was not logged in');
      await expect(offer).toHaveCount(0);
    } finally {
      const login = await find('Log in to Claude Code');
      if (login) await page.request.delete(`/api/hosted-sessions/${login.id}`, { headers });
    }
  });
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('an MCP server’s question is a sheet: Later keeps what was written, Send in its footer sends the form', async ({
    page,
  }) => {
    await onOwnSession(page, 'sdk-elicit-phone', async () => {
      await page.setViewportSize({ width: 393, height: 852 });
      // The phone's page draws the box again: what is typed before that goes with the old one.
      await expect(page.locator('[data-session-menu]')).toBeVisible();
      const chat = page.locator('[data-chat-view]');
      const line = chat.locator('[data-card-line]');
      const sheet = page.locator('[data-card-sheet="open"]');
      await chat.locator('[data-chat-input]').fill('elicit');
      await chat.getByRole('button', { name: 'Send', exact: true }).tap();
      // The box keeps the focus, so only the line tells of it.
      await expect(line).toContainText('shop asks you for input');
      await line.tap();
      await expect(sheet).toContainText('Which one goes in the parcel?');
      await expect(chat.locator('[data-request-card]')).toHaveCount(0);
      await expect(sheet.locator('[data-elicit-left]')).toHaveCount(0);
      await sheet.getByRole('combobox', { name: 'Size' }).tap();
      await page.getByRole('option', { name: 'Small' }).tap();
      await sheet.getByRole('textbox', { name: 'How many' }).fill('3');
      await sheet.getByRole('button', { name: 'Later' }).tap();
      await expect(sheet).toHaveCount(0);
      await line.tap();
      await expect(sheet.getByRole('textbox', { name: 'How many' })).toHaveValue('3');
      const footer = sheet.locator('[data-card-footer]');
      // Beside Later, which puts the sheet away, the button that answers says so.
      await expect(footer.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
      await expect(
        footer.getByRole('button', { name: 'Cancel the request' }),
      ).toHaveAccessibleDescription('The tool is told you gave no answer');
      const send = footer.getByRole('button', { name: 'Send' });
      await expect(send).toBeInViewport();
      await send.tap();
      await expect(chat.locator('[data-chat-rows]')).toContainText(
        'elicited: {"action":"accept","content":{"size":"Small","count":3}}',
      );
      await expect(line).toHaveCount(0);
      await expect(sheet).toHaveCount(0);
    });
  });
});

test('the way to the other kind: in its menu and its panel, a refusal in words', async ({
  page,
}) => {
  await onOwnSession(page, 'sdk-switch', async ({ id }) => {
    const row = page.locator(`[data-session-row="${id}"]`);
    await row.locator('[data-row-more]').click();
    const entry = page.getByRole('menuitem', { name: 'Continue in a terminal' });
    await expect(entry).toBeVisible();
    await expect(entry).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    // The server's answer is the test's own: what the route does is tested with the route.
    await page.route(`**/api/hosted-sessions/${id}/backing`, (route) =>
      route.fulfill({ status: 409, json: { error: 'A turn runs: wait for it to end.' } }),
    );
    await page.locator('[data-sdk-panel-toggle]').click();
    await page.locator('[data-sdk-in-terminal]').click();
    const line = page.locator('[data-kind-kept]');
    await expect(line).toContainText('A turn runs: wait for it to end.');
    await line.getByRole('button').click();
    await expect(line).toHaveCount(0);
  });
});
