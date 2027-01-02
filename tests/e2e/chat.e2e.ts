// The chat view of a hosted session against the e2e server's daemon and its fake claude
// (tests/sessions-env.ts), with the transcript and Claude Code's MessageDisplay hook played by
// the test: Chat | Terminal and its key, the terminal kept as it was under the chat; earlier
// history from the transcript; a reply streamed line by line that ends as the transcript's block,
// never twice; a prompt from the box arriving once; one sent while Claude works waiting its turn;
// Interrupt as Esc; a phone's width. Then a long conversation read back from its top: an older
// page shows the moment it comes, with the row being read kept where it was; on the session's own
// page, choosing Conversation shows it at once, its newest part only.
import { execFile } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Locator, type Page, type Response, test } from '@playwright/test';
import type {
  ChatHooksResponse,
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  InboxResponse,
  KeptDraftResponse,
  ProjectsResponse,
  SkillSource,
  SkillSummary,
  SkillsResponse,
} from '../../src/shared/types.ts';
import { asDevice, DEVICE_ORIGIN } from './device.ts';
import { SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';
import { pillOnChosen } from './segmented.ts';
import { changeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

/** The terminal's text as drawn (xterm draws spaces as no-break spaces). */
const screen = (page: Page) =>
  page.evaluate(() => {
    const rows = document.querySelector<HTMLElement>('.xterm-rows');
    // biome-ignore lint/performance/useDomNodeTextContent: the rows' line breaks come from layout
    return rows?.innerText.replace(/\u00a0/g, ' ') ?? '';
  });
const shows = (page: Page, text: string | RegExp, timeout = 15_000) =>
  expect.poll(() => screen(page), { timeout }).toMatch(text);

const T0 = Date.now();
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const line = (value: unknown) => `${JSON.stringify(value)}\n`;

/** A hosted session of the fake claude in the seeded shop folder, its transcript written here. */
async function hostedWith(
  page: Page,
  title: string,
  lines: (base: Record<string, unknown>) => string,
) {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title, cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  const claudeId = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === session.id)?.claudeSessionId ?? null;
  await expect.poll(claudeId).not.toBeNull();
  const sid = (await claudeId()) ?? '';
  const folder = join(
    dirname(dirname(shop)),
    'claude',
    'projects',
    shop.replace(/[^A-Za-z0-9-]/g, '-'),
  );
  mkdirSync(folder, { recursive: true });
  const transcript = join(folder, `${sid}.jsonl`);
  writeFileSync(
    transcript,
    lines({ sessionId: sid, cwd: shop, isSidechain: false, parentUuid: null }),
  );
  return {
    session,
    sid,
    shop,
    transcript,
    headers,
    remove: () => page.request.delete(`/api/hosted-sessions/${session.id}`, { headers }),
  };
}

/**
 * `count` commands, each with an output of `outputLines` lines, as transcript lines. Every third
 * one failed, so that no four finished ones stand in a row and fold (lib/call-fold.ts).
 */
function commands(
  base: Record<string, unknown>,
  word: string,
  count: number,
  outputLines = 18,
  failEvery = 3,
) {
  const output = Array.from({ length: outputLines }, (_, i) => `${word} line ${i}`).join('\n');
  let text = '';
  for (let n = 1; n <= count; n++) {
    const step = String(n).padStart(4, '0');
    text +=
      line({
        ...base,
        type: 'assistant',
        uuid: `${word}-a-${n}`,
        timestamp: iso(n),
        message: {
          id: `msg_${word}_${n}`,
          role: 'assistant',
          model: 'claude-haiku-5-5',
          content: [
            {
              type: 'tool_use',
              id: `toolu_${word}_${step}`,
              name: 'Bash',
              input: { command: `echo ${word}-${step} | tr a-z A-Z` },
            },
          ],
        },
      }) +
      line({
        ...base,
        type: 'user',
        uuid: `${word}-r-${n}`,
        timestamp: iso(n),
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: `toolu_${word}_${step}`,
              content: output,
              is_error: failEvery > 0 && n % failEvery === 0,
            },
          ],
        },
        toolUseResult: { stdout: output, stderr: '', interrupted: false, isImage: false },
      });
  }
  return text;
}

/** The sessions list as a person who unfolded it has it: open at every width, from the next load. */
async function listKeptOpen(page: Page) {
  const url = test.info().project.use.baseURL;
  if (!url) throw new Error('no address of the app');
  await page.context().addCookies([{ name: 'sidebar_state', value: 'true', url }]);
}

/** An entry of the menu behind the "+" beside the chat's box, by its label. */
async function fromPlus(page: Page, label: string) {
  await page.getByRole('button', { name: 'More for this message' }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${label}`) }).click();
}

/** The chat of the open session, chosen with Chat | Terminal. */
async function showChat(page: Page) {
  const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
  await expect(views.getByRole('radio', { name: 'Terminal' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await views.getByRole('radio', { name: 'Chat' }).click();
  return page.locator('[data-chat-view]');
}

/**
 * The rows just shown have their real heights: for ten frames nothing grew and the end is in view.
 * Keys that follow each other within a few milliseconds of the first drawing are no person's.
 */
async function chatAtRest(chat: Locator) {
  await chat
    .locator(':scope > div')
    .first()
    .evaluate(async (el) => {
      for (let still = 0, was = -1; still < 10; ) {
        await new Promise((done) => requestAnimationFrame(done));
        const end = el.scrollHeight - el.scrollTop - el.clientHeight < 2;
        still = end && el.scrollHeight === was ? still + 1 : 0;
        was = el.scrollHeight;
      }
    });
}

test('the chat view: switch and keys, a streamed reply, send, queue, interrupt, 390 px', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  // The seeded folders (seed.ts): <root>/work/shop, <root>/claude, <root>/vitrine.
  const root = dirname(dirname(shop));
  const claude = join(root, 'claude');
  if (!existsSync(claude)) throw new Error(`no Claude folder at ${claude}`);
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Bread', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  const hosted = async (): Promise<HostedSession | undefined> =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === session.id);
  await expect.poll(async () => (await hosted())?.claudeSessionId ?? null).not.toBeNull();
  const sid = (await hosted())?.claudeSessionId ?? '';
  const folder = join(claude, 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'));
  const transcript = join(folder, `${sid}.jsonl`);
  mkdirSync(folder, { recursive: true });
  const base = { sessionId: sid, cwd: shop, isSidechain: false, parentUuid: null };
  writeFileSync(
    transcript,
    line({
      ...base,
      type: 'user',
      uuid: 'u-1',
      timestamp: iso(0),
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content: 'What is sourdough?' },
    }) +
      line({
        ...base,
        type: 'assistant',
        uuid: 'a-1',
        timestamp: iso(1),
        message: {
          id: 'msg_1',
          role: 'assistant',
          model: 'claude-haiku-5-5',
          content: [{ type: 'text', text: 'Bread raised by **wild yeast**.' }],
        },
      }),
  );

  // The hook secret: made by the server on the first hook it hears (one without it is refused).
  const hookUrl = '/api/hooks/MessageDisplay';
  expect((await page.request.post(hookUrl, { data: {} })).status()).toBe(403);
  const secret = readFileSync(join(root, 'vitrine', 'hooks', 'token'), 'utf8').trim();
  const draw = (index: number, delta: string, final = false) =>
    page.request.post(hookUrl, {
      headers: { 'X-Vitrine-Hook': secret },
      data: {
        session_id: sid,
        transcript_path: transcript,
        cwd: shop,
        hook_event_name: 'MessageDisplay',
        turn_id: 't-1',
        message_id: 'm-1',
        index,
        final,
        delta,
      },
    });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${session.id}`);
    await shows(page, /fake claude \S+ ready/);

    // Chat | Terminal: the chat shows the transcript; the terminal stays as it was beneath.
    const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
    await views.getByRole('radio', { name: 'Chat' }).click();
    const chat = page.locator('[data-chat-view]');
    await expect(chat.getByText('What is sourdough?')).toBeVisible();
    await expect(chat.getByText('wild yeast')).toBeVisible();
    await expect(chat.locator('strong', { hasText: 'wild yeast' })).toBeVisible();
    await page.keyboard.press('t');
    await expect(views.getByRole('radio', { name: 'Terminal' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(chat).toHaveCount(0);
    await shows(page, /fake claude \S+ ready/);
    // Asked for, the terminal takes the keys: Ctrl+\ gives them back to the page before T.
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
    await page.keyboard.press('Control+\\');
    await expect(page.locator('.xterm-helper-textarea')).not.toBeFocused();
    await page.keyboard.press('t');
    await expect(views.getByRole('radio', { name: 'Chat' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // An arrow then Space at once, as on a radio group: the view switches, both ways.
    await views.getByRole('radio', { name: 'Chat' }).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    await expect(views.getByRole('radio', { name: 'Terminal' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(chat).toHaveCount(0);
    await views.getByRole('radio', { name: 'Terminal' }).focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Space');
    await expect(views.getByRole('radio', { name: 'Chat' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(chat.getByText('wild yeast')).toBeVisible();

    // The thumb lies on the chosen view, in both themes, however it was chosen: by mouse, by
    // T, after a reload straight onto it, after the sidebar folds and opens, the list resized.
    await expect.poll(() => pillOnChosen(page.locator('[data-pane-switch]'))).toBe('ok');
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await expect.poll(() => pillOnChosen(page.locator('[data-pane-switch]'))).toBe('ok');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => pillOnChosen(page.locator('[data-pane-switch]'))).toBe('ok');
    await page.reload();
    await expect(views.getByRole('radio', { name: 'Terminal' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect.poll(() => pillOnChosen(page.locator('[data-pane-switch]'))).toBe('ok');
    await views.getByRole('radio', { name: 'Terminal' }).focus();
    await page.keyboard.press('t');
    await expect.poll(() => pillOnChosen(page.locator('[data-pane-switch]'))).toBe('ok');
    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
    await expect.poll(() => pillOnChosen(page.locator('[data-pane-switch]'))).toBe('ok');
    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
    const divider = page.getByRole('separator', { name: 'Resize the sidebar' });
    await divider.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(() => pillOnChosen(page.locator('[data-pane-switch]'))).toBe('ok');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(views.getByRole('radio', { name: 'Chat' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // A reply drawn line by line, then the transcript's block: one copy, no "Writing".
    expect((await draw(0, 'Bread is old.\n\n')).status()).toBe(200);
    const live = chat.locator('[data-chat-live]');
    await expect(live).toContainText('Bread is old.');
    await expect(chat.locator('[data-chat-live="writing"]')).toBeVisible();
    await draw(1, 'It rises with yeast.\n\n');
    await expect(live).toContainText('It rises with yeast.');
    await draw(2, 'Toast is bread twice.', true);
    await expect(live).toContainText('Toast is bread twice.');
    appendFileSync(
      transcript,
      line({
        ...base,
        type: 'assistant',
        uuid: 'a-2',
        timestamp: new Date().toISOString(),
        message: {
          id: 'msg_2',
          role: 'assistant',
          model: 'claude-haiku-5-5',
          content: [
            {
              type: 'text',
              text: 'Bread is old.\n\nIt rises with yeast.\n\nToast is bread twice.',
            },
          ],
        },
      }),
    );
    await expect(live).toHaveCount(0, { timeout: 15_000 });
    await expect(chat.getByText('It rises with yeast.')).toHaveCount(1);
    await expect(chat.locator('[data-chat-text]').last()).toContainText('Toast is bread twice.');

    // A prompt from the box reaches the terminal once.
    const box = chat.getByRole('textbox', { name: 'Message Claude' });
    await box.fill('hello chat');
    await box.press('Enter');
    await expect(box).toHaveValue('');
    const said = chat.locator('[data-chat-sent]', { hasText: 'hello chat' });
    await expect(said).toBeVisible();
    // Both voices in one size, their words from one left edge, the prompt on a band of the column.
    const measured = (el: Element) => ({
      left: el.getBoundingClientRect().left,
      right: el.getBoundingClientRect().right,
      size: getComputedStyle(el).fontSize,
      line: getComputedStyle(el).lineHeight,
    });
    const bubble = await said.locator('[data-prompt-words]').evaluate(measured);
    const band = await said.evaluate((el) => {
      const rows = el.closest('[data-chat-rows]') as Element;
      return Math.abs(el.getBoundingClientRect().width - rows.getBoundingClientRect().width);
    });
    expect(band).toBeLessThanOrEqual(1);
    const prose = await chat
      .locator('[data-chat-text] .prose-report > p')
      .first()
      .evaluate(measured);
    expect(Math.abs(bubble.left - prose.left)).toBeLessThanOrEqual(1);
    expect([bubble.size, bubble.line]).toEqual(['15px', '23px']);
    expect([prose.size, prose.line]).toEqual(['15px', '23px']);
    // A reply's more button stands there too, beside its first line, not at the column's edge.
    const more = await chat
      .locator('[data-chat-rows] > li', { has: page.locator('[data-chat-text]') })
      .first()
      .locator('[data-row-more]')
      .evaluate((el) => el.getBoundingClientRect().left);
    expect(more - prose.right).toBeGreaterThanOrEqual(0);
    expect(more - prose.right).toBeLessThanOrEqual(24);
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await shows(page, 'reply: hello chat');
    expect((await screen(page)).split('reply: hello chat').length - 1).toBe(1);

    // While Claude works, a message waits its turn (as typed in the terminal), then runs. The page
    // says so from its own copy of Claude's status, which comes with the server's change event a
    // moment after the server has it: the second send waits for the page to show Claude working.
    await views.getByRole('radio', { name: 'Chat' }).click();
    await box.fill('busy 3');
    await box.press('Enter');
    const interrupt = chat.getByRole('button', { name: 'Interrupt' });
    await expect(interrupt).toBeVisible();
    await box.fill('and rye');
    await box.press('Enter');
    await expect(chat.locator('[data-chat-sent]', { hasText: 'and rye' })).toContainText(
      'Waits its turn',
    );
    // The up arrow brings an earlier prompt back.
    await box.press('ArrowUp');
    await expect(box).toHaveValue('and rye');
    await box.fill('');
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await shows(page, 'reply: and rye', 20_000);

    // Interrupt sends Esc: the turn stops as in the terminal. The page learns a moment late that the
    // turn before has ended: until then the button is that turn's, and its Esc would reach the
    // terminal between the next prompt's text and its Enter.
    await views.getByRole('radio', { name: 'Chat' }).click();
    await expect(interrupt).toHaveCount(0, { timeout: 15_000 });
    // Interrupt takes Send's place: nothing in the row moves as Claude starts. Something written
    // brings Send back, with Interrupt before it.
    const speak = chat.getByRole('button', { name: 'Speak', exact: true });
    const sendButton = chat.getByRole('button', { name: 'Send', exact: true });
    const idle = { box: await box.boundingBox(), speak: await speak.boundingBox() };
    const sendAt = await sendButton.boundingBox();
    await box.fill('work 20');
    await box.press('Enter');
    await expect(interrupt).toBeVisible({ timeout: 15_000 });
    await expect(sendButton).toHaveCount(0);
    const working = { box: await box.boundingBox(), speak: await speak.boundingBox() };
    expect([working.box?.x, working.box?.width, working.speak?.x]).toEqual([
      idle.box?.x,
      idle.box?.width,
      idle.speak?.x,
    ]);
    expect((await interrupt.boundingBox())?.x).toBe(sendAt?.x);
    await box.fill('half a thought');
    await expect(sendButton).toBeEnabled();
    await expect(interrupt).toHaveCount(1);
    await box.fill('');
    await expect(sendButton).toHaveCount(0);
    await interrupt.click();
    await expect(box).toBeFocused();
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await shows(page, 'Interrupted · What should Claude do instead?');

    // The same in the session's menus, where a mouse looks for them: the other view (T) and
    // Interrupt (Esc), in the bar's "more" menu and the row's; Interrupt only while Claude works.
    const barMore = page.locator('[data-terminal-bar]').getByRole('button', { name: /: more$/ });
    await barMore.click();
    await page.getByRole('menuitem', { name: /Show the chat/ }).click();
    await expect(views.getByRole('radio', { name: 'Chat' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await box.fill('work 20');
    await box.press('Enter');
    await expect(interrupt).toBeVisible({ timeout: 15_000 });
    const row = page.locator('li', {
      has: page.locator('[data-session-link][data-active="true"]'),
    });
    await row.hover();
    await row.getByRole('button', { name: /: more$/ }).click();
    await page.getByRole('menuitem', { name: /Interrupt/ }).click();
    await expect(interrupt).toHaveCount(0, { timeout: 15_000 });
    await barMore.click();
    await expect(page.getByRole('menuitem', { name: /Show the terminal/ })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Interrupt/ })).toHaveCount(0);
    await page.getByRole('menuitem', { name: /Show the terminal/ }).click();
    await expect(views.getByRole('radio', { name: 'Terminal' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // Asked for, the terminal has the keys; the closing menu does not take them back.
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
    // By keys alone: Enter opens the menu, the arrows reach the entry, Enter runs it. The menu
    // moves the focus a moment after each arrow (a timer of its own), later still while the page
    // is busy, so each arrow waits for the focus to move before the next is pressed.
    await barMore.focus();
    await page.keyboard.press('Enter');
    const showChat = page.getByRole('menuitem', { name: /Show the chat/ });
    await expect(showChat).toBeVisible();
    const inMenu = page.locator('[role="menuitem"]:focus');
    await expect(inMenu).toHaveCount(1);
    for (let i = 0; i < 6 && !(await showChat.evaluate((e) => e === document.activeElement)); i++) {
      const was = (await inMenu.textContent()) ?? '';
      await page.keyboard.press('ArrowDown');
      await expect(inMenu).not.toHaveText(was);
    }
    await expect(showChat).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(views.getByRole('radio', { name: 'Chat' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await views.getByRole('radio', { name: 'Terminal' }).click();

    // A phone: one view at a time, the box in reach, nothing wider than the screen.
    await page.setViewportSize({ width: 390, height: 800 });
    // Only the other view's button shows: no thumb on it.
    await expect.poll(() => pillOnChosen(page.locator('[data-pane-switch]'))).toBe('hidden');
    await views.getByRole('radio', { name: 'Chat' }).click();
    await expect.poll(() => pillOnChosen(page.locator('[data-pane-switch]'))).toBe('hidden');
    await expect(chat.getByRole('textbox', { name: 'Message Claude' })).toBeInViewport();
    await expect(chat.getByText('Toast is bread twice.')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    // The session's bar fits: nothing pushes the pane sideways.
    expect(
      await page.evaluate(() => {
        const bar = document.querySelector('[data-terminal-bar]');
        return bar ? bar.scrollWidth - bar.clientWidth : 0;
      }),
    ).toBeLessThanOrEqual(0);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
  expect(problems).toEqual([]);
});

test('a long conversation: an older page shows as it comes, the row being read stays put', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const claude = join(dirname(dirname(shop)), 'claude');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Rye', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  const claudeId = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === session.id)?.claudeSessionId ?? null;
  await expect.poll(claudeId).not.toBeNull();
  const sid = (await claudeId()) ?? '';
  const folder = join(claude, 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'));
  mkdirSync(folder, { recursive: true });
  // 300 commands, each with about 3 kB of output written twice: the first read (from 512 kB
  // before the end) holds about 70 of them, fewer than the rows drawn at first.
  const base = { sessionId: sid, cwd: shop, isSidechain: false, parentUuid: null };
  const output = Array.from({ length: 200 }, (_, i) => `output line ${i}`).join('\n');
  let text = '';
  for (let n = 1; n <= 300; n++) {
    const step = String(n).padStart(4, '0');
    text +=
      line({
        ...base,
        type: 'assistant',
        uuid: `a-${n}`,
        timestamp: iso(n),
        message: {
          id: `msg_${n}`,
          role: 'assistant',
          model: 'claude-haiku-5-5',
          content: [
            {
              type: 'tool_use',
              id: `toolu_${step}`,
              name: 'Bash',
              input: { command: `echo step-${step}` },
            },
          ],
        },
      }) +
      line({
        ...base,
        type: 'user',
        uuid: `r-${n}`,
        timestamp: iso(n),
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: `toolu_${step}`,
              content: output,
              // Every third one failed: no four finished ones in a row, which would fold.
              is_error: n % 3 === 0,
            },
          ],
        },
        toolUseResult: { stdout: output, stderr: '', interrupted: false, isImage: false },
      });
  }
  const transcript = join(folder, `${sid}.jsonl`);
  writeFileSync(transcript, text);

  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/sessions/${session.id}`);
    // The seed's default view, once the settings are in; then the chat.
    const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
    await expect(views.getByRole('radio', { name: 'Terminal' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await views.getByRole('radio', { name: 'Chat' }).click();
    const chat = page.locator('[data-chat-view]');
    await expect(chat.getByText('echo step-0300')).toBeVisible();
    const rows = chat.locator('[data-chat-rows] > li');
    // Every row held is drawn: the next ones must come from an older page.
    const drawn = await rows.count();
    expect(drawn).toBeLessThan(80);
    // The person scrolls to the first row drawn: its place, read before anything older comes.
    const before = await chat
      .locator(':scope > div')
      .first()
      .evaluate((box) => {
        box.scrollTop = 0;
        // A person's own scroll is told of in the frame that makes it. This one would be a frame
        // later, and a redraw in between puts the view back at the end, which is still followed.
        box.dispatchEvent(new Event('scroll'));
        const row = box.querySelector('[data-chat-rows] > li');
        return {
          text: row?.textContent ?? '',
          top: (row?.getBoundingClientRect().top ?? 0) - box.getBoundingClientRect().top,
        };
      });
    const first = Number(/step-(\d{4})/.exec(before.text)?.[1] ?? 0);
    expect(first).toBeGreaterThan(1);
    // The older page shows without another scroll, and the row being read has not moved.
    const earlier = `echo step-${String(first - 1).padStart(4, '0')}`;
    await expect(chat.getByText(earlier, { exact: true })).toBeAttached({ timeout: 10_000 });
    await expect(chat.getByRole('status')).toHaveCount(0);
    expect(await rows.count()).toBeGreaterThan(drawn);
    const row = chat.locator('[data-chat-rows] > li', { hasText: before.text });
    const moved = () =>
      row.evaluate((el, top) => {
        const box = el.closest('[data-chat-view] > div');
        return Math.abs(
          el.getBoundingClientRect().top - (box?.getBoundingClientRect().top ?? 0) - top,
        );
      }, before.top);
    expect(await moved()).toBeLessThanOrEqual(1);
    // It stays there as the rows above are drawn at their real height.
    await page.waitForTimeout(500);
    expect(await moved()).toBeLessThanOrEqual(1);

    // The session's own page: choosing Conversation asks for it at once, before the chat's code has
    // come, and only for its newest part (one read, no older page). Until then nothing is read.
    const asked: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/conversation?')) asked.push(new URL(r.url()).search);
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const code = /\/assets\/chat-view-[^/]+\.js$/;
    await page.route(code, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`/s/${sid}`);
    await expect(page.locator('[data-overview-index]')).toBeVisible();
    expect(asked).toEqual([]);
    await showEntry(page, 'Conversation');
    const section = page.getByRole('region', { name: 'Conversation' });
    await expect.poll(() => asked.filter((q) => q.includes('after=0')).length).toBe(1);
    release();
    await expect(section.getByText('echo step-0300')).toBeVisible();
    expect(asked.filter((q) => q.includes('after=0'))).toHaveLength(1);
    expect(asked.filter((q) => q.includes('before='))).toEqual([]);
    await page.unroute(code);
    // By its address too; there is nothing to press first.
    await page.goto('/sessions');
    await page.goto(`/s/${sid}#conversation`);
    await expect(section.getByText('echo step-0300')).toBeVisible();
    await expect(section.getByRole('button', { name: /^(Show|Hide)$/ })).toHaveCount(0);

    // A look at a busy page: six change events for another session while this one's transcript
    // grows. The board, this session and its activity are asked again at most once in that time,
    // not on every event; unchanged answers come back empty (304).
    const seen: { path: string; status: number }[] = [];
    const track = (r: Response) => {
      const path = new URL(r.url()).pathname;
      if (path.startsWith('/api/')) seen.push({ path, status: r.status() });
    };
    await page.waitForTimeout(500);
    page.on('response', track);
    for (let i = 0; i < 6; i++) {
      const sent = await page.request.post('/api/inbox', {
        data: { title: `Oven ${i}`, kind: 'done', key: 'oven-e2e', session: SESSIONS.search.id },
      });
      expect(sent.ok()).toBe(true);
      appendFileSync(
        transcript,
        line({
          ...base,
          type: 'user',
          uuid: `g-${i}`,
          timestamp: iso(400 + i),
          message: { role: 'user', content: `more ${i}` },
        }),
      );
      await page.waitForTimeout(500);
    }
    page.off('response', track);
    const times = (path: string) => seen.filter((r) => r.path === path).length;
    expect(times('/api/sessions'), JSON.stringify(seen)).toBeLessThanOrEqual(1);
    expect(times(`/api/sessions/${sid}`)).toBeLessThanOrEqual(1);
    expect(times(`/api/sessions/${sid}/activity`)).toBeLessThanOrEqual(1);
    expect(seen.filter((r) => r.status === 304).length).toBeGreaterThan(0);
    // The notifications go again, so later specs find the Inbox as they left it.
    const list = (await (await page.request.get('/api/inbox')).json()) as InboxResponse;
    const ids = list.notifications.filter((n) => /^Oven \d$/.test(n.title)).map((n) => n.id);
    await page.request.post('/api/inbox/read', { data: { ids, read: true } });
    await page.request.post('/api/inbox/dismiss', { data: { ids } });
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
  expect(problems).toEqual([]);
});

test('code in the chat: colours by language, Copy by mouse and keys, markup kept as text, the width setting', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const claude = join(dirname(dirname(shop)), 'claude');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Crumb', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  const claudeId = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === session.id)?.claudeSessionId ?? null;
  await expect.poll(claudeId).not.toBeNull();
  const sid = (await claudeId()) ?? '';
  const folder = join(claude, 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'));
  mkdirSync(folder, { recursive: true });
  const base = { sessionId: sid, cwd: shop, isSidechain: false, parentUuid: null };
  // A command and an output carrying markup, fences in three languages (one unknown), a long line.
  // Two lines: a command its row says whole has no block of its own.
  const command = 'cd /tmp/shop && grep -n "rye" bread.txt | head -3\necho "the end"';
  const output = `1:<img src=x onerror="window.__xss=1">rye\n2:${'w'.repeat(400)}`;
  const reply = [
    'The loader:',
    '',
    '```ts',
    'const greeting: string = "<script>window.__xss=2</script>";',
    'export function load(n: number) {',
    '  return n * 2; // twice',
    '}',
    '```',
    '',
    '```brainfuck',
    '++++[>++<-]>.',
    '```',
  ].join('\n');
  writeFileSync(
    join(folder, `${sid}.jsonl`),
    line({
      ...base,
      type: 'user',
      uuid: 'c-1',
      timestamp: iso(0),
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content: 'Find the rye.' },
    }) +
      line({
        ...base,
        type: 'assistant',
        uuid: 'c-2',
        timestamp: iso(1),
        message: {
          id: 'msg_c2',
          role: 'assistant',
          model: 'claude-haiku-5-5',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_c1',
              name: 'Bash',
              input: { command, description: 'Find rye' },
            },
          ],
        },
      }) +
      line({
        ...base,
        type: 'user',
        uuid: 'c-3',
        timestamp: iso(2),
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_c1', content: output }],
        },
        toolUseResult: { stdout: output, stderr: '', interrupted: false, isImage: false },
      }) +
      line({
        ...base,
        type: 'assistant',
        uuid: 'c-4',
        timestamp: iso(3),
        message: {
          id: 'msg_c4',
          role: 'assistant',
          model: 'claude-haiku-5-5',
          content: [{ type: 'text', text: reply }],
        },
      }),
  );
  const xss = () => page.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? null);

  // The colours wait (the worker's script held back): the block shows plain first.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const worker = /\/assets\/code-colours\.worker-[^/]+\.js$/;
  await page.route(worker, async (route) => {
    await held;
    await route.continue();
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${session.id}`);
    const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
    await views.getByRole('radio', { name: 'Chat' }).click();
    const chat = page.locator('[data-chat-view]');
    const row = chat.getByRole('button', { name: /^Show details: Ran cd \/tmp\/shop/ });
    await row.click();
    const commandBlock = chat.locator('[data-code-block]', { hasText: 'grep -n' }).first();
    await expect(commandBlock).toBeVisible();
    await expect(commandBlock).toHaveAttribute('data-language', 'shellscript');
    await expect(commandBlock).not.toHaveAttribute('data-coloured');
    const plain = (await commandBlock.boundingBox())?.height ?? 0;
    release();
    // Colours come without moving anything: the block keeps its height to the pixel.
    await expect(commandBlock).toHaveAttribute('data-coloured', '', { timeout: 15_000 });
    expect(Math.abs(((await commandBlock.boundingBox())?.height ?? 0) - plain)).toBeLessThanOrEqual(
      1,
    );
    const colourOf = (selector: string) =>
      commandBlock
        .locator(selector)
        .first()
        .evaluate((el) => getComputedStyle(el).color);
    const pipe = await colourOf('.tok-keyword');
    const quoted = await colourOf('.tok-string');
    const ink = await commandBlock.locator('pre').evaluate((el) => getComputedStyle(el).color);
    expect(pipe).not.toBe(quoted);
    expect(pipe).not.toBe(ink);
    await expect(commandBlock.locator('code')).toHaveText(command);

    // Copy: by Tab from the call's row, named for a screen reader, the exact text, "Copied".
    await row.focus();
    await page.keyboard.press('Tab');
    const copy = commandBlock.getByRole('button', { name: 'Copy the command' });
    await expect(copy).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(copy).toContainText('Copied');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(command);
    // Beside the block's name, above the code: it covers no line of it.
    const button = await copy.boundingBox();
    const code = await commandBlock.locator('pre').boundingBox();
    expect((button?.y ?? 0) + (button?.height ?? 0)).toBeLessThanOrEqual((code?.y ?? 0) + 1);
    // By mouse, the output's own.
    const outputBlock = chat.locator('[data-code-block]', { hasText: 'onerror' }).first();
    await outputBlock.hover();
    await outputBlock.getByRole('button', { name: 'Copy the output' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(output);

    // Markup in a transcript stays text: in an output, in a fence; nothing ran.
    await expect(outputBlock.locator('code')).toContainText('<img src=x onerror="window.__xss=1">');
    await expect(chat.locator('img[src="x"]')).toHaveCount(0);
    const fence = chat.locator('[data-code-block]', { hasText: 'greeting' }).first();
    await expect(fence).toHaveAttribute('data-language', 'typescript');
    await expect(fence).toHaveAttribute('data-coloured', '', { timeout: 15_000 });
    await expect(fence.locator('code')).toContainText('"<script>window.__xss=2</script>"');
    await expect(chat.locator('[data-chat-rows] script')).toHaveCount(0);
    // An unknown language: plain, named as written, still copied.
    const unknown = chat.locator('[data-code-block]', { hasText: '++++' }).first();
    await expect(unknown).not.toHaveAttribute('data-language');
    await expect(unknown.locator('figcaption')).toContainText('brainfuck');
    expect(await xss()).toBeNull();

    // A long line scrolls inside its block, never the page.
    const scroll = outputBlock.locator('.code-scroll');
    expect(await scroll.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    const pageScroll = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await pageScroll()).toBeLessThanOrEqual(0);

    // Chat width (Settings, Appearance): the column follows it; the prose keeps its measure.
    await page.setViewportSize({ width: 1920, height: 1080 });
    const column = () =>
      chat
        .locator('[data-chat-rows]')
        .evaluate((el) => Math.round(el.getBoundingClientRect().width));
    const set = (chatWidth: string) => page.request.patch('/api/settings', { data: { chatWidth } });
    // Changed outside the page: it asks for such changes at most every 10 s (lib/change-rounds.ts),
    // and what the session's start wrote may have taken the round just before.
    const round = { timeout: 15_000 };
    expect((await set('narrow')).ok()).toBe(true);
    await expect.poll(column, round).toBe(660);
    expect((await set('wide')).ok()).toBe(true);
    await expect.poll(column, round).toBe(820);
    // In the middle of its pane, its edges the message box's.
    const edges = await chat.evaluate((el) => {
      const at = (selector: string) => {
        const { left, right } = (el.querySelector(selector) as Element).getBoundingClientRect();
        return { left, right };
      };
      const pane = el.getBoundingClientRect();
      const rows = at('[data-chat-rows]');
      return {
        off: Math.abs((rows.left + rows.right) / 2 - (pane.left + pane.right) / 2),
        box: Math.abs(at('[data-prompt-box]').left - rows.left),
      };
    });
    expect(edges.off).toBeLessThanOrEqual(4);
    expect(edges.box).toBeLessThanOrEqual(1);
    const wide = await column();
    expect((await set('full')).ok()).toBe(true);
    await expect.poll(column, round).toBeGreaterThan(wide);
    const prose = await chat
      .locator('[data-chat-text] .prose-report > p')
      .first()
      .evaluate((el) => el.getBoundingClientRect().width);
    expect(prose).toBeLessThanOrEqual(660);
    expect(await pageScroll()).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await pageScroll()).toBeLessThanOrEqual(0);
  } finally {
    await page.request.post('/api/settings/reset', { data: { keys: ['chatWidth'] } });
    await page.unroute(worker);
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
  expect(problems).toEqual([]);
});

test('opening a call at the end keeps its row where it was; Copy reply says when there is none', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Spelt', (base) => commands(base, 'spelt', 40));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    await expect(chat.getByText('echo spelt-0040 | tr a-z A-Z')).toBeVisible();
    const box = chat.locator(':scope > div').first();
    // Rows just shown take their real height once drawn, and the view follows its end until then.
    const still = () =>
      box.evaluate((el) => {
        const at = () => `${el.scrollTop} of ${el.scrollHeight}`;
        const was = at();
        return new Promise<boolean>((done) => setTimeout(() => done(at() === was), 300));
      });
    await expect.poll(still).toBe(true);
    // At the end: a call whose row is in the top third of the view.
    const id = await box.evaluate((el) => {
      const view = el.getBoundingClientRect();
      // One that failed stands open already.
      const rows = [...el.querySelectorAll('[data-chat-call]')].flatMap((call) => {
        // The call's own line, not "Show all" under the output of one that failed.
        const line = call.querySelector('button[aria-expanded]');
        return line?.getAttribute('aria-expanded') === 'false' ? [line] : [];
      });
      const row = rows.find((b) => {
        const top = b.getBoundingClientRect().top - view.top;
        return top > 40 && top < view.height / 3;
      });
      return row?.closest('[data-chat-call]')?.getAttribute('data-chat-call') ?? null;
    });
    expect(id).not.toBeNull();
    const row = chat.locator(`[data-chat-call="${id}"] button[aria-expanded]`).first();
    const top = () =>
      row.evaluate((el) => {
        const view = el.closest('[data-chat-view] > div')?.getBoundingClientRect().top ?? 0;
        return el.getBoundingClientRect().top - view;
      });
    const before = await top();
    await row.click();
    const opened = chat.locator(`[data-chat-call="${id}"] [data-code-block]`);
    // The output alone: the row says the whole command, and has its Copy beside it.
    await expect(opened).toHaveCount(1);
    await expect(
      chat.locator(`[data-chat-call="${id}"]`).getByRole('button', { name: 'Copy the command' }),
    ).toBeVisible();
    // The row clicked has not moved, and what it opened shows under it, in view.
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
    await page.waitForTimeout(400);
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
    await expect(opened.last()).toBeInViewport();
    // The end is out of view now: the way back to it shows, above the middle of the box.
    const back = chat.getByRole('button', { name: 'Jump to the end' }).filter({ visible: true });
    await expect(back).toBeVisible();
    const middle = async (l: typeof back) => {
      const at = await l.boundingBox();
      return (at?.x ?? 0) + (at?.width ?? 0) / 2;
    };
    // With the ways to the prompts beside it.
    const jumps = chat.locator('[data-chat-jumps]');
    await expect(jumps.getByRole('button')).toHaveCount(3);
    expect(Math.abs((await middle(jumps)) - (await middle(chat)))).toBeLessThanOrEqual(2);
    // By keys: closing it with Enter leaves the row where it is too.
    await row.focus();
    const focusedTop = await top();
    await page.keyboard.press('Enter');
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(Math.abs((await top()) - focusedTop)).toBeLessThanOrEqual(1);

    // The last reply from the bar's menu, in the chat, with no reply yet: said where it can be seen.
    await page
      .locator('[data-terminal-bar]')
      .getByRole('button', { name: /: more$/ })
      .click();
    await page.getByRole('menuitem', { name: 'Copy', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Last reply(?! as)/ }).click();
    await expect(
      page.locator('[data-sonner-toast]').filter({ hasText: 'No reply to copy yet' }),
    ).toBeVisible();
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

/** A conversation with a call whose result is JSON on one line and an edit, after `count` commands. */
function reading(base: Record<string, unknown>, word: string, count: number) {
  const json = JSON.stringify({
    id: 7,
    name: 'Rye',
    tags: ['sour', 'dark'],
    owner: { name: 'Ada' },
  });
  const at = 1000;
  return (
    commands(base, word, count) +
    line({
      ...base,
      type: 'assistant',
      uuid: `${word}-j1`,
      timestamp: iso(at),
      message: {
        id: `msg_${word}_j`,
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [
          {
            type: 'tool_use',
            id: `toolu_${word}_json`,
            name: 'mcp__shop__get_item',
            input: { id: 7 },
          },
        ],
      },
    }) +
    line({
      ...base,
      type: 'user',
      uuid: `${word}-j2`,
      timestamp: iso(at + 1),
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: `toolu_${word}_json`, content: json }],
      },
      toolUseResult: json,
    }) +
    line({
      ...base,
      type: 'assistant',
      uuid: `${word}-e1`,
      timestamp: iso(at + 2),
      message: {
        id: `msg_${word}_e`,
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [
          {
            type: 'tool_use',
            id: `toolu_${word}_edit`,
            name: 'Edit',
            input: {
              file_path: 'src/cart.ts',
              old_string: 'return a + b;',
              new_string: 'return sum(a, b);',
            },
          },
        ],
      },
    }) +
    line({
      ...base,
      type: 'user',
      uuid: `${word}-e2`,
      timestamp: iso(at + 3),
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: `toolu_${word}_edit`, content: 'Updated.' }],
      },
      toolUseResult: {
        filePath: 'src/cart.ts',
        structuredPatch: [
          {
            oldStart: 10,
            oldLines: 3,
            newStart: 10,
            newLines: 3,
            lines: [
              ' export function add(a: number, b: number) {',
              '-  return a + b;',
              '+  return sum(a, b);',
              ' }',
            ],
          },
        ],
      },
    })
  );
}

/** Where the focus is: a row of the chat (its place, and the control inside it), else its name. */
const focusAt = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    const row = at?.closest('[data-chat-rows] > li > article');
    if (row) {
      const rows = [...document.querySelectorAll('[data-chat-rows] > li > article')];
      return { row: rows.indexOf(row) + 1, of: rows.length, inside: at !== row };
    }
    return {
      name: at?.getAttribute('aria-label') ?? at?.textContent?.trim() ?? '',
      box: at?.hasAttribute('data-chat-input') ?? false,
    };
  });

test('keys: Tab lands on the newest row, the arrows move between rows, a skip link reaches the box', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Emmer', (base) => commands(base, 'emmer', 30));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    await expect(chat.getByText('echo emmer-0030 | tr a-z A-Z')).toBeVisible();
    await chatAtRest(chat);
    // From the switch just used: the bar's last buttons, then the newest row, not 80 rows up.
    let presses = 0;
    let at = await focusAt(page);
    while (!('row' in at) && presses < 8) {
      await page.keyboard.press('Tab');
      presses++;
      at = await focusAt(page);
    }
    expect(at).toMatchObject({ inside: false });
    expect('row' in at && at.row === at.of).toBe(true);
    expect(presses).toBeLessThanOrEqual(4);
    // The arrows move between rows; Home and End reach the first and the newest drawn.
    await page.keyboard.press('ArrowUp');
    expect(await focusAt(page)).toMatchObject({
      row: (at as { of: number }).of - 1,
      inside: false,
    });
    await page.keyboard.press('End');
    // Tab walks the row's own controls, then leaves for the box, whose buttons come after its text:
    // the rows are one stop.
    // The newest call failed, so the end of its output stands open with its own two buttons.
    const stops: (string | null)[] = [];
    do {
      await page.keyboard.press('Tab');
      stops.push(
        await page.evaluate(() => {
          const at = document.activeElement;
          return at?.getAttribute('aria-label') ?? at?.textContent ?? null;
        }),
      );
    } while (!(await focusAt(page)).box && stops.length < 8);
    expect(stops).toEqual([
      'Show details: Ran echo emmer-0030 | tr a-z A-Z',
      'Show all 18 lines',
      'Copy the output',
      'Message Claude',
    ]);
    // Shift+Tab from the box comes back into the rows at the row read last.
    await page.keyboard.press('Shift+Tab');
    expect(await focusAt(page)).toMatchObject({ of: (at as { of: number }).of });
    // A first stop of the page: Skip to the message box.
    await page.goto(`/sessions/${hosted.session.id}`);
    await expect(chat.getByText('echo emmer-0030 | tr a-z A-Z')).toBeVisible();
    const skip = page.getByRole('button', { name: 'Skip to the message box' });
    await skip.focus();
    await page.keyboard.press('Enter');
    await expect(chat.locator('[data-chat-input]')).toBeFocused();
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('[ and ] go from prompt to prompt, and past the last one to the end', async ({ page }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const asks = ['Mix the dough', 'Shape the loaf', 'Bake it'];
  const hosted = await hostedWith(page, 'Teff', (base) =>
    asks
      .map(
        (ask, i) =>
          line({
            ...base,
            type: 'user',
            uuid: `teff-ask-${i}`,
            timestamp: iso(i * 100),
            message: { role: 'user', content: ask },
          }) + commands(base, `teff${i}`, 40),
      )
      .join(''),
  );
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    await expect(chat.getByText('echo teff2-0040 | tr a-z A-Z')).toBeVisible();
    const at = (ask: string) =>
      chat.locator('[data-chat-rows] > li > article', {
        has: page.locator('[data-chat-prompt]', { hasText: ask }),
      });
    // In the box the keys write: from the page they step.
    await page.keyboard.press('Escape');
    await page.keyboard.press('[');
    await expect(at('Bake it')).toBeFocused();
    await expect(at('Bake it')).toBeInViewport();
    await page.keyboard.press('[');
    await expect(at('Shape the loaf')).toBeFocused();
    await page.keyboard.press(']');
    await expect(at('Bake it')).toBeFocused();
    // The buttons over the box do the same; past the last prompt, the end.
    await chat.getByRole('button', { name: 'Previous prompt' }).click();
    await expect(at('Shape the loaf')).toBeFocused();
    await page.keyboard.press(']');
    await page.keyboard.press(']');
    await expect(chat.getByText('echo teff2-0040 | tr a-z A-Z')).toBeInViewport();
    await expect(chat.locator('[data-chat-jumps]')).toHaveCount(0);
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('finished calls in a row are one line that opens in place, and find opens it at a call', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Durum', (base) => commands(base, 'durum', 24, 18, 0));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const calls = chat.locator('[data-chat-call]');
    const fold = chat.locator('[data-chat-fold="24"]');
    const line = fold.getByRole('button', { name: '24 calls: 24 commands' });
    await expect(line).toHaveAttribute('aria-expanded', 'false');
    await expect(calls).toHaveCount(0);
    expect(Math.abs(((await fold.boundingBox())?.height ?? 99) - 24)).toBeLessThanOrEqual(1);
    // It opens in place, by mouse and by keys, and closes again.
    await line.click();
    await expect(calls).toHaveCount(24);
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    await expect(line).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(calls).toHaveCount(0);
    await expect(line).toBeFocused();
    // Find reaches a call inside it: the line opens, and the call has the focus.
    await page.getByRole('button', { name: 'Find in the conversation' }).click();
    await chat.getByRole('textbox', { name: 'Find in the conversation' }).fill('durum-0007');
    await page.keyboard.press('Enter');
    const results = chat.getByRole('list', { name: 'Found' });
    await results.getByRole('button').filter({ hasText: 'durum-0007' }).first().click();
    const found = chat.locator('[data-chat-rows] > li', { hasText: 'echo durum-0007' });
    await expect(found.locator(':scope > article')).toBeFocused();
    await expect(found).toBeInViewport();
    // Nothing of it is kept across a reload.
    await page.reload();
    await expect(line).toHaveAttribute('aria-expanded', 'false');
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('room: hiding the sidebar gives the chat the pane at 1440, by the bar, the menu, L and the key', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Einkorn', (base) => commands(base, 'einkorn', 10));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    await expect(chat.getByText('echo einkorn-0010 | tr a-z A-Z')).toBeVisible();
    const column = () =>
      chat
        .locator('[data-chat-rows]')
        .evaluate((el) => Math.round(el.getBoundingClientRect().width));
    const list = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    await expect(list).toBeVisible();
    const beside = await column();
    const pane = () =>
      page
        .locator('[data-terminal-bar]')
        .evaluate((el) => Math.round(el.getBoundingClientRect().width));
    const paneBeside = await pane();
    // The page bar's button folds the sidebar, the list with it, to its strip of icons: the pane
    // takes the room; the chat keeps at least its width (beside the column it may already reach
    // its own limit).
    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
    await expect(list).toBeHidden();
    await expect.poll(pane).toBeGreaterThan(paneBeside + 200);
    expect(await column()).toBeGreaterThanOrEqual(beside);
    // L brings it back, as ⌘B does, and the bar's menu has it too.
    await page.keyboard.press('l');
    await expect(list).toBeVisible();
    await expect.poll(column).toBe(beside);
    await page
      .locator('[data-terminal-bar]')
      .getByRole('button', { name: 'Einkorn: more' })
      .click();
    await page.getByRole('menuitem', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: /Hide the sidebar/ }).click();
    await expect(list).toBeHidden();
    // Kept in this browser.
    await page.reload();
    await expect(page.getByRole('link', { name: 'Inbox' })).toBeVisible();
    await expect(list).toBeHidden();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+b' : 'Control+b');
    await expect(list).toBeVisible();
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('a row stays under the pointer while it is pressed, whatever comes below it', async ({
  page,
}) => {
  const hosted = await hostedWith(page, 'Spelt', (base) => reading(base, 'spelt', 30));
  try {
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const diff = chat.locator('[data-diff] .tok-keyword').first();
    await expect(diff).toBeVisible({ timeout: 15_000 });
    const scroller = chat.locator(':scope > div').first();
    const fromEnd = () =>
      scroller.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
    const row = chat.getByRole('button', { name: 'Show details: shop: get item' });
    /** Presses the row and lets more come below it, as an answer being written does. */
    const pressWhileMoreComes = async (px: number) => {
      const at = await row.boundingBox();
      if (!at) throw new Error('the row has no place');
      await page.mouse.move(at.x + 40, at.y + at.height / 2);
      await page.mouse.down();
      await chat.evaluate(async (el, more) => {
        const last = el.querySelector<HTMLElement>('[data-chat-rows] > li:last-child');
        if (last) last.style.paddingBottom = `${more}px`;
        for (let n = 0; n < 3; n++) await new Promise((done) => requestAnimationFrame(done));
      }, px);
      expect(Math.abs(((await row.boundingBox())?.y ?? 0) - at.y)).toBeLessThan(2);
    };
    await expect.poll(fromEnd).toBeLessThan(2);

    // Let go elsewhere: nothing opens, and the end is followed again.
    await pressWhileMoreComes(120);
    await page.mouse.move(700, 300);
    await page.mouse.up();
    await expect.poll(fromEnd).toBeLessThan(2);
    await expect(row).toHaveAttribute('aria-expanded', 'false');

    await pressWhileMoreComes(240);
    await page.mouse.up();
    await expect(row).toHaveAttribute('aria-expanded', 'true');
  } finally {
    await hosted.remove();
  }
});

test('reading: a call shows it opens, JSON laid out, a diff with Copy in the code colours, the way to the end at 390, an empty chat says where to write', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Kamut', (base) => reading(base, 'kamut', 30));
  const empty = await hostedWith(page, 'Fresh', () => '');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const row = chat.getByRole('button', { name: 'Show details: shop: get item' });
    // That a call opens shows at rest: its chevron, and the pointer.
    const mark = row.locator('[data-call-opens]');
    await expect(mark).toBeVisible();
    expect(await mark.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    expect(await row.evaluate((el) => getComputedStyle(el).cursor)).toBe('pointer');
    // JSON on one line is laid out.
    await row.click();
    const json = chat.locator('[data-chat-call="toolu_kamut_json"] [data-code-block]', {
      hasText: 'Ada',
    });
    await expect(json).toHaveAttribute('data-language', 'json');
    expect(await json.locator('code').evaluate((el) => el.textContent)).toContain(
      '"owner": {\n    "name": "Ada"\n  }',
    );
    // An edit's diff stands open: Copy in its corner, one column of numbers, the code theme's
    // colours.
    const edited = chat.getByRole('button', { name: /^Show details: Edited/ });
    await expect(edited).toHaveAttribute('aria-expanded', 'true');
    const diff = chat.locator('[data-diff]');
    await expect(diff.locator('.tok-keyword').first()).toBeVisible({ timeout: 15_000 });
    const keyword = await diff.evaluate((el) => {
      const probe = document.createElement('span');
      probe.className = 'tok-keyword';
      el.append(probe);
      const want = getComputedStyle(probe).color;
      probe.remove();
      return {
        want,
        got: getComputedStyle(el.querySelector('.diff-line .tok-keyword') as Element).color,
      };
    });
    expect(keyword.got).toBe(keyword.want);
    await diff.hover();
    await diff.getByRole('button', { name: 'Copy the changes' }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toContain('+  return sum(a, b);');

    // 390 px, scrolled up: the way to the end sits beside the box, over no text.
    await page.setViewportSize({ width: 390, height: 844 });
    // The pane is drawn again for a phone: once its rows are in, scrolled to the top.
    await expect(chat.locator('[data-chat-rows] > li').first()).toBeVisible();
    const scroller = chat.locator(':scope > div').first();
    const jump = chat.getByRole('button', { name: 'Jump to the end' });
    await expect
      .poll(async () => {
        await scroller.evaluate((el) => {
          el.scrollTop = 0;
        });
        return jump.count();
      })
      .toBe(1);
    await expect(jump).toBeVisible();
    const button = await jump.boundingBox();
    const view = await scroller.boundingBox();
    expect((button?.y ?? 0) + 1).toBeGreaterThanOrEqual((view?.y ?? 0) + (view?.height ?? 0));
    await jump.click();
    await expect(jump).toHaveCount(0);

    // A new session's chat, nothing written yet: where to write.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${empty.session.id}`);
    await expect(page.locator('[data-chat-view]')).toContainText(
      'Write to Claude in the box below',
    );
  } finally {
    await hosted.remove();
    await empty.remove();
  }
  expect(problems).toEqual([]);
});

test('a folder Claude Code asks to trust: the chat says so with the way to the terminal, its box off until it is answered there', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const parcels = join(dirname(shop), 'parcels');
  mkdirSync(parcels, { recursive: true });
  writeFileSync(join(parcels, '.untrusted'), '');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: parcels, title: 'Parcel labels', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  try {
    await page.goto(`/sessions/${session.id}?pane=chat`);
    const chat = page.locator('[data-chat-view]');
    const note = chat.getByRole('region', {
      name: 'Claude Code asks whether to trust this folder',
    });
    await expect(note).toContainText('You answer it in the terminal', { timeout: 15_000 });
    await expect(chat).not.toContainText('No transcript yet');
    const box = chat.getByRole('textbox', { name: 'Message Claude' });
    await expect(box).toBeDisabled();
    await expect(chat).toContainText('answer it in the terminal first');

    // The button is the switch's Terminal; the answer is given there, by the owner.
    await note.getByRole('button', { name: 'Show the terminal' }).click();
    await shows(page, /Trust this folder\?/);
    // The terminal has the keys at once, with no click in it.
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await shows(page, /❯ Yes, I trust this folder/);
    await page.keyboard.press('Enter');
    await shows(page, /fake claude \S+ ready/);
    await showChat(page);
    await expect(chat.locator('[data-chat-trust]')).toHaveCount(0);
    await expect(box).toBeEnabled();
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
    rmSync(parcels, { recursive: true, force: true });
  }
});

test('find in the conversation: past the rows drawn, by the bar and by keys, shown there or around it', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  // 300 commands: the first ones lie before what the first read holds.
  const hosted = await hostedWith(page, 'Barley', (base) => commands(base, 'barley', 300, 200));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    await expect(chat.getByText('echo barley-0300 | tr a-z A-Z')).toBeVisible();
    // By mouse: the bar's button opens the field.
    await page.getByRole('button', { name: 'Find in the conversation' }).click();
    const field = chat.getByRole('textbox', { name: 'Find in the conversation' });
    await expect(field).toBeFocused();
    // A command far back, never drawn: found, and opened here with what came before it.
    await field.fill('barley-0002');
    await page.keyboard.press('Enter');
    const results = chat.getByRole('list', { name: 'Found' });
    const far = results.getByRole('button').filter({ hasText: 'barley-0002' }).first();
    await expect(far).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(far).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(results.locator('[data-found-item]')).toContainText('echo barley-0002');
    // A recent one: shown in the conversation itself, in view, with the focus.
    await field.fill('barley-0299');
    await page.keyboard.press('Enter');
    await results.getByRole('button').filter({ hasText: 'barley-0299' }).first().click();
    const row = chat.locator('[data-chat-rows] > li', { hasText: 'echo barley-0299' });
    await expect(row.locator(':scope > article')).toBeFocused();
    await expect(row).toBeInViewport();
    // Esc closes; by keys alone: S on the page, ⌘F or Ctrl+F inside the chat.
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
    await page.keyboard.press('s');
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    await row.locator(':scope > article').focus();
    await page.keyboard.press('ControlOrMeta+f');
    await expect(field).toBeFocused();
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('half a screen: the message box gives its width to the text, the model goes short, nothing is cut', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  // A long model name and a mode that is not the usual one: all the box has to say.
  const hosted = await hostedWith(
    page,
    'Triticale',
    (base) =>
      line({ type: 'permission-mode', permissionMode: 'acceptEdits', sessionId: base.sessionId }) +
      line({
        ...base,
        type: 'attachment',
        uuid: 'triticale-model',
        timestamp: iso(0),
        attachment: {
          type: 'model',
          identity: { modelId: 'claude-haiku-5-5', marketingName: 'Haiku 5.5 (1M context)' },
        },
      }) +
      commands(base, 'triticale', 2),
  );
  try {
    await listKeptOpen(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const model = chat.locator('[data-box-model]');
    await expect(model).toContainText('Haiku 5.5 (1M context)');
    await expect(chat.locator('[data-box-mode]')).toContainText('accept edits');
    const box = chat.locator('[data-chat-input]');
    await box.fill('Half a thought, long enough to need the room that the box has for it.');
    const send = chat.getByRole('button', { name: 'Send', exact: true });
    await expect(send).toBeEnabled();
    const measured = () =>
      page.evaluate(() => {
        const field = document.querySelector('[data-desk-row]');
        const row = document.querySelector('[data-box-row]');
        if (!field || !row) throw new Error('no message box');
        const outer = field.getBoundingClientRect();
        const share = (part: string) =>
          (field.querySelector(part)?.getBoundingClientRect().width ?? 0) / outer.width;
        const buttons = [...row.querySelectorAll('button')]
          .map((b) => b.getBoundingClientRect())
          .filter((r) => r.width > 0);
        const bar = document.querySelector('[data-terminal-bar]');
        const root = document.documentElement;
        return {
          textHasTheWidth: share('textarea') >= 0.7,
          modelIsSmall: share('[data-box-model]') <= 0.25,
          buttonsInside: buttons.every((r) => r.left >= outer.left && r.right <= outer.right),
          buttonsApart: buttons.every((r, i) => i === 0 || r.left >= (buttons[i - 1]?.right ?? 0)),
          targets: buttons.every((r) => Math.round(Math.min(r.width, r.height)) >= 28),
          oneRow: row.getBoundingClientRect().height <= 40,
          barFits: bar !== null && bar.scrollWidth <= bar.clientWidth,
          pageFits: root.scrollWidth <= root.clientWidth,
        };
      });
    const right = {
      textHasTheWidth: true,
      modelIsSmall: true,
      buttonsInside: true,
      buttonsApart: true,
      targets: true,
      oneRow: true,
      barFits: true,
      pageFits: true,
    };
    // Half of a 1440 and of a 1512 px screen, where the list is a drawer over the page; the
    // narrowest window with the list beside the chat, which a person unfolds there themselves;
    // half of a 1728 px screen; a whole one.
    for (const width of [720, 756, 768, 864, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(measured, { message: `${width} px wide` }).toEqual(right);
      await expect(send).toBeInViewport();
    }
    // The short name shows in the narrow box; the whole one stays its name.
    await page.setViewportSize({ width: 864, height: 900 });
    await expect(model.getByText('Haiku 5.5', { exact: true })).toBeVisible();
    await expect(chat.locator('[data-box-facts]')).toHaveAttribute(
      'title',
      'Haiku 5.5 (1M context) · accept edits',
    );
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('the message box holds what is in it: an unbroken word, forty lines, a placeholder on one line', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Spelt', (base) => commands(base, 'spelt', 2));
  try {
    // The narrowest box at a desk: the sessions list stands beside the chat.
    await listKeptOpen(page);
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const input = chat.locator('[data-chat-input]');
    const send = chat.getByRole('button', { name: 'Send', exact: true });
    const held = () =>
      input.evaluate((el) => {
        const box = el.closest('[data-desk-row]');
        const column = box?.parentElement;
        if (!box || !column) throw new Error('no message box');
        const field = el.getBoundingClientRect();
        const outer = box.getBoundingClientRect();
        const around = column.getBoundingClientRect();
        return {
          noSideways: el.scrollWidth <= el.clientWidth,
          fieldInBox: field.top >= outer.top && field.bottom <= outer.bottom,
          boxInColumn: outer.left >= around.left && outer.right <= around.right,
        };
      });
    const right = { noSideways: true, fieldInBox: true, boxInColumn: true };

    // Empty, with a placeholder longer than the box: one line high, as with a short one.
    const tall = () => input.evaluate((el) => el.getBoundingClientRect().height);
    const says = (words: string) =>
      input.evaluate((el, w) => el.setAttribute('placeholder', w), words);
    await says('Short');
    const oneLine = await tall();
    await says(
      'A placeholder with far more to say than one line of the box has room for. '.repeat(3),
    );
    expect(await tall()).toBe(oneLine);
    expect(await held()).toEqual(right);

    for (const text of [
      'w'.repeat(300),
      Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n'),
    ]) {
      await input.fill(text);
      await expect.poll(held).toEqual(right);
      await expect(send).toBeInViewport({ ratio: 1 });
    }
    // Forty lines scroll inside the field.
    expect(await input.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await input.fill('');
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('the end of a conversation stays in view while the message box grows; read further up, the row holds', async ({
  page,
}) => {
  const hosted = await hostedWith(page, 'Spelt', (base) => commands(base, 'spelt', 30, 4));
  const six = 'one\ntwo\nthree\nfour\nfive\nsix';
  try {
    for (const width of [720, 393]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/sessions/${hosted.session.id}?pane=chat`);
      const chat = page.locator('[data-chat-view]');
      await expect(chat.locator('[data-chat-rows]')).toContainText('spelt-0030', {
        timeout: 20_000,
      });
      await chatAtRest(chat);
      const view = chat.locator(':scope > div').first();
      const tall = () => view.evaluate((el) => el.clientHeight);
      /** Two frames on, before anything else draws the chat again: what is under the view, and where it is. */
      const soon = () =>
        view.evaluate(async (el) => {
          for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
          return {
            below: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight),
            top: Math.round(el.scrollTop),
          };
        });
      const before = await tall();
      const box = chat.locator('[data-chat-input]');
      await box.fill(six);
      expect((await soon()).below, `${width} px wide`).toBeLessThan(2);
      expect(await tall()).toBeLessThan(before - 60);
      await box.fill('');
      await expect.poll(tall).toBe(before);
      await chatAtRest(chat);
      // Read further up, what is read stays where it is as the box grows.
      await view.evaluate((el) => el.scrollBy(0, -400));
      const read = await soon();
      expect(read.below).toBeGreaterThan(300);
      await box.fill(six);
      expect(Math.abs((await soon()).top - read.top)).toBeLessThanOrEqual(1);
      await box.fill('');
    }
  } finally {
    await hosted.remove();
  }
});

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  });

  test('a text put into the message box at once: the end stays in view, and Speak takes a tap', async ({
    page,
  }) => {
    const hosted = await hostedWith(page, 'Rye', (base) => commands(base, 'rye', 30, 4));
    try {
      await page.goto(`/sessions/${hosted.session.id}?pane=chat`);
      const chat = page.locator('[data-chat-view]');
      await expect(chat.locator('[data-chat-rows]')).toContainText('rye-0030', { timeout: 20_000 });
      await chatAtRest(chat);
      const view = chat.locator(':scope > div').first();
      // The focus takes the bar away and the text makes the box taller, both in one moment.
      await chat.locator('[data-chat-input]').fill('one\ntwo\nthree\nfour\nfive\nsix');
      const below = () =>
        view.evaluate(async (el) => {
          for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
          return Math.round(el.scrollHeight - el.scrollTop - el.clientHeight);
        });
      expect(await below()).toBeLessThan(2);
      await expect(page.locator('html')).toHaveAttribute('data-phone-bar', 'hidden');
      // Nor does it go as the whole text is replaced by another of as many lines.
      await page.waitForTimeout(500);
      await chat.locator('[data-chat-input]').fill('six\nfive\nfour\nthree\ntwo\none');
      await page.waitForTimeout(500);
      expect(await below()).toBeLessThan(2);
      await expect(chat.getByRole('button', { name: 'Jump to the end' })).toHaveCount(0);
      // The button stands under the text, wholly drawn and pressed where it stands.
      const met = await chat.getByRole('button', { name: /^Speak/ }).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [0.2, 0.5, 0.8].map((at) =>
          el.contains(document.elementFromPoint(r.left + r.width * at, r.top + r.height * at)),
        );
      });
      expect(met).toEqual([true, true, true]);
    } finally {
      await hosted.remove();
    }
  });
});

test('writing: the / menu and @ files, chosen by keys and by mouse, put the right text in the box', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Malt', (base) => commands(base, 'malt', 2));
  mkdirSync(join(hosted.shop, 'src'), { recursive: true });
  for (const file of ['src/cart.ts', 'src/catalog.ts', 'README.md']) {
    writeFileSync(join(hosted.shop, file), '');
  }
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    const commandsMenu = chat.getByRole('listbox', { name: 'Commands and skills' });
    const filesMenu = chat.getByRole('listbox', { name: 'Files and folders' });
    const inWindow = async () => {
      const menu = await chat.locator('[data-composer-menu]').boundingBox();
      expect(menu?.y ?? -1).toBeGreaterThanOrEqual(0);
      expect((menu?.x ?? 0) + (menu?.width ?? 0)).toBeLessThanOrEqual(1440);
    };

    // / by keys: filtered as typed, Enter puts the command in, its arguments to follow.
    await box.click();
    await box.pressSequentially('/compa');
    await expect(commandsMenu.getByRole('option').first()).toContainText('/compact');
    await expect(commandsMenu.getByRole('option').first()).toContainText('summarizing');
    // In half a window too, what it does is whole, and its arguments take the room that leaves.
    await page.setViewportSize({ width: 720, height: 900 });
    const does = commandsMenu
      .getByRole('option')
      .first()
      .getByText(/summarizing/);
    await expect.poll(() => does.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await inWindow();
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue('/compact ');
    await expect(commandsMenu).toHaveCount(0);
    // / by mouse.
    await box.fill('');
    await box.pressSequentially('/cont');
    await commandsMenu.getByRole('option', { name: /\/context/ }).click();
    await expect(box).toHaveValue('/context ');
    await expect(box).toBeFocused();

    // @ by keys: a folder goes on into it, the arrows choose, Tab puts a file in.
    await box.fill('');
    await box.pressSequentially('look at @sr');
    await expect(filesMenu.getByRole('option')).toHaveText([/src/]);
    await page.keyboard.press('Tab');
    await expect(box).toHaveValue('look at @src/');
    await expect(filesMenu.getByRole('option')).toHaveCount(2);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    await expect(box).toHaveValue('look at @src/catalog.ts ');
    // @ by mouse.
    await box.fill('');
    await box.pressSequentially('@REA');
    await filesMenu.getByRole('option', { name: /README\.md/ }).click();
    await expect(box).toHaveValue('@README.md ');
    // Esc closes the menu and interrupts nothing; the box keeps what is typed.
    await box.pressSequentially('and @s');
    await expect(filesMenu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(filesMenu).toHaveCount(0);
    await expect(box).toHaveValue('@README.md and @s');
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('the menus at full speed: Enter right after the last key takes what is typed, never an entry worked out for older text', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Emmer', (base) => commands(base, 'emmer', 2));
  mkdirSync(join(hosted.shop, 'src'), { recursive: true });
  for (const file of ['src/cart.ts', 'src/catalog.ts', 'README.md']) {
    writeFileSync(join(hosted.shop, file), '');
  }
  // What the box sends, kept here: none of these commands reaches the session.
  const prompts: string[] = [];
  await page.route('**/chat/prompt', async (route) => {
    prompts.push(String((route.request().postDataJSON() as { text?: string }).text ?? ''));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    // Twenty commands typed with no delay and Enter at once: each goes in as typed, and the second
    // Enter sends exactly it. `plugin` is listed after `plugin-authoring`: the typed one wins.
    const typed = [
      'help',
      'status',
      'clear',
      'compact',
      'context',
      'config',
      'model',
      'resume',
      'rename',
      'recap',
      'init',
      'doctor',
      'memory',
      'hooks',
      'theme',
      'export',
      'rewind',
      'usage',
      'plugin',
      'stats',
    ];
    for (const [i, name] of typed.entries()) {
      await box.fill('');
      await box.focus();
      await page.keyboard.type(`/${name}`, { delay: 0 });
      await page.keyboard.press('Enter');
      await expect(box).toHaveValue(`/${name} `);
      await page.keyboard.press('Enter');
      await expect.poll(() => prompts.length).toBe(i + 1);
      expect(prompts[i]).toBe(`/${name} `);
    }
    // The arrows moved the highlight after the last key: Enter takes the entry moved to. Not
    // moved: the command typed.
    await box.fill('');
    await page.keyboard.type('/help', { delay: 0 });
    await page.keyboard.press('ArrowDown');
    const below = await box.evaluate(
      (el) =>
        document
          .getElementById(el.getAttribute('aria-activedescendant') ?? '')
          ?.querySelector('.font-mono')?.textContent ?? '',
    );
    expect(below).toMatch(/^\/\S+$/);
    expect(below).not.toBe('/help');
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue(`${below} `);
    await box.fill('');
    await page.keyboard.type('/help', { delay: 0 });
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue('/help ');
    // The @ menu: Enter and Tab right after the last key take the file named for that text.
    await box.fill('');
    await box.focus();
    await page.keyboard.type('read @README.md', { delay: 0 });
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue('read @README.md ');
    await box.fill('');
    await page.keyboard.type('see @src/cat', { delay: 0 });
    await page.keyboard.press('Tab');
    await expect(box).toHaveValue('see @src/catalog.ts ');
    await expect(box).toBeFocused();
  } finally {
    await page.unroute('**/chat/prompt');
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('the / menu reaches every skill and command, the session’s skills first, quickly with 300', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Spelt wheat', (base) => commands(base, 'spw', 2));
  // 244 skills of the owner's own and Claude Code's 56 commands: 300 entries.
  await page.route('**/api/skills', async (route) => {
    const personal: SkillSource = {
      key: 'personal',
      kind: 'personal',
      name: null,
      path: '/Users/me/.claude/skills',
    };
    const skills = Array.from(
      { length: 244 },
      (_, i): SkillSummary => ({
        id: `personal/made-up-${i}`,
        name: `made-up-${String(i).padStart(3, '0')}`,
        invocation: `made-up-${String(i).padStart(3, '0')}`,
        format: 'skill',
        source: 'personal',
        description: `A skill made up for the test, number ${i}`,
        whenToUse: null,
        fallback: null,
        listingChars: 40,
        model: true,
        user: true,
        path: `/Users/me/.claude/skills/made-up-${i}`,
        target: null,
        vitrine: false,
        changedAt: null,
        bytes: 100,
        uses: 0,
        lastUsedAt: null,
        sessions: 0,
        problems: [],
      }),
    );
    await changeAnswer<SkillsResponse>(route, (real) => ({
      ...real,
      skills,
      sources: [personal],
    }));
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    const menu = chat.getByRole('listbox', { name: 'Commands and skills' });
    // Read once, so the measurement below is the menu's own drawing.
    await box.click();
    await page.keyboard.type('/');
    await expect(menu.getByRole('option')).toHaveCount(300);
    await expect(
      menu.getByRole('group', { name: 'This session’s skills' }).getByRole('option'),
    ).toHaveCount(244);
    await expect(
      menu.getByRole('group', { name: 'Claude Code’s commands' }).getByRole('option'),
    ).toHaveCount(56);
    await expect(menu.getByRole('option').first()).toContainText('/made-up-000');
    await expect(menu.getByRole('option').last()).toContainText('/stats');

    // From the / key to the 300 entries drawn, and from ↓ to the next one highlighted: five times.
    // `plain` is what this machine takes now to draw the same 300 entries from their markup, with
    // none of the app's code.
    const timings: { open: number; arrow: number; plain: number }[] = [];
    for (let n = 0; n < 5; n++) {
      await box.fill('');
      await page.evaluate(() => {
        const w = window as unknown as { __menu: { key: number; drawn: number } };
        w.__menu = { key: 0, drawn: 0 };
        document.addEventListener(
          'keydown',
          () => {
            w.__menu.key = performance.now();
          },
          { capture: true, once: true },
        );
        const look = () => {
          const count = document.querySelectorAll('[data-composer-menu] [role="option"]').length;
          if (w.__menu.key && count === 300) {
            requestAnimationFrame(() => {
              w.__menu.drawn = performance.now();
            });
            return;
          }
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      await page.keyboard.press('/');
      await expect
        .poll(() =>
          page.evaluate(() => (window as unknown as { __menu: { drawn: number } }).__menu.drawn),
        )
        .toBeGreaterThan(0);
      const open = await page.evaluate(() => {
        const m = (window as unknown as { __menu: { key: number; drawn: number } }).__menu;
        return m.drawn - m.key;
      });
      const arrow = await page.evaluate(
        () =>
          new Promise<number>((done) => {
            const box = document.querySelector<HTMLTextAreaElement>('[data-chat-input]');
            const from = performance.now();
            box?.dispatchEvent(
              new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
            );
            requestAnimationFrame(() => done(performance.now() - from));
          }),
      );
      const plain = await page.evaluate(
        () =>
          new Promise<number>((done) => {
            const markup = document.querySelector('[data-composer-menu]')?.outerHTML ?? '';
            requestAnimationFrame(() => {
              const from = performance.now();
              const copy = document.createElement('div');
              copy.innerHTML = markup;
              document.body.append(copy);
              copy.getBoundingClientRect();
              requestAnimationFrame(() => {
                copy.remove();
                done(performance.now() - from);
              });
            });
          }),
      );
      timings.push({
        open: Math.round(open),
        arrow: Math.round(arrow),
        plain: Math.round(plain),
      });
    }
    console.log(`/ menu with 300 entries: ${JSON.stringify(timings)}`);
    // The best of the five: a machine shared with other work stretches single runs (on 2 cores
    // beside another job, 143 to 523 ms), not the fastest one, while slower drawing slows them all.
    // 250 ms, or five times the plain drawing where the machine itself is slow at it (the best of
    // five was 91 ms in one CI run and 218 ms in the next, the menu unchanged).
    const plain = Math.min(...timings.map((t) => t.plain));
    expect(Math.min(...timings.map((t) => t.open))).toBeLessThan(Math.max(250, 5 * plain));
    expect(Math.min(...timings.map((t) => t.arrow))).toBeLessThan(100);
  } finally {
    await page.unroute('**/api/skills');
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

/** A one-pixel PNG. */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c6360f8cfc0f01f0005000201a5e2d5b40000000049454e44ae426082',
  'hex',
);

test('attachments: picked or pasted, shown above the box, removable, sent as @path and shown in the conversation', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Oats', (base) => commands(base, 'oats', 2));
  const prompts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/chat/prompt')) {
      prompts.push(String((r.postDataJSON() as { text?: string }).text ?? ''));
    }
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const attached = chat.getByRole('list', { name: 'Attached to this message' });
    // By mouse: Attach a file opens the picker.
    const chooser = page.waitForEvent('filechooser');
    await fromPlus(page, 'Attach a file');
    await (await chooser).setFiles([
      { name: 'red.png', mimeType: 'image/png', buffer: PNG },
      {
        name: 'notes.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from('# Notes\nThe fruit is a quince.'),
      },
    ]);
    await expect(attached.locator('[data-attached="ready"]')).toHaveCount(2);
    await expect(attached).toContainText('red.png');
    // Removable: by its own button.
    await attached.getByRole('button', { name: 'Remove notes.md' }).click();
    await expect(attached.locator('[data-attached]')).toHaveCount(1);
    // By keys: a pasted image is attached too.
    const box = chat.locator('[data-chat-input]');
    await box.focus();
    await box.evaluate(
      (el, bytes) => {
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array(bytes)], 'pasted.png', { type: 'image/png' }));
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      },
      [...PNG],
    );
    await expect(attached.locator('[data-attached="ready"]')).toHaveCount(2);
    // A file of another kind is refused by the server, saying why.
    const other = page.waitForEvent('filechooser');
    await fromPlus(page, 'Attach a file');
    await (await other).setFiles([
      {
        name: 'tool',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1]),
      },
    ]);
    await expect(attached.locator('[data-attached="failed"]')).toContainText('Only images');
    await attached.getByRole('button', { name: 'Remove tool' }).click();
    // Sent as @path after the words; the box empties; the message shows its images.
    await box.fill('What colour are these?');
    await page.keyboard.press('Enter');
    await expect.poll(() => prompts.length).toBe(1);
    expect(prompts[0]).toMatch(
      /^What colour are these\? @\/\S+\/attachments\/[\w-]+\/\d{8}-\d{6}-[a-z0-9]{8}\.png @\/\S+\.png $/,
    );
    await expect(attached).toHaveCount(0);
    const shown = chat.locator('[data-chat-rows] [data-attachments] img');
    await expect(shown).toHaveCount(2);
    await expect
      .poll(() => shown.first().evaluate((img) => (img as HTMLImageElement).naturalWidth))
      .toBe(1);
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

/**
 * The contrast of an element's text with what lies behind it: its own background and its
 * ancestors', laid over one another down to the first opaque one (the page's white or black
 * below all).
 */
function inkContrast(el: Element): number {
  const parse = (value: string): [number, number, number, number] => {
    const srgb = value.startsWith('color(srgb');
    const n = (value.match(/[\d.]+/g) ?? []).map(Number);
    const k = srgb ? 255 : 1;
    return [(n[0] ?? 0) * k, (n[1] ?? 0) * k, (n[2] ?? 0) * k, n[3] ?? 1];
  };
  const layers: [number, number, number, number][] = [];
  for (let at: Element | null = el; at; at = at.parentElement) {
    const bg = parse(getComputedStyle(at).backgroundColor);
    if (bg[3] > 0) layers.push(bg);
    if (bg[3] >= 1) break;
  }
  const dark = document.documentElement.classList.contains('dark');
  let under: [number, number, number] = dark ? [0, 0, 0] : [255, 255, 255];
  for (const [r, g, b, a] of layers.reverse()) {
    under = [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a)];
  }
  const lum = ([r, g, b]: [number, number, number]) => {
    const f = (v: number) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const [r, g, b] = parse(getComputedStyle(el).color);
  const [hi, lo] = [lum([r, g, b]), lum(under)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** What the box showed on each frame after a click (`watchBox`). */
interface BoxWatch {
  __frames: { at: number; text: string | null }[];
}

/** In the page: from the next click on, what the prompt box shows on each of the next 30 frames. */
function watchBox() {
  const w = window as unknown as BoxWatch;
  w.__frames = [];
  document.addEventListener(
    'click',
    () => {
      const from = performance.now();
      const tick = () => {
        const box = document.querySelector<HTMLTextAreaElement>('[data-chat-input]');
        w.__frames.push({ at: Math.round(performance.now() - from), text: box ? box.value : null });
        if (w.__frames.length < 30) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    { capture: true, once: true },
  );
}

/** In the page: another session's row clicked, and Enter in the box `when` (at once, or on the next frame). */
function switchAndEnter([title, when]: [string, 'now' | 'frame']) {
  const enter = () => {
    const box = document.querySelector<HTMLTextAreaElement>('[data-chat-input]');
    box?.focus();
    box?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
  };
  const link = [...document.querySelectorAll<HTMLElement>('[data-session-link]')].find((a) =>
    a.textContent?.includes(title),
  );
  link?.click();
  if (when === 'now') enter();
  else requestAnimationFrame(enter);
}

test('an upload that fails offers Try again; Remove stops one that is still going', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const hosted = await hostedWith(page, 'Barley', (base) => commands(base, 'barley', 2));
  try {
    let answer: 'fail' | 'pass' | 'hold' = 'fail';
    await page.route('**/chat/attachments', async (route) => {
      if (answer === 'fail') return route.abort('connectionreset');
      // Held: no answer comes, as on a slow line.
      if (answer === 'pass') return route.fallback();
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const attached = chat.getByRole('list', { name: 'Attached to this message' });
    const pick = async (name: string) => {
      const chooser = page.waitForEvent('filechooser');
      await fromPlus(page, 'Attach a file');
      await (await chooser).setFiles([
        { name, mimeType: 'text/markdown', buffer: Buffer.from('# Notes') },
      ]);
    };
    await pick('notes.md');
    await expect(attached.locator('[data-attached="failed"]')).toContainText('Not attached');
    answer = 'pass';
    await attached.getByRole('button', { name: 'Try again: notes.md' }).click();
    await expect(attached.locator('[data-attached="ready"]')).toHaveCount(1);
    // One that is still going: Remove aborts its request.
    answer = 'hold';
    await pick('slow.md');
    await expect(attached.locator('[data-attached="adding"]')).toHaveCount(1);
    const stopped = page.waitForEvent('requestfailed', (r) =>
      r.url().endsWith('/chat/attachments'),
    );
    await attached.getByRole('button', { name: 'Remove slow.md' }).click();
    await stopped;
    await expect(attached.locator('[data-attached]')).toHaveCount(1);
  } finally {
    await hosted.remove();
  }
});

test('an upload on a slow line shows the share sent', async ({ page }) => {
  test.setTimeout(90_000);
  const hosted = await hostedWith(page, 'Millet', (base) => commands(base, 'millet', 2));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const attached = chat.getByRole('list', { name: 'Attached to this message' });
    // 8 MB at 400 kB a second: about twenty seconds, long enough to look at it.
    const cdp = await page.context().newCDPSession(page);
    const line = (uploadThroughput: number) =>
      cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput,
      });
    await cdp.send('Network.enable');
    await line(400_000);
    const chooser = page.waitForEvent('filechooser');
    await fromPlus(page, 'Attach a file');
    await (await chooser).setFiles([
      { name: 'long.md', mimeType: 'text/markdown', buffer: Buffer.alloc(8 * 1024 * 1024, 'a') },
    ]);
    const bar = attached.getByRole('progressbar', { name: 'Attaching long.md' });
    await expect(bar).toHaveAttribute('aria-valuetext', /^[1-9]\d?% of 8\.0 MB$/);
    await expect(attached).toContainText('% of 8.0 MB');
    // The line is quick again: it arrives, and the bar goes.
    await line(-1);
    await expect(attached.locator('[data-attached="ready"]')).toHaveCount(1, { timeout: 40_000 });
    await expect(bar).toHaveCount(0);
    await expect(attached).toContainText('8.0 MB');
  } finally {
    await hosted.remove();
  }
});

test.describe('a paired device in another zone than the Mac', () => {
  test.use({ timezoneId: 'Asia/Tokyo', locale: 'en-US' });

  test('a wake-up’s times are written in the reader’s zone', async ({ page, baseURL }) => {
    test.setTimeout(60_000);
    const hosted = await hostedWith(page, 'Teff', (base) =>
      line({
        ...base,
        type: 'user',
        uuid: 'teff-wake',
        // 14:00:05 in Prague, the Mac's zone here; 22:00:05 in Tokyo.
        timestamp: '2026-12-17T13:00:05.000Z',
        message: {
          role: 'user',
          content:
            '[Vitrine wake-up w-3f2a9c1d · asked by this session at 12:02 · due 14:00] Check the deploy',
        },
      }),
    );
    try {
      await asDevice(page, baseURL, 'Europe/Prague');
      await page.goto(`${DEVICE_ORIGIN}/sessions/${hosted.session.id}?pane=chat`);
      const wakeUp = page.locator('[data-chat-wake-up]');
      await expect(wakeUp).toContainText('Check the deploy');
      await expect(wakeUp).toContainText(/asked for at (8:02\sPM|20:02), due (10:00\sPM|22:00)/);
    } finally {
      await hosted.remove();
    }
  });
});

test('a draft follows to another device; changed there under the caret here, it is offered', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const barley = await hostedWith(page, 'Barley', (base) => commands(base, 'barley', 2));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/sessions/${barley.session.id}`);
  const device = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 1440, height: 900 },
  });
  try {
    const box = (await showChat(page)).locator('[data-chat-input]');
    await box.fill('Begun on the Mac');
    const stored = async () => {
      const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
        token: string;
      };
      const res = await page.request.get(
        `/api/hosted-sessions/${barley.session.id}/chat/kept-draft`,
        { headers: { 'X-Vitrine-Token': token } },
      );
      return ((await res.json()) as KeptDraftResponse).draft?.text ?? '';
    };
    await expect.poll(stored).toBe('Begun on the Mac');

    // Opened on the other device, the box holds it.
    const phone = await device.newPage();
    await phone.goto(`/sessions/${barley.session.id}`);
    const there = (await showChat(phone)).locator('[data-chat-input]');
    await expect(there).toHaveValue('Begun on the Mac');

    // Written on there while the caret is in the box here: this text stays, theirs is offered.
    await box.focus();
    await there.fill('Begun on the Mac, ended on the phone');
    const line = page.locator('[data-other-draft]');
    await expect(line).toContainText('Changed on another device.');
    await expect(box).toHaveValue('Begun on the Mac');
    await line.getByRole('button', { name: 'Use that text' }).click();
    await expect(box).toHaveValue('Begun on the Mac, ended on the phone');
    await expect(line).toHaveCount(0);

    // Set aside here, the prompt is in the list there, and the text there may go too.
    await there.focus();
    await fromPlus(page, 'Set aside this prompt');
    await expect(box).toHaveValue('');
    await expect(
      phone.getByRole('list', { name: 'Prepared prompts' }).locator('[data-prepared-line]'),
    ).toHaveText(['Begun on the Mac, ended on the phone']);
    const lineThere = phone.locator('[data-other-draft]');
    await expect(lineThere).toContainText('Sent or cleared on another device.');
    await lineThere.getByRole('button', { name: 'Clear it here too' }).click();
    await expect(there).toHaveValue('');
    await expect.poll(stored).toBe('');
  } finally {
    await device.close();
    await barley.remove();
  }
});

/**
 * The browser's own events of a drag over an element, one after another; `file` null: a text. Resting
 * there, a drag goes on saying so until the next call, as a browser's does.
 */
const drags = (at: Locator, events: readonly string[], file: string | null) =>
  at.evaluate(
    (el, { events, file }) => {
      const data = new DataTransfer();
      if (file === null) data.setData('text/plain', 'only words');
      else data.items.add(new File(['# Notes'], file, { type: 'text/markdown' }));
      const { x, y, width, height } = el.getBoundingClientRect();
      const say = (type: string) =>
        el.dispatchEvent(
          new DragEvent(type, {
            dataTransfer: data,
            bubbles: true,
            cancelable: true,
            clientX: x + width / 2,
            clientY: y + height / 2,
          }),
        );
      const held = window as Window & { __rests?: number };
      window.clearInterval(held.__rests);
      for (const type of events) say(type);
      if (events.at(-1) === 'dragover') held.__rests = window.setInterval(say, 100, 'dragover');
    },
    { events, file },
  );
const OVER = ['dragenter', 'dragover'];
const DROP = [...OVER, 'drop'];

test('a file dragged over another session opens it after a moment, to be let go on its box; let go on a card, it is attached there with the session left closed', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const barley = await hostedWith(page, 'Barley', (base) => commands(base, 'barley', 2));
  const millet = await hostedWith(page, 'Millet', (base) => commands(base, 'millet', 2));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${barley.session.id}`);
    const chat = await showChat(page);
    const attached = chat.getByRole('list', { name: 'Attached to this message' });
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const card = (title: string) => nav.locator('[data-session-row]', { hasText: title });
    const at = (id: string) => expect(page).toHaveURL(new RegExp(`/sessions/${id}`));
    const target = chat.locator('[data-drop-here]');
    const waits = page.locator('[data-spring-wait]');
    const main = page.locator('#main');

    // Its code comes after the first paint: the box says it once it follows a drag.
    await expect(async () => {
      await drags(main, OVER, 'notes.md');
      await expect(target).toHaveText('Drop to attach to Barley', { timeout: 500 });
    }).toPass();

    // Left before the time, or a text: nothing opens.
    await drags(card('Millet'), OVER, 'notes.md');
    await expect(waits).toHaveCount(1);
    await page.waitForTimeout(300);
    await drags(main, OVER, 'notes.md');
    await expect(waits).toHaveCount(0);
    await drags(main, ['dragleave'], 'notes.md');
    await expect(target).toHaveCount(0);
    await drags(card('Millet'), OVER, null);
    await expect(waits).toHaveCount(0);
    await page.waitForTimeout(900);
    await at(barley.session.id);

    // It rests: the session opens with nothing attached, and its box takes the file.
    await drags(card('Millet'), OVER, 'notes.md');
    await at(millet.session.id);
    const box = chat.locator('[data-prompt-box]');
    await drags(box, OVER, 'notes.md');
    await expect(target).toHaveText('Drop to attach to Millet');
    await expect(attached).toHaveCount(0);
    await drags(box, ['drop'], 'notes.md');
    await expect(target).toHaveCount(0);
    await expect(attached.locator('[data-attached="ready"]')).toHaveCount(1);
    await expect(attached).toContainText('notes.md');

    // On a card: attached there, the session on screen stays; Undo takes it out again.
    await drags(card('Barley'), DROP, 'barley.md');
    await expect(page.getByText('Attached to Barley')).toBeVisible();
    await at(millet.session.id);
    await drags(card('Barley'), DROP, 'mistake.md');
    const last = page.locator('[data-sonner-toast]', { hasText: 'Attached to Barley' }).first();
    const kept = async () => {
      const path = `/api/hosted-sessions/${barley.session.id}/chat/kept-draft`;
      const res = await page.request.get(path, { headers: barley.headers });
      const { draft } = (await res.json()) as KeptDraftResponse;
      return draft?.files.map((f) => f.original) ?? [];
    };
    await expect.poll(kept).toEqual(['barley.md', 'mistake.md']);
    await last.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(kept).toEqual(['barley.md']);

    // From Terminal, the Chat tab opens under a file too.
    const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await expect(chat).toHaveCount(0);
    await drags(views.getByRole('radio', { name: 'Chat' }), OVER, 'notes.md');
    await expect(chat).toBeVisible();

    // The list folded: its button opens the list, an entry of it the session.
    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
    await expect(nav).toBeHidden();
    const button = page.locator('[data-session-switcher]');
    await drags(button, OVER, 'notes.md');
    const entry = page.locator('[data-switcher-row]', { hasText: 'Barley' });
    await expect(entry).toBeVisible();
    await drags(entry, OVER, 'notes.md');
    await at(barley.session.id);
    await expect(entry).toHaveCount(0);
    await expect(attached.locator('[data-attached="ready"]')).toHaveCount(1);
    await expect(attached).toContainText('barley.md');
  } finally {
    await barley.remove();
    await millet.remove();
  }
  expect(problems).toEqual([]);
});

test('a draft stays: its text, caret and files kept per session through Terminal, another session, the sidebar hidden and a reload; gone once sent or cleared', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const rye = await hostedWith(page, 'Rye', (base) => commands(base, 'rye', 2));
  const spelt = await hostedWith(page, 'Spelt', (base) => commands(base, 'spelt', 2));
  const prompts: string[] = [];
  const sentTo: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/chat/prompt')) {
      prompts.push(String((r.postDataJSON() as { text?: string }).text ?? ''));
      sentTo.push(r.url());
    }
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${rye.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    const attached = chat.getByRole('list', { name: 'Attached to this message' });
    const caret = () => box.evaluate((el) => (el as HTMLTextAreaElement).selectionStart);
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const open = (title: string) => nav.locator('[data-session-link]', { hasText: title }).click();
    const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
    const DRAFT = 'Half a thought about the mill';

    await box.fill(DRAFT);
    await box.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(7, 7));
    const chooser = page.waitForEvent('filechooser');
    await fromPlus(page, 'Attach a file');
    await (await chooser).setFiles([{ name: 'mill.png', mimeType: 'image/png', buffer: PNG }]);
    await expect(attached.locator('[data-attached="ready"]')).toHaveCount(1);
    const kept = async () => {
      await expect(box).toHaveValue(DRAFT);
      await expect(attached.locator('[data-attached="ready"]')).toHaveCount(1);
      await expect(attached).toContainText('mill.png');
    };

    // Chat -> Terminal -> Chat: the text, the caret and the file are where they were; the
    // terminal's own input never got them.
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await expect(chat).toHaveCount(0);
    expect(await screen(page)).not.toContain(DRAFT);
    await views.getByRole('radio', { name: 'Chat' }).click();
    await kept();
    expect(await caret()).toBe(7);

    // Another session has its own box; coming back finds this one's.
    await open('Spelt');
    await expect(page).toHaveURL(new RegExp(`/sessions/${spelt.session.id}`));
    await expect(box).toHaveValue('');
    await expect(attached).toHaveCount(0);
    await box.fill('Spelt only');
    // Coming back, the box shows this session's draft from the first frame after the click,
    // never the other one's (a cross-fade once showed it for about 55 ms).
    await page.evaluate(watchBox);
    await open('Rye');
    await expect(page).toHaveURL(new RegExp(`/sessions/${rye.session.id}`));
    await kept();
    const frames = () => page.evaluate(() => (window as unknown as BoxWatch).__frames);
    await expect.poll(async () => (await frames()).length).toBeGreaterThan(5);
    expect((await frames()).filter((f) => f.text !== DRAFT)).toEqual([]);

    // The sidebar with the list hidden and back.
    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
    await expect(nav).toBeHidden();
    await kept();
    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
    await expect(nav).toBeVisible();

    // A reload: the same, the image's picture from the server.
    await page.reload();
    await kept();
    expect(await caret()).toBe(7);
    await expect
      .poll(() => attached.locator('img').evaluate((img) => (img as HTMLImageElement).naturalWidth))
      .toBe(1);

    // Sent: gone from the box, after a switch and a reload too.
    await box.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => prompts.length).toBe(1);
    expect(prompts[0]).toMatch(/^Half a thought about the mill @\/\S+\.png $/);
    await expect(box).toHaveValue('');
    await expect(attached).toHaveCount(0);
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await views.getByRole('radio', { name: 'Chat' }).click();
    await expect(box).toHaveValue('');
    await page.reload();
    await expect(box).toHaveValue('');
    await expect(attached).toHaveCount(0);

    // Cleared by hand: gone too.
    await open('Spelt');
    await expect(box).toHaveValue('Spelt only');
    await box.fill('');
    await page.reload();
    await expect(box).toHaveValue('');

    // Enter at the very moment of a switch (in the click's own task, and on the next frame): what
    // is sent and where it goes always belong together, since each box is its session's own.
    await box.fill('Spelt last');
    await open('Rye');
    await expect(box).toHaveValue('');
    await box.fill('Rye last');
    await page.evaluate(switchAndEnter, ['Spelt', 'now'] as [string, 'now' | 'frame']);
    await expect(page).toHaveURL(new RegExp(`/sessions/${spelt.session.id}`));
    await page.evaluate(switchAndEnter, ['Rye', 'frame'] as [string, 'now' | 'frame']);
    await expect(page).toHaveURL(new RegExp(`/sessions/${rye.session.id}`));
    await expect.poll(() => prompts.length).toBeGreaterThan(1);
    const pairs = prompts.slice(1).map((text, i) => [text, sentTo[i + 1] ?? ''] as const);
    for (const [text, url] of pairs) {
      expect(
        url.includes(rye.session.id)
          ? 'Rye last'
          : url.includes(spelt.session.id)
            ? 'Spelt last'
            : url,
      ).toBe(text);
    }
  } finally {
    await rye.remove();
    await spelt.remove();
  }
  expect(problems).toEqual([]);
});

test('a screen of Claude Code’s own: marked in the / menu, the terminal shown for one sent from the chat and the chat back once it closes, the notice with Show the terminal and Close it, text written meanwhile kept', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Barley', (base) => commands(base, 'barley', 2));
  const prompts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/chat/prompt')) {
      prompts.push(String((r.postDataJSON() as { text?: string }).text ?? ''));
    }
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    const commandsMenu = chat.getByRole('listbox', { name: 'Commands and skills' });
    const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
    const terminalShown = () =>
      expect(views.getByRole('radio', { name: 'Terminal' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
    const chatShown = () =>
      expect(views.getByRole('radio', { name: 'Chat' })).toHaveAttribute('aria-checked', 'true');
    const notice = page.locator('[data-screen-notice]');
    const shownFor = page.locator('[data-screen-shown]');

    // The / menu marks a command that opens a screen of its own; one in no list still goes.
    await box.click();
    await box.pressSequentially('/stat');
    const status = commandsMenu.getByRole('option').filter({ hasText: 'Show Claude Code status' });
    await expect(status.locator('[data-opens-screen]')).toHaveText('Opens in the terminal');
    await expect(
      commandsMenu.getByRole('option', { name: /\/compact/ }).locator('[data-opens-screen]'),
    ).toHaveCount(0);
    await box.fill('/no-such-command');
    await expect(chat.locator('[data-composer-menu]')).toContainText(
      'Not in the list: Enter sends it to Claude Code as typed.',
    );
    await box.fill('');
    await box.pressSequentially('/status');
    await expect(commandsMenu.getByRole('option').first()).toContainText('/status');
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue('/status ');

    // Sent from the chat: the terminal shows by itself, saying why, with the way back.
    const sentAt = Date.now();
    await page.keyboard.press('Enter');
    await expect(shownFor).toContainText('Shown for /status, sent from the chat');
    test.info().annotations.push({
      type: 'measure',
      description: `sent to the terminal shown for it: ${Date.now() - sentAt} ms`,
    });
    await terminalShown();
    await shows(page, /esc to close/);
    await shownFor.getByRole('button', { name: 'Back to the chat' }).click();
    await chatShown();

    // The chat says what the terminal shows, by its name and keys; what is written waits.
    await expect(notice).toContainText('“Settings” is open in the terminal');
    await expect(notice).toContainText('←/→ to switch · esc to close');
    await expect(notice.getByRole('button', { name: 'Show the terminal' })).toBeVisible();
    await box.fill('After the screen');
    await page.keyboard.press('Enter');
    await expect(chat.locator('[data-chat-held]')).toContainText('Not sent');
    await expect(box).toHaveValue('After the screen');
    expect(prompts).toEqual(['/status ']);
    // Sent anyway, the server refuses it: typed into the screen, it would choose or search there.
    const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
      token: string;
    };
    const refused = await page.request.post(
      `/api/hosted-sessions/${hosted.session.id}/chat/prompt`,
      {
        headers: { 'X-Vitrine-Token': token },
        data: { text: 'typed into the screen' },
      },
    );
    expect(refused.status()).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toContain(
      'Claude Code shows “Settings” in the terminal, so the message was not typed',
    );
    // The notice's controls are reached by Tab from the box backwards.
    await page.keyboard.press('Shift+Tab');
    await expect(notice.getByRole('button', { name: 'Close it (Esc)' })).toBeFocused();

    // Close it sends Esc: the screen and the notice go; the text waiting can go now.
    await notice.getByRole('button', { name: 'Close it (Esc)' }).click();
    await expect(notice).toHaveCount(0);
    await box.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => prompts.length).toBe(2);
    expect(prompts[1]).toBe('After the screen');
    await expect(box).toHaveValue('');

    // Opened in the terminal: the chat offers Show the terminal; Esc there closes it and the chat
    // comes back by itself.
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await shows(page, /reply: After the screen/);
    await page.locator('[data-terminal] .xterm-helper-textarea').focus();
    await page.keyboard.type('/model');
    await page.keyboard.press('Enter');
    await shows(page, /esc to cancel/);
    await views.getByRole('radio', { name: 'Chat' }).click();
    await expect(notice).toContainText('“Select model” is open in the terminal');
    // Esc in the box closes it too.
    await box.focus();
    await page.keyboard.press('Escape');
    await expect(notice).toHaveCount(0);
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await shows(page, /Kept model as fake/);
    await page.locator('[data-terminal] .xterm-helper-textarea').focus();
    await page.keyboard.type('/status');
    await page.keyboard.press('Enter');
    await views.getByRole('radio', { name: 'Chat' }).click();
    await notice.getByRole('button', { name: 'Show the terminal' }).click();
    await terminalShown();
    await expect(shownFor).toContainText('Shown for “Settings”');
    await page.locator('[data-terminal] .xterm-helper-textarea').focus();
    await page.keyboard.press('Escape');
    await chatShown();
    await expect(shownFor).toHaveCount(0);
    await expect(notice).toHaveCount(0);
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('the hooks note says why replies come a block at a time: not installed (Install), then a reply without a call, then nothing once a call comes; Settings says how', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const said = (base: Record<string, unknown>, id: string, timestamp: string, text: string) =>
    line({
      ...base,
      type: 'assistant',
      uuid: `rye-a-${id}`,
      timestamp,
      message: {
        id: `msg_rye_${id}`,
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text }],
      },
    });
  // Claude's text, written after the server started and before this session: as in a branch. The
  // server is newer than this file's T0, so its own start says when.
  const { startedAt } = (await (
    await page.request.get('/api/chat/hooks')
  ).json()) as ChatHooksResponse;
  const hosted = await hostedWith(page, 'Rye', (base) =>
    said(base, '1', new Date(startedAt + 1).toISOString(), 'Rye makes a dense loaf.'),
  );
  const root = dirname(dirname(hosted.shop));
  const settings = join(root, 'claude', 'settings.json');
  const before = readFileSync(settings, 'utf8');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    const note = chat.locator('[data-hooks-note]');

    // Not in Claude Code's settings: said while Claude works, with Install and the way to Settings.
    await box.fill('busy 6');
    await box.press('Enter');
    await expect(note).toHaveAttribute('data-hooks-note', 'missing');
    await expect(note).toContainText('Vitrine’s chat hooks are not in Claude Code’s settings');
    await note.getByRole('button', { name: 'Install the chat hooks' }).click();
    await expect(page.getByText('The chat hooks are installed.')).toBeVisible();
    expect(JSON.parse(readFileSync(settings, 'utf8')).hooks.MessageDisplay).toHaveLength(1);

    // In place, and no reply of its own yet: nothing is said of the one it came with.
    await expect(chat.getByText('Rye makes a dense loaf.')).toBeVisible();
    await expect(note).toHaveCount(0);

    // In place, yet Claude wrote here and this session never called: said.
    appendFileSync(
      hosted.transcript,
      said(
        { sessionId: hosted.sid, cwd: hosted.shop, isSidechain: false, parentUuid: 'rye-a-1' },
        '2',
        new Date().toISOString(),
        'Rye wants a long bake.',
      ),
    );
    await expect(note).toHaveAttribute('data-hooks-note', 'silent', { timeout: 15_000 });
    await expect(note).toContainText('Claude wrote its last reply without calling Vitrine’s hook');

    // A call comes from the session: all is well, nothing is said.
    const secret = readFileSync(join(root, 'vitrine', 'hooks', 'token'), 'utf8').trim();
    const call = await page.request.post('/api/hooks/MessageDisplay', {
      headers: { 'X-Vitrine-Hook': secret },
      data: {
        session_id: hosted.sid,
        transcript_path: hosted.transcript,
        cwd: hosted.shop,
        hook_event_name: 'MessageDisplay',
        turn_id: 't-rye',
        message_id: 'm-rye',
        index: 0,
        final: true,
        delta: 'Rye bread is dense.',
      },
    });
    expect(call.status()).toBe(200);
    await expect(note).toHaveCount(0);

    // Settings: each hook in place, what was heard, how to set them up from a terminal.
    await page.goto(`/settings?q=${encodeURIComponent('Chat hooks')}`);
    const section = page.getByRole('region', { name: 'Chat hooks' });
    await expect(section.locator('[data-chat-hook="MessageDisplay"]')).toHaveAttribute(
      'data-state',
      'here',
    );
    await expect(section).toContainText('In place, posting to this server.');
    await expect(section).toContainText('A session last called them just now.');
    await expect(section).toContainText('vitrine hooks install');
  } finally {
    writeFileSync(settings, before);
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('what the next prompt carries: the answers waiting for it above the box, withdrawn, edited by keys and sent now, then shown under the prompt that carried them', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const hosted = await hostedWith(page, 'Spelt', (base) => commands(base, 'spelt', 1));
  const flag = join(hosted.shop, '.prompt-hook');
  writeFileSync(flag, '');
  /** A question on the session; with an answer, answered for its next prompt. */
  const ask = async (text: string) => {
    let id = '';
    await expect
      .poll(
        async () => {
          const res = await page.request.post(`/api/sessions/${hosted.sid}/records`, {
            data: { kind: 'question', text },
          });
          if (res.status() === 201)
            id = ((await res.json()) as { record: { id: string } }).record.id;
          return res.status();
        },
        { timeout: 20_000 },
      )
      .toBe(201);
    return id;
  };
  const answer = async (id: string, text: string) => {
    const res = await page.request.post('/api/hosted-sessions/answers', {
      headers: hosted.headers,
      data: { question: id, text, via: 'next' },
    });
    expect(res.status()).toBe(200);
  };
  try {
    const long = `Use the rye starter. ${'Feed it twice a day and keep it warm. '.repeat(12)}`;
    await answer(await ask('Which starter should the loaf use?'), long);
    await answer(await ask('Bake at what temperature?'), '230 °C');
    const slash = await ask('Slash the top?');
    await answer(slash, 'Yes, once');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${hosted.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    const next = chat.locator('[data-next-prompt]');
    const line = (text: string) => next.locator('li[data-next-answer]').filter({ hasText: text });
    const sentWith = chat.locator('[data-chat-context]');

    // Above the box: what the next prompt carries, each question and answer, where it came from.
    await expect(next).toContainText('Your next prompt carries 3 answers');
    await expect(next).toContainText('Vitrine adds them to what you send next');
    const starter = line('Which starter');
    await expect(starter).toContainText('q1, asked');
    await expect(starter).toContainText('answered in Vitrine');
    // A long answer is folded; Show all opens it.
    await starter.getByRole('button', { name: 'Show all' }).click();
    await expect(starter.getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    // A link-style button on the list's tint reads at 4.5:1 or more, in light and in dark.
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator('html')).toHaveClass(
        scheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
      );
      // Polled: the colour moves to the new scheme's over a short transition.
      await expect
        .poll(() => starter.getByRole('button', { name: 'Show less' }).evaluate(inkContrast), {
          message: scheme,
        })
        .toBeGreaterThanOrEqual(4.5);
    }
    // Above the box, never over it.
    const nextBox = await next.boundingBox();
    const boxBox = await box.boundingBox();
    expect((nextBox?.y ?? 0) + (nextBox?.height ?? 0)).toBeLessThanOrEqual((boxBox?.y ?? 0) + 1);

    // By mouse: withdrawn, the question opens again.
    await line('Slash the top?').getByRole('button', { name: 'Withdraw' }).click();
    await expect(line('Slash the top?')).toHaveCount(0);
    await expect(next).toContainText('Your next prompt carries 2 answers');

    // By keys: from the box back to the last answer's Edit; Enter opens it, Enter saves.
    await box.focus();
    for (let n = 0; n < 3; n++) await page.keyboard.press('Shift+Tab');
    const bake = line('Bake at what temperature?');
    await expect(bake.getByRole('button', { name: 'Edit' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(bake.getByRole('textbox')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('220 °C, with steam');
    await page.keyboard.press('Enter');
    await expect(bake).toContainText('220 °C, with steam');

    // Send now: typed as a prompt, and the other answer waiting goes with it, as its button says.
    const send = starter.getByRole('button', { name: 'Send now' });
    await expect(send).toHaveAttribute('title', /other answer waiting goes with it/);
    await send.click();
    await expect(next).toHaveCount(0, { timeout: 20_000 });
    await expect(sentWith.first()).toContainText('Sent with this prompt: your answer to q2', {
      timeout: 20_000,
    });
    // On the conversation's card, in light and in dark.
    const showRead = sentWith.first().getByRole('button', { name: 'Show what Claude read' });
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect
        .poll(() => showRead.evaluate(inkContrast), { message: scheme })
        .toBeGreaterThanOrEqual(4.5);
    }
    await sentWith.first().getByRole('button', { name: 'Show what Claude read' }).click();
    await expect(sentWith.first()).toContainText('220 °C, with steam');

    // Answered again for the next prompt: the box's prompt carries it. Answered elsewhere, a
    // session's answers are asked again at most every 10 s (LARGE_MS in web/src/lib/live.ts), and
    // they were read just now.
    await answer(slash, 'Yes, once, lengthwise');
    await expect(next).toContainText('Your next prompt carries 1 answer', { timeout: 20_000 });
    // A question the owner adds now: the prompt hook also tells the session of the owner's change
    // and of what is open, two notes for the session beside the answer for the person.
    await ask('Rest the dough overnight?');
    await box.fill('Start the dough');
    await box.press('Enter');
    const last = sentWith.last();
    await expect(last).toContainText('Sent with this prompt: your answer to q3', {
      timeout: 20_000,
    });
    await expect(next).toHaveCount(0);
    // The answer, for the person, stays in sight; the session's notes fold into one closed line.
    await expect(last.locator('[data-hook-note-for="person"]')).toContainText(
      'Sent with this prompt: your answer to q3',
    );
    const folded = last.locator('[data-hook-notes]');
    await expect(folded).toHaveCount(1);
    const toggle = folded.getByRole('button', {
      name: /^Vitrine added \d+ notes for the session$/,
    });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(folded.locator('[data-hook-note]')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const notes = folded.locator('[data-hook-note]');
    await expect(notes.filter({ hasText: 'Vitrine: open for the owner: q4' })).toHaveCount(1);
    await expect(
      notes.filter({ hasText: 'by the owner: "Rest the dough overnight?"' }),
    ).toHaveCount(1);
    // Opened in place: the answer's line is still there, its text still behind its own Show.
    await expect(last.locator('[data-hook-note-for="person"]')).toContainText(
      'Sent with this prompt: your answer to q3',
    );
    await expect(last.locator('[data-hook-note-for="person"]')).not.toContainText(
      'open for the owner',
    );
  } finally {
    rmSync(flag, { force: true });
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test('prepared and saved prompts: two set aside, the second sent, the first kept through a reload; one saved for the project and picked in another session of it', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  // Both sessions run in the seeded project's folder (shop), so they share its saved prompts.
  const oat = await hostedWith(page, 'Oat', (base) => commands(base, 'oat', 1));
  const barley = await hostedWith(page, 'Barley', (base) => commands(base, 'barley', 1));
  const prompts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/chat/prompt')) {
      prompts.push(String((r.postDataJSON() as { text?: string }).text ?? ''));
    }
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${oat.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    const list = chat.getByRole('list', { name: 'Prepared prompts' });
    const row = (text: string) => list.locator('[data-prepared]', { hasText: text });

    // Set aside by the button, then by the key: the box empties each time, nothing is sent.
    await box.fill('Check the oven timer');
    await fromPlus(page, 'Set aside this prompt');
    await expect(box).toHaveValue('');
    await box.fill('List the flour orders');
    await box.press('ControlOrMeta+Shift+Enter');
    await expect(box).toHaveValue('');
    await expect(list.locator('[data-prepared]')).toHaveCount(2);
    await expect(list.locator('[data-prepared-line]')).toHaveText([
      'Check the oven timer',
      'List the flour orders',
    ]);
    expect(prompts).toEqual([]);

    // Send the second now: exactly its text goes, it leaves the list, the first stays.
    await row('List the flour orders').locator('[data-prepared-action="sendNow"]').click();
    await expect.poll(() => prompts.map((p) => p.trim())).toEqual(['List the flour orders']);
    await expect(list.locator('[data-prepared]')).toHaveCount(1);
    await expect(row('Check the oven timer')).toHaveCount(1);

    // Kept with the session's draft: a reload keeps it.
    await page.reload();
    await expect(row('Check the oven timer')).toHaveCount(1);

    // A Send now that fails puts it back in the list, in its place, and says so.
    await box.fill('Weigh the rye');
    await fromPlus(page, 'Set aside this prompt');
    await expect(row('Weigh the rye')).toHaveCount(1);
    await page.route(
      '**/chat/prompt',
      (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }),
      { times: 1 },
    );
    await row('Weigh the rye').locator('[data-prepared-action="sendNow"]').click();
    await expect(page.getByText('Not sent: it is back in the prepared prompts.')).toBeVisible();
    await expect(list.locator('[data-prepared-line]')).toHaveText([
      'Check the oven timer',
      'Weigh the rye',
    ]);
    await row('Weigh the rye').locator('[data-prepared-action="delete"]').click();
    await expect(list.locator('[data-prepared]')).toHaveCount(1);

    // Save it for this project, from its menu.
    await row('Check the oven timer')
      .getByRole('button', { name: 'Prepared prompt: Check the oven timer: more' })
      .click();
    await page.getByRole('menuitem', { name: /^Save…/ }).click();
    const save = page.getByRole('dialog', { name: 'Save prompt' });
    await expect(save.getByLabel('Name')).toHaveValue('Check the oven timer');
    await save.getByLabel('Name').fill('Oven check');
    await expect(save.getByRole('radio', { name: 'This project' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await save.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(save).toHaveCount(0);

    // Another session of the project: the picker offers it under This project; chosen, its text
    // goes into the box, and nothing is sent.
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    await nav.locator('[data-session-link]', { hasText: 'Barley' }).click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${barley.session.id}`));
    await expect(box).toHaveValue('');
    await expect(list).toHaveCount(0);
    await fromPlus(page, 'Saved prompts');
    const picker = page.getByRole('dialog', { name: 'Saved prompts' });
    await expect(picker.getByRole('group', { name: 'This project: shop' })).toBeVisible();
    await picker.locator('[data-saved-prompt="Oven check"]').click();
    await expect(picker).toHaveCount(0);
    await expect(box).toHaveValue('Check the oven timer');
    expect(prompts.map((p) => p.trim())).toEqual(['List the flour orders', 'Weigh the rye']);
  } finally {
    await page.request
      .get('/api/hosted-sessions/token')
      .then(async (r) => {
        const { token } = (await r.json()) as { token: string };
        const headers = { 'X-Vitrine-Token': token };
        const listed = (await (
          await page.request.get('/api/hosted-sessions/chat/saved-prompts', { headers })
        ).json()) as { prompts: { id: string }[] };
        for (const p of listed.prompts) {
          await page.request.delete(`/api/hosted-sessions/chat/saved-prompts/${p.id}`, { headers });
        }
      })
      .catch(() => {});
    await oat.remove();
    await barley.remove();
  }
  expect(problems).toEqual([]);
});

/**
 * A browser that recognises speech on this device, spoken to by the test: `say(words, settled)`.
 * Nothing listens and no microphone is asked for.
 */
function fakeRecogniser() {
  type Said = { 0: { transcript: string }; isFinal: boolean };
  let results: Said[] = [];
  let live: Recogniser | null = null;
  class Recogniser {
    onstart: (() => void) | null = null;
    onresult: ((event: { results: Said[] }) => void) | null = null;
    onend: (() => void) | null = null;
    static available() {
      return Promise.resolve('available');
    }
    start() {
      results = [];
      live = this;
      setTimeout(() => this.onstart?.(), 0);
    }
    stop() {
      setTimeout(() => this.onend?.(), 0);
    }
    abort() {
      setTimeout(() => this.onend?.(), 0);
    }
  }
  Object.defineProperty(Recogniser.prototype, 'processLocally', { value: false, writable: true });
  const say = (transcript: string, isFinal: boolean) => {
    if (results.length > 0 && !results[results.length - 1]?.isFinal) results.pop();
    results.push({ 0: { transcript }, isFinal });
    live?.onresult?.({ results });
  };
  Object.assign(window, { SpeechRecognition: Recogniser, say });
}

test('speaking a prompt: the words settle at the caret, Enter stops and sends nothing, Esc takes them back; Speak in New session too', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await page.addInitScript(fakeRecogniser);
  const say = (words: string, settled: boolean) =>
    page.evaluate(
      ([w, s]) =>
        (window as unknown as { say: (w: string, s: boolean) => void }).say(String(w), s === true),
      [words, settled],
    );
  const rye = await hostedWith(page, 'Rye', (base) => commands(base, 'rye', 1));
  const prompts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/chat/prompt')) prompts.push(r.url());
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${rye.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    const panel = page.locator('[data-voice-panel]');
    await box.fill('Please today');
    await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 6));

    // The button: it listens, says where the audio goes, and the box keeps the focus.
    await chat.getByRole('button', { name: 'Speak', exact: true }).click();
    await expect(panel).toContainText('Listening in');
    await expect(panel).toContainText('Stays on this device');
    await expect(box).toBeFocused();
    await say('check the', false);
    await expect(panel.locator('[data-voice-interim]')).toHaveText('check the');
    await expect(box).toHaveValue('Please today');
    await say('check the oven', true);
    await expect(box).toHaveValue('Please check the oven today');

    // Enter ends it, with what was still settling; nothing is sent.
    await say('timer', false);
    await box.press('Enter');
    await expect(panel).toHaveCount(0);
    await expect(box).toHaveValue('Please check the oven timer today');
    await expect(chat.getByRole('button', { name: 'Speak', exact: true })).toBeVisible();
    expect(prompts).toEqual([]);

    // The key; Esc takes back what this run put in, and only that.
    await box.press('ControlOrMeta+Shift+U');
    await expect(panel).toContainText('Listening in');
    await say('and the lamp', true);
    await expect(box).toHaveValue('Please check the oven timer and the lamp today');
    await box.press('Escape');
    await expect(box).toHaveValue('Please check the oven timer today');
    await expect(panel).toHaveCount(0);

    // The Enter that confirms a composition (Safari sends it after its end) sends nothing.
    await box.evaluate((el) =>
      el.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          keyCode: 229,
          bubbles: true,
          cancelable: true,
        } as KeyboardEventInit),
      ),
    );
    await expect(box).toHaveValue('Please check the oven timer today');
    expect(prompts).toEqual([]);

    // New session's first prompt: Esc ends the listening and leaves the dialog open.
    await page.goto('/sessions');
    await page.locator('[data-new-session]').first().click();
    const dialog = page.getByRole('dialog', { name: 'New session' });
    const first = dialog.getByRole('textbox', { name: 'First prompt' });
    await dialog.getByRole('button', { name: 'Speak', exact: true }).click();
    await expect(panel).toContainText('Listening in');
    await say('count the jars', true);
    await expect(first).toHaveValue('count the jars');
    await first.press('Escape');
    await expect(first).toHaveValue('');
    await expect(dialog).toBeVisible();
  } finally {
    await rye.remove();
  }
  expect(problems).toEqual([]);
});

test('Speak where the browser does not listen: the box takes the focus, and how to dictate is said once', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined });
  });
  const spelt = await hostedWith(page, 'Spelt', (base) => commands(base, 'spelt', 1));
  try {
    await page.goto(`/sessions/${spelt.session.id}`);
    const chat = await showChat(page);
    const box = chat.locator('[data-chat-input]');
    const speak = chat.getByRole('button', { name: 'Speak', exact: true });
    const hint = page.getByText('Speak with this device’s dictation');
    await speak.click();
    await expect(box).toBeFocused();
    await expect(hint).toBeVisible();
    await expect(page.locator('[data-voice-panel]')).toHaveCount(0);

    // Said on this device already: after a reload the button only puts the focus in the box.
    await page.reload();
    await expect(box).toBeVisible();
    await speak.click();
    await expect(box).toBeFocused();
    await expect(speak).toHaveAttribute('data-voice', 'unsupported');
    await expect(hint).toHaveCount(0);
  } finally {
    await spelt.remove();
  }
});

test('the chat in windows of other sizes leaves the session at its size; the Terminal view there sizes it once asked', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });
  const hosted = await hostedWith(page, 'Oat', (base) =>
    line({
      ...base,
      type: 'user',
      uuid: 'u-1',
      timestamp: iso(0),
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content: 'What is oat?' },
    }),
  );
  /** The session's one size, as the daemon says it. */
  const size = async () => {
    const res = await page.request.get('/api/hosted-sessions', { headers: hosted.headers });
    const { sessions } = (await res.json()) as HostedSessionsResponse;
    const s = sessions.find((one) => one.id === hosted.session.id);
    return `${s?.cols}x${s?.rows}`;
  };
  const drawnRows = (on: Page) => on.locator('.xterm-rows > div').count();
  try {
    // The Terminal view in a window of 1280 takes that window's size.
    await page.goto(`/sessions/${hosted.session.id}?pane=terminal`);
    await shows(page, /fake claude \S+ ready/);
    await expect.poll(size).not.toBe('100x30');
    await page.waitForTimeout(1000);
    const desk = await size();
    const deskRows = Number(desk.split('x')[1]);

    /** The chat shows, its terminal attached under it, and the session keeps its size. */
    const keeps = async (on: Page) => {
      await expect(on.locator('[data-chat-view]').getByText('What is oat?')).toBeVisible();
      await expect(on.locator('[data-terminal]')).toHaveAttribute('data-link', 'live');
      // Drawn at the session's own size, ready for the Terminal view.
      await expect.poll(() => drawnRows(on)).toBe(deskRows);
      expect(await size()).toBe(desk);
      await on.waitForTimeout(2000);
      expect(await size()).toBe(desk);
    };
    for (const viewport of [
      { width: 1600, height: 1000 },
      { width: 390, height: 800 },
    ]) {
      const other = await context.newPage();
      other.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
      await other.setViewportSize(viewport);
      await other.goto(`/sessions/${hosted.session.id}?pane=chat`);
      await keeps(other);
      await other.reload();
      await keeps(other);
      // The window changes while the chat shows: nothing is asked for either.
      await other.setViewportSize({ width: viewport.width, height: viewport.height - 150 });
      await keeps(other);
      await other.setViewportSize(viewport);

      if (viewport.width === 1600) {
        // Terminal in this window has the keys and leaves the session as it is; the first key
        // typed sizes it here, and one typed at the desk brings the desk's size back.
        const views = other.getByRole('radiogroup', { name: 'Chat or terminal' });
        // The palette, closed without a choice, gives the focus back to what had it.
        const written = other.getByRole('textbox', { name: 'Message Claude' });
        await written.focus();
        await other.keyboard.press('ControlOrMeta+k');
        await expect(other.getByRole('dialog').getByRole('combobox')).toBeFocused();
        await other.keyboard.press('Escape');
        await expect(written).toBeFocused();
        await views.getByRole('radio', { name: 'Terminal' }).click();
        await expect(other.locator('.xterm-helper-textarea')).toBeFocused();
        await expect(other.getByRole('button', { name: /Fit to this window/ })).toBeVisible();
        expect(await size()).toBe(desk);
        await other.keyboard.press('ArrowDown');
        await expect.poll(size).not.toBe(desk);
        await views.getByRole('radio', { name: 'Chat' }).click();
        await expect(other.locator('[data-chat-view]')).toBeVisible();
        await page.bringToFront();
        await page.locator('.xterm-helper-textarea').press('ArrowDown');
        await expect.poll(size).toBe(desk);
      }
      if (viewport.width === 390) {
        // Terminal in this window: the session as it is, and the way to fit it here.
        const views = other.getByRole('radiogroup', { name: 'Chat or terminal' });
        await views.getByRole('radio', { name: 'Terminal' }).click();
        const fit = other.getByRole('button', { name: /Fit to this window/ });
        await expect(fit).toBeVisible();
        expect(await size()).toBe(desk);
        await fit.click();
        await expect.poll(size).not.toBe(desk);
        await expect(fit).toHaveCount(0);
        const here = await size();
        expect(Number(here.split('x')[0])).toBeLessThan(Number(desk.split('x')[0]));
        // Back to the chat: the size stays.
        await views.getByRole('radio', { name: 'Chat' }).click();
        await expect(other.locator('[data-chat-view]')).toBeVisible();
        await other.waitForTimeout(1000);
        expect(await size()).toBe(here);
      }
      await other.close();
    }
  } finally {
    await hosted.remove();
  }
  expect(problems).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  });

  test('one press, one prompt: Enter and a tap on Send in one gesture, and a double tap, each reach the session once', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    const hosted = await hostedWith(page, 'Rye', (base) =>
      line({
        ...base,
        type: 'user',
        uuid: 'u-1',
        timestamp: iso(0),
        promptSource: 'typed',
        origin: { kind: 'human' },
        message: { role: 'user', content: 'What is rye?' },
      }),
    );
    /**
     * How many lines of the fake's terminal end with exactly this reply. Before it may stand its
     * prompt mark ("> ") and the echo of a prompt that came while the fake still worked.
     */
    const replies = async (text: string) =>
      (await screen(page)).split('\n').filter((l) => /reply: (.*)$/.exec(l.trim())?.[1] === text)
        .length;
    try {
      await page.goto(`/sessions/${hosted.session.id}?pane=terminal`);
      await shows(page, /fake claude \S+ ready/);
      await page.goto(`/sessions/${hosted.session.id}?pane=chat`);
      const chat = page.locator('[data-chat-view]');
      const box = chat.getByRole('textbox', { name: 'Message Claude' });
      await expect(chat.getByText('What is rye?')).toBeVisible();

      // Both in one task, before the page draws again: the second meets the box still full and
      // Send still enabled, as a tap's click can after the keyboard's Enter on a phone.
      await box.fill('rye one');
      await box.evaluate((el) => {
        el.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        );
        el.closest('[data-chat-view]')
          ?.querySelector<HTMLButtonElement>('button[aria-label="Send"]')
          ?.click();
      });
      await expect(box).toHaveValue('');
      await expect(chat.locator('[data-chat-sent]', { hasText: 'rye one' })).toHaveCount(1);
      // The daemon types a prompt, waits a moment, then presses Enter: another prompt sent within
      // that moment runs into it on the same line (two presses, two prompts). So the first one is
      // answered, typed with its Enter, before the next press.
      await expect(chat.locator('[data-chat-sent="sending"]')).toHaveCount(0);

      // A double tap on Send: two clicks in one task.
      await box.fill('rye two');
      await box.evaluate((el) => {
        const send = el
          .closest('[data-chat-view]')
          ?.querySelector<HTMLButtonElement>('button[aria-label="Send"]');
        send?.click();
        send?.click();
      });
      await expect(box).toHaveValue('');
      await expect(chat.locator('[data-chat-sent]', { hasText: 'rye two' })).toHaveCount(1);

      // What the fake session received: each prompt once. Typed twice, a reply line would show
      // twice, or once for the two run together, and no line would be this reply alone. The page is
      // left while the second is on its way: it arrives all the same.
      await page.goto(`/sessions/${hosted.session.id}?pane=terminal`);
      await expect.poll(() => replies('rye two'), { timeout: 20_000 }).toBe(1);
      await page.waitForTimeout(2000);
      expect(await replies('rye one')).toBe(1);
      expect(await replies('rye two')).toBe(1);
    } finally {
      await hosted.remove();
    }
    expect(problems).toEqual([]);
  });
});

test('a prompt another session sent by command says which one above it, and the owner is told once', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const typed = (base: Record<string, unknown>, uuid: string, content: string, at: string) =>
    line({
      ...base,
      type: 'user',
      uuid,
      timestamp: at,
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content },
    });
  const from = await hostedWith(page, 'Barley', (b) => typed(b, 'u-b1', 'What is barley?', iso(0)));
  const to = await hostedWith(page, 'Oats', (b) => typed(b, 'u-o1', 'What are oats?', iso(0)));
  const notices = async () =>
    ((await (await page.request.get('/api/inbox')).json()) as InboxResponse).notifications.filter(
      (n) => n.kind === 'session-sent' && n.fromSession?.id === from.sid,
    );
  try {
    // The command as Barley's Bash tool runs it: with that session's environment.
    const root = dirname(dirname(to.shop));
    const send = (...args: string[]) =>
      promisify(execFile)(
        join(process.cwd(), 'scripts', 'pinned-bun'),
        [join(process.cwd(), 'src', 'cli', 'main.ts'), 'session', ...args],
        {
          cwd: to.shop,
          env: {
            PATH: process.env.PATH ?? '',
            ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
            HOME: root,
            VITRINE_HOME: join(root, 'vitrine'),
            CLAUDE_CONFIG_DIR: join(root, 'claude'),
            VITRINE_PROVIDER_SYNC: 'off',
            VITRINE_TERMINAL: from.session.id,
            CLAUDE_CODE_SESSION_ID: from.sid,
          },
        },
      );
    await send('prompt', to.session.id, 'Compare them with barley');
    await send('keys', to.session.id, 'esc');
    // Claude Code writes the prompt it took to its transcript; the fake leaves that to the test.
    const base = { sessionId: to.sid, cwd: to.shop, isSidechain: false, parentUuid: null };
    appendFileSync(
      to.transcript,
      typed(base, 'u-o2', 'Compare them with barley', new Date().toISOString()),
    );

    await page.goto(`/sessions/${to.session.id}?pane=chat`);
    const prompts = page.locator('[data-chat-view] [data-chat-prompt]');
    const sent = prompts.filter({ hasText: 'Compare them with barley' });
    await expect(sent.locator('[data-chat-sent-by="session"]')).toContainText(
      'Sent by the session',
    );
    await expect(
      prompts.filter({ hasText: 'What are oats?' }).locator('[data-chat-sent-by]'),
    ).toHaveCount(0);

    const told = await notices();
    expect(told.map((n) => [n.title, n.count])).toEqual([['“Barley” typed into “Oats”', 2]]);

    await sent.getByRole('link', { name: 'Barley' }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${from.sid}`));
  } finally {
    const ids = (await notices()).map((n) => n.id);
    if (ids.length > 0) await page.request.post('/api/inbox/dismiss', { data: { ids } });
    await from.remove();
    await to.remove();
  }
});

test('arriving on a chat at a desk, the keys are in its message box: loaded, reloaded, just started', async ({
  page,
}) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const listed = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.map((s) => s.id);
  const before = await listed();
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const cwd = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd, title: 'Arrive here', cols: 80, rows: 24 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  const box = page.locator('[data-chat-view] [data-chat-input]');
  try {
    await page.goto('/sessions');
    await page.evaluate(() => localStorage.setItem('vitrine.sessions.pane', 'chat'));
    await page.goto(`/sessions/${session.id}`);
    await expect(box).toBeFocused();
    await page.reload();
    await expect(box).toBeFocused();
    // Started from the dialog: the new session's box, not the page's hidden heading.
    await page.locator('[data-new-session]').first().click();
    const dialog = page.getByRole('dialog', { name: 'New session' });
    await dialog.getByRole('button', { name: 'Start session' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).not.toHaveURL(new RegExp(`/sessions/${session.id}`));
    await expect(box).toBeFocused();
    // A row of the list opened by a click keeps the focus, so j and k go on from it.
    await page.locator(`[data-session-link][href$="/${session.id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${session.id}`));
    await expect(box).not.toBeFocused();
  } finally {
    for (const id of await listed()) {
      if (!before.includes(id))
        await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
    }
  }
});
