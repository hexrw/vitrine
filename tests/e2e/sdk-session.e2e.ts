// A session through the Agent SDK on its page (docs/web.md, "A session's page by kind"), against
// the e2e server, whose daemon loads a fake SDK in place of the real one (tests/fake-sdk-module.ts):
// New session refused in a folder not trusted yet, in the server's words under Runs in, then
// started; its text as it comes; a permission answered on its card; a message that waits its turn
// and one sent with Send now; Interrupt; asleep, the command that goes on with it elsewhere, and
// opening it wakes nothing; its mark in the list. No terminal anywhere, and no terminal socket.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import type {
  ChatPromptRequest,
  HostedSessionCreate,
  HostedSessionResponse,
  ProjectsResponse,
  StartOptionsResponse,
} from '../../src/shared/types.ts';
import { hostedHeaders, hostedSessions } from './hosted.ts';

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
  const made = join(root, 'sdk-notes');
  mkdirSync(made, { recursive: true });
  const folder = realpathSync(made);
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
    await dialog.getByRole('textbox', { name: 'Title' }).fill(NAME);
    await dialog.getByTestId('start-options').click();
    await dialog.getByRole('combobox', { name: 'Runs in' }).click();
    await page.getByRole('option', { name: 'The Agent SDK' }).click();
    const start = dialog.getByRole('button', { name: 'Start session' });
    await start.click();
    await expect(dialog.getByTestId('start-runs-in-refused')).toContainText(
      'has not been asked to trust this folder yet',
    );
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
    await expect(now).toBeDisabled();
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

    // Its mark in the list, and Show the terminal disabled with why in its menu.
    const row = page.locator(`[data-session-row="${id}"]`);
    await expect(row.locator('[data-kind-mark]')).toHaveAttribute('aria-label', KIND);
    await row.locator('[data-row-more]').click();
    await expect(page.getByRole('menuitem', { name: /Show the terminal/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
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
    await page.waitForTimeout(1000);
    expect((await session())?.state).not.toBe('running');

    // A message does.
    await box.fill('good morning');
    await box.press('Enter');
    await expect(chat.locator('[data-chat-rows]')).toContainText('reply: good morning');
    await expect(panel.locator('[data-sdk-continue]')).toHaveCount(0);

    await expect(page.locator('[data-terminal]')).toHaveCount(0);
    expect(sockets.filter((path) => path.endsWith('/terminal'))).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    if (id) await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
    await page.request.patch('/api/settings', { data: { sdkSessions: false } });
    if (before === null) rmSync(trustFile, { force: true });
    else writeFileSync(trustFile, before);
  }
});
