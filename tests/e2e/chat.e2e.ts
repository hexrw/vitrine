// The chat view of a hosted session against the e2e server's daemon and its fake claude
// (tests/sessions-env.ts), with the transcript and Claude Code's MessageDisplay hook played by
// the test: Chat | Terminal and its key, the terminal kept as it was under the chat; earlier
// history from the transcript; a reply streamed line by line that ends as the transcript's block,
// never twice; a prompt from the box arriving once; one sent while Claude works waiting its turn;
// Interrupt as Esc; a phone's width. Then a long conversation read back from its top: an older
// page shows the moment it comes, with the row being read kept where it was; on the session's own
// page, Show asks for it at once, its newest part only.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, type Response, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  InboxResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { SESSIONS } from './fixture.ts';
import { pillOnChosen } from './segmented.ts';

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
    const divider = page.getByRole('separator', { name: 'Resize the list' });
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
    await expect(chat.locator('[data-chat-sent]', { hasText: 'hello chat' })).toBeVisible();
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await shows(page, 'reply: hello chat');
    expect((await screen(page)).split('reply: hello chat').length - 1).toBe(1);

    // While Claude works, a message waits its turn (as typed in the terminal), then runs.
    await views.getByRole('radio', { name: 'Chat' }).click();
    await box.fill('busy 3');
    await box.press('Enter');
    await expect.poll(async () => (await hosted())?.status).toBe('busy');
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

    // Interrupt sends Esc: the turn stops as in the terminal.
    await views.getByRole('radio', { name: 'Chat' }).click();
    await box.fill('work 20');
    await box.press('Enter');
    const interrupt = chat.getByRole('button', { name: 'Interrupt' });
    await expect(interrupt).toBeVisible({ timeout: 15_000 });
    await interrupt.click();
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
    // By keys alone: Enter opens the menu, the arrows reach the entry, Enter runs it.
    await barMore.focus();
    await page.keyboard.press('Enter');
    const showChat = page.getByRole('menuitem', { name: /Show the chat/ });
    await expect(showChat).toBeVisible();
    for (let i = 0; i < 6 && !(await showChat.evaluate((e) => e === document.activeElement)); i++) {
      await page.keyboard.press('ArrowDown');
    }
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
          content: [{ type: 'tool_result', tool_use_id: `toolu_${step}`, content: output }],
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

    // The session's own page: Show asks for the conversation at once, before the chat's code has
    // come, and only for its newest part (one read, no older page).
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
    const section = page.getByRole('region', { name: 'Conversation' });
    await section.getByRole('button', { name: 'Show' }).click();
    await expect.poll(() => asked.filter((q) => q.includes('after=0')).length).toBe(1);
    release();
    await expect(section.getByText('echo step-0300')).toBeVisible();
    expect(asked.filter((q) => q.includes('after=0'))).toHaveLength(1);
    expect(asked.filter((q) => q.includes('before='))).toEqual([]);
    await page.unroute(code);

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
    const ids = list.notifications.filter((n) => n.key === 'oven-e2e').map((n) => n.id);
    await page.request.post('/api/inbox/read', { data: { ids, read: true } });
    await page.request.post('/api/inbox/dismiss', { data: { ids } });
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
  expect(problems).toEqual([]);
});
