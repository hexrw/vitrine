// The Master page against the e2e server, its model a few rules (tests/e2e/master-sdk.ts), its
// tools and acts real on the seeded store and the e2e daemon: reached from the sidebar and by G M;
// a question answered with its steps; an answer in Markdown; a start card pressed with the mouse;
// a session picked with @ by the keys and acted on at once, then put back with Undo; a session
// named in words giving a card pressed by the keys; Send as mine; a send card to two sessions
// pressed, the replies under it; a permission prompt answered by the master's card; a reload
// keeping the chat; 390 px.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  KeptDraftResponse,
} from '@shared/types';
import { CHECK_IN_TEXT } from './master-sdk.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const box = (page: Page) => page.getByRole('textbox', { name: 'Message the master' });
const chat = (page: Page) => page.getByRole('list', { name: 'Master' });

async function token(page: Page): Promise<Record<string, string>> {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  return { 'X-Vitrine-Token': token };
}

const hostedIds = async (page: Page) =>
  (
    (await (
      await page.request.get('/api/hosted-sessions', { headers: await token(page) })
    ).json()) as HostedSessionsResponse
  ).sessions.map((s) => s.id);

// Every session a test makes, by hand or by the master's own start, archived ones too, goes once
// it ends: the specs after this one (keyboard-reach, terminal) count the sessions they start.
let before = new Set<string>();
test.beforeEach(async ({ page }) => {
  before = new Set(await hostedIds(page));
  // The box's draft is the server's: what a test before this one left is not this one's.
  await page.request.put('/api/hosted-sessions/master/chat/kept-draft', {
    headers: await token(page),
    data: { page: 'spec', text: '' },
  });
});
test.afterEach(async ({ page }) => {
  const headers = await token(page);
  for (const id of await hostedIds(page)) {
    if (!before.has(id)) await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
  }
  await expect.poll(async () => (await hostedIds(page)).sort()).toEqual([...before].sort());
});

async function ask(page: Page, words: string) {
  await box(page).fill(words);
  // Send waits for words and for the last answer to end.
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(box(page)).toHaveValue('');
}

test('the master: ask, a start card, @ and an act with Undo, a card by keys, Send as mine, a reload, a phone', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/everything');
  const headers = await token(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as {
    projects: { name: string; roots: { path: string }[] }[];
  };
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const made = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Master notes', cols: 100, rows: 30 },
  });
  expect(made.status()).toBe(201);
  const notes = ((await made.json()) as HostedSessionResponse).session;
  const madeDocs = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Docs pass', cols: 100, rows: 30 },
  });
  expect(madeDocs.status()).toBe(201);

  // The sidebar's entry opens the page; G then M does too.
  await page.getByRole('link', { name: 'Master', exact: true }).click();
  await expect(page).toHaveURL(/\/master$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Master' })).toBeVisible();
  // How it writes to sessions is said in the page's menu, whatever the chat holds.
  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click();
  await expect(
    page.getByRole('menu').getByText(/writes to sessions marked as its own, never as you/),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  // The box stands at the window's foot from the start, not under the last message.
  const foot = await box(page).boundingBox();
  const tall = page.viewportSize()?.height ?? 0;
  expect(foot ? tall - foot.y - foot.height : tall).toBeLessThan(120);
  await page.goto('/everything');
  // The shortcuts' module loads after the first paint: wait until ? answers.
  const overlay = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(async () => {
    await page.keyboard.press('?');
    await expect(overlay).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press('Escape');
  await expect(overlay).toBeHidden();
  await page.keyboard.press('g');
  await page.keyboard.press('m');
  await expect(page).toHaveURL(/\/master$/);
  // Arrived at a desk, the keys are in the message box.
  await expect(box(page)).toBeFocused();

  // A question: the steps it took, then the answer.
  await ask(page, 'what is waiting on me?');
  await expect(chat(page).getByText('Nothing waits on you right now.')).toBeVisible();
  await expect(chat(page).getByText(/^Read \d+ session digests? \(waiting\)$/)).toBeVisible();

  // An answer in Markdown reads as a session's chat shows it: a heading, a list, code, a block.
  await ask(page, 'reply in markdown');
  const prose = chat(page).locator('.chat-prose').last();
  await expect(prose.getByRole('heading', { name: 'Tax in the cart' })).toBeVisible();
  await expect(prose.getByRole('listitem')).toHaveCount(2);
  await expect(prose.locator('code', { hasText: 'taxRate()' }).first()).toBeVisible();
  const block = prose.locator('[data-code-block]');
  await expect(block).toContainText('const total = subtotal * (1 + taxRate());');
  await expect(block.getByRole('button', { name: 'Copy the code' })).toHaveCount(1);

  // A new session: a card with where, what and the model; one press starts it.
  await ask(page, 'start a session in shop that adds tax');
  const start = chat(page).locator('[data-master-card="start"]');
  await expect(start).toContainText('Add tax to the cart total.');
  await expect(start).toContainText('Haiku');
  await start.getByRole('button', { name: 'Start it' }).click();
  await expect(start).toHaveAttribute('data-state', 'done');
  await expect(start.getByRole('button', { name: 'Open the new session' })).toBeVisible();
  await expect(start.getByRole('button', { name: 'Start it' })).toHaveCount(0);
  // Its button went with the press: the keys are back in the message box.
  await expect(box(page)).toBeFocused();
  // The words it starts with come first, larger than the line on where and with what.
  const size = (of: string) =>
    start.locator(of).evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
  expect(await size('[data-start-message] p')).toBeGreaterThan(await size('[data-start-line]'));

  // @ picks a session by the keys; asked with its verb, the act is done at once, with Undo.
  await box(page).focus();
  await page.keyboard.type('@Master');
  await expect(page.getByRole('option', { name: /Master notes/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('list', { name: 'Picked' })).toContainText('@Master notes');
  await page.keyboard.type('keep it awake');
  await page.keyboard.press('Enter');
  const awake = chat(page).locator('[data-master-card="keep_awake"]');
  await expect(awake).toHaveAttribute('data-state', 'done');
  await expect(awake).toContainText('Done at once: you picked it with @ and asked');
  const list = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === notes.id);
  expect((await list())?.keepAwake).toBe(true);
  await awake.getByRole('button', { name: 'Undo' }).click();
  await expect(awake).toContainText('Put back');
  await expect.poll(async () => (await list())?.keepAwake).toBe(false);

  // Named in words only: a card, pressed with the keys.
  await ask(page, 'put the notes session to sleep');
  const sleep = chat(page).locator('[data-master-card="sleep"]');
  await expect(sleep).toContainText('A card because the session was named in words');
  await sleep.getByRole('button', { name: 'Put to sleep' }).focus();
  await page.keyboard.press('Enter');
  await expect(sleep).toHaveAttribute('data-state', 'done');
  await expect.poll(async () => (await list())?.state).toBe('sleeping');
  // Pressed again (another tab's stale view): nothing more, and it says why.
  const id = await sleep.getAttribute('data-card-id');
  const again = await page.request.post(`/api/master/cards/${id}`, { headers });
  expect(again.status()).toBe(409);
  expect(((await again.json()) as { error: string }).error).toMatch(/^Already done at/);

  // Send as mine: the owner's own words, to the one picked, with no model.
  await box(page).focus();
  await page.keyboard.type('@Master');
  await page.keyboard.press('Enter');
  await page.keyboard.type('please list the files');
  await page.getByRole('button', { name: 'Send as mine to Master notes' }).click();
  await expect(chat(page).getByText('To Master notes, as yours')).toBeVisible();

  // A message to two sessions: one card, each target ticked, the exact text; one press sends to
  // both, and their replies come back under the card.
  await ask(page, 'tell both sessions to rebase on main');
  const send = chat(page).locator('[data-master-card="send"]');
  await expect(send).toContainText('Send to 2 sessions');
  await expect(send).toContainText('[Vitrine master agent, not the owner]');
  await expect(send.getByRole('checkbox', { name: 'Send to Master notes' })).toBeChecked();
  await expect(send.getByRole('checkbox', { name: 'Send to Docs pass' })).toBeChecked();
  await send.getByRole('button', { name: 'Send to 2' }).click();
  await expect(send).toHaveAttribute('data-state', 'done');
  await expect(send.locator('[data-send-target]')).toHaveText([/Sent\./, /Sent\./]);
  // A row a session: its name is the way to it, once, and nothing lists it again under the card.
  for (const title of ['Master notes', 'Docs pass']) {
    await expect(send.getByRole('link', { name: title, exact: true })).toHaveCount(1);
  }
  const replies = send.locator('[data-send-target]');
  // The e2e claude writes no reply to its transcript: the watch's note on its turn's end is what
  // comes back, under the card and not on its own.
  await expect(replies.locator('[data-master-note]').first()).toBeVisible({ timeout: 60_000 });
  // The card ends where the answers' words do, not at the column's edge.
  const measure = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.className = 'chat-measure';
    document.querySelector('ol[aria-label="Master"] > li')?.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  });
  expect((await send.boundingBox())?.width ?? 9999).toBeLessThanOrEqual(measure + 1);
  await expect(chat(page).locator(':scope > li[data-master-note]')).toHaveCount(0);

  // A permission prompt the notes session waits on: the master's card shows To do's own card
  // with its suggestion; one press answers it through the same function.
  await expect.poll(async () => (await list())?.claudeSessionId ?? null).not.toBeNull();
  const sid = (await list())?.claudeSessionId ?? '';
  const root = dirname(dirname(shop));
  const folder = join(root, 'claude', 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'));
  mkdirSync(folder, { recursive: true });
  // Without the hook secret the intake refuses (and makes the secret on first use).
  expect((await page.request.post('/api/hooks/PermissionRequest', { data: {} })).status()).toBe(
    403,
  );
  const secret = readFileSync(join(root, 'vitrine', 'hooks', 'token'), 'utf8').trim();
  const held = page.request.post('/api/hooks/PermissionRequest', {
    headers: { 'X-Vitrine-Hook': secret },
    timeout: 60_000,
    data: {
      session_id: sid,
      transcript_path: join(folder, `${sid}.jsonl`),
      cwd: shop,
      hook_event_name: 'PermissionRequest',
      permission_mode: 'default',
      tool_name: 'Bash',
      tool_input: { command: 'rm -rf build' },
    },
  });
  await expect
    .poll(async () => {
      const r = await page.request.get('/api/chat/requests', { headers });
      return ((await r.json()) as { requests: unknown[] }).requests.length;
    })
    .toBe(1);
  await ask(page, 'answer the permission prompt of the notes session');
  const answer = chat(page).locator('[data-master-card="answer_permission"]');
  await expect(answer.locator('[data-request-card="permission"]')).toContainText(
    'The master suggests: Allow once, because the build folder is made again.',
  );
  await answer.getByRole('button', { name: 'Allow once' }).last().click();
  await expect(answer).toHaveAttribute('data-state', 'done');
  const decided = (await (await held).json()) as { hookSpecificOutput: { decision: unknown } };
  expect(decided.hookSpecificOutput.decision).toEqual({ behavior: 'allow' });

  // A reload keeps the chat.
  await page.reload();
  await expect(chat(page).getByText('Nothing waits on you right now.')).toBeVisible();
  await expect(chat(page).locator('[data-master-card="start"]')).toHaveAttribute(
    'data-state',
    'done',
  );

  // What is written stays, with the session picked, after another page and back (the box's draft).
  await box(page).focus();
  await page.keyboard.type('@Master');
  await page.keyboard.press('Enter');
  await page.keyboard.type('a draft to keep');
  await page.goto('/everything');
  await page.getByRole('link', { name: 'Master', exact: true }).click();
  await expect(box(page)).toHaveValue('a draft to keep');
  await expect(page.getByRole('list', { name: 'Picked' })).toContainText('@Master notes');

  // The stop switch: off in the header (the page says so), back on from the palette by keys, to
  // what it was before (When spoken to).
  const acts = page.getByRole('switch', { name: 'Master acts' });
  await acts.click();
  await expect(acts).not.toBeChecked();
  // Under the switch in the header, and only there: the box's own line does not say it again.
  await expect(
    page.locator('header').getByRole('status').filter({ hasText: 'Master acts is off' }),
  ).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Master acts is off' })).toHaveCount(1);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog');
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.type('Master acts');
  await expect(palette.getByRole('option', { name: /Master acts/ }).first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(acts).toBeChecked();
  const after = await page.request.get('/api/master', { headers });
  expect(((await after.json()) as { acts: string }).acts).toBe('spoken');

  // On a phone: one column, the box and the chat in view, nothing wider than the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(box(page)).toBeVisible();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(390);

  expect(problems).toEqual([]);
});

test('what is written to the master follows to another device; changed there under the caret here, it is offered', async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  await page.goto('/master');
  const device = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 1440, height: 900 },
  });
  try {
    /** What the server keeps: written a moment after the last key, then told to the other pages. */
    const kept = async () => {
      const res = await page.request.get('/api/hosted-sessions/master/chat/kept-draft', {
        headers: await token(page),
      });
      return ((await res.json()) as KeptDraftResponse).draft?.text ?? '';
    };
    await box(page).fill('Begun on the Mac');
    await expect.poll(kept).toBe('Begun on the Mac');
    const other = await device.newPage();
    await other.goto('/master');
    await expect(box(other)).toHaveValue('Begun on the Mac');

    // Written on there while the caret is in the box here: this text stays, theirs is offered.
    await box(page).focus();
    await box(other).fill('Begun on the Mac, ended elsewhere');
    await expect.poll(kept).toBe('Begun on the Mac, ended elsewhere');
    const line = page.locator('[data-other-draft]');
    await expect(line).toContainText('Changed on another device.');
    await expect(box(page)).toHaveValue('Begun on the Mac');
    await line.getByRole('button', { name: 'Use that text' }).click();
    await expect(box(page)).toHaveValue('Begun on the Mac, ended elsewhere');
    await expect(line).toHaveCount(0);
  } finally {
    await device.close();
  }
});

test('Check in now posts a check-in into the chat, marked as one, with check-ins off', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/master');
  // In the page's menu: when the next is, or that they are off, and Check in now.
  const menu = page.getByRole('menu');
  const more = page.getByRole('main').getByRole('button', { name: 'More', exact: true });
  await more.click();
  await expect(menu).toContainText('Check-ins are off');
  await menu.getByRole('menuitem', { name: 'Check in now' }).click();
  // One entry marked as the check-in the owner asked for, with the fake model's text.
  const entry = chat(page).locator('[data-master-checkin="owner"]').last();
  await expect(entry).toContainText('Check-in you asked for');
  await expect(entry).toContainText(CHECK_IN_TEXT);
  await more.click();
  await expect(menu).toContainText('was sent');
  await page.keyboard.press('Escape');
});

test('Act right away: chosen in the header’s menu, a start done at once with its line and Stop and archive it', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto('/master');
  const menu = page.getByRole('button', { name: 'More', exact: true });
  await menu.click();
  await page.getByRole('menuitemcheckbox', { name: 'Act right away' }).click();
  // The first time in this browser session it asks, with the setting's own warning; Cancel leaves it off.
  const confirm = page.getByRole('alertdialog', { name: 'Turn on Act right away?' });
  await expect(confirm).toContainText('turn this on only if you read its chat');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.locator('[data-acting-right-away]')).toHaveCount(0);
  await menu.click();
  await page.getByRole('menuitemcheckbox', { name: 'Act right away' }).click();
  await confirm.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.locator('[data-acting-right-away]')).toHaveText('Acting right away');
  try {
    await ask(page, 'start a session in shop that adds tax');
    // No card to press: a done line in its place, with what was done and the first message.
    const line = chat(page)
      .locator('[data-done-line="right-away"][data-master-card="start"]')
      .last();
    await expect(line).toContainText('Started Cart tax');
    await expect(line).toContainText('Add tax to the cart total.');
    await expect(line).toContainText('Done right away');
    await expect(line.getByRole('button', { name: 'Start it' })).toHaveCount(0);
    await line.getByRole('button', { name: 'Stop and archive it' }).click();
    await expect(line).toContainText('Put back');
    await expect(line.getByRole('button', { name: 'Stop and archive it' })).toHaveCount(0);
  } finally {
    // Back to Ask with a card, as the other specs expect: turning it off never asks.
    await menu.click();
    await page.getByRole('menuitemcheckbox', { name: 'Act right away' }).click();
    await expect(page.locator('[data-acting-right-away]')).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    // On again in the same browser session: no second question.
    await menu.click();
    await page.getByRole('menuitemcheckbox', { name: 'Act right away' }).click();
    await expect(page.locator('[data-acting-right-away]')).toHaveText('Acting right away');
    await expect(confirm).toHaveCount(0);
    await menu.click();
    await page.getByRole('menuitemcheckbox', { name: 'Act right away' }).click();
    await expect(page.locator('[data-acting-right-away]')).toHaveCount(0);
  }
});

test('Send when idle: typed once the session’s turn ends, dropped when someone wrote to it first', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto('/master');
  const headers = await token(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as {
    projects: { name: string; roots: { path: string }[] }[];
  };
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  // A folder whose fake claude writes each prompt to the session's transcript, as Claude Code does:
  // what send when idle reads to see whether someone wrote first.
  const folder = join(dirname(shop), 'idle-sends');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, '.transcript'), '');
  const made = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: folder, title: 'Idle sends', cols: 100, rows: 30 },
  });
  expect(made.status()).toBe(201);
  const id = ((await made.json()) as HostedSessionResponse).session.id;
  const now = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === id);
  await expect.poll(async () => (await now())?.claudeSessionId ?? null).not.toBeNull();
  // The owner's own prompt, through the chat view's send.
  const write = async (text: string) => {
    const res = await page.request.post(`/api/hosted-sessions/${id}/chat/prompt`, {
      headers,
      data: { text },
    });
    expect(res.status()).toBe(200);
  };
  const askWhenIdle = async () => {
    await box(page).focus();
    await page.keyboard.type('@Idle');
    await expect(page.getByRole('option', { name: /Idle sends/ })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('list', { name: 'Picked' })).toContainText('@Idle sends');
    await page.keyboard.type('send it when its turn ends');
    await page.keyboard.press('Enter');
    const card = chat(page).locator('[data-master-card="send"]').last();
    await expect(card.locator('[data-pending]')).toBeVisible();
    await expect(card).toContainText('busy 1');
    return card;
  };

  // Working: it waits, and is typed by the server once the turn ends, nobody having written.
  await write('busy 12');
  await expect.poll(async () => (await now())?.status).toBe('busy');
  const typed = await askWhenIdle();
  await expect(typed).toHaveAttribute('data-state', 'done', { timeout: 40_000 });
  await expect.poll(async () => (await now())?.status, { timeout: 20_000 }).toBe('idle');

  // Working again, and the owner writes to it before the turn ends: dropped, with why.
  await write('turn 20');
  await expect.poll(async () => (await now())?.status).toBe('busy');
  const dropped = await askWhenIdle();
  await write('Also check the links');
  await expect(dropped).toHaveAttribute('data-state', 'stale', { timeout: 45_000 });
  await expect(dropped).toContainText('someone wrote to it first');
});
