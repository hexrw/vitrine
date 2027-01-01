// How full each session's context is, and the Sessions list's two-line rows that show it: sessions
// resumed from invented transcripts (shaped as Claude Code 2.1.33x writes them) of chosen sizes,
// one with its cache expired long ago, one alive, and one with nothing to go on. Each row has its
// title alone on line 1 and its state in words, its facts, its context and its time on line 2; no
// pull request number (its sentence is in the title's tooltip); a running row is shaded; the
// context figure says its exact numbers in its accessible name; facts that do not fit go, line 2
// never wraps.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

const MIN = 60_000;
const encode = (cwd: string) => cwd.replace(/[^A-Za-z0-9-]/g, '-');

/** A transcript whose one request was sent at `sentAt`, its context `tokens`, cached for an hour. */
function transcript(id: string, cwd: string, sentAt: number, tokens: number): string {
  const iso = (ms: number) => new Date(ms).toISOString();
  const lines = [
    {
      type: 'user',
      sessionId: id,
      cwd,
      isSidechain: false,
      timestamp: iso(sentAt - 1000),
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content: 'Round the totals once' },
    },
    {
      type: 'api-request',
      sessionId: id,
      id: `req-${id}`,
      timestamp: iso(sentAt),
      querySource: 'repl_main_thread',
    },
    {
      parentUuid: 'p',
      isSidechain: false,
      message: {
        model: 'claude-opus-5-5',
        id: `msg-${id}`,
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: 'Done: the totals are rounded once.' }],
        usage: {
          input_tokens: 4,
          output_tokens: 30,
          cache_read_input_tokens: tokens - 1004,
          cache_creation_input_tokens: 1000,
          cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 },
        },
      },
      requestRef: `req-${id}`,
      promptCacheRequested: '1h',
      type: 'assistant',
      timestamp: iso(sentAt + 20_000),
      sessionId: id,
      cwd,
    },
  ];
  return lines.map((l) => `${JSON.stringify(l)}\n`).join('');
}

const SESSIONS = {
  big: {
    title: 'Coupon totals: round once, at the end of the cart, never per line',
    id: 'e2ec0e7e-0000-4000-8000-000000000001',
    tokens: 571_204,
    sentAgo: 180 * MIN,
  },
  small: {
    title: 'Search ranking',
    id: 'e2ec0e7e-0000-4000-8000-000000000002',
    tokens: 42_000,
    sentAgo: 5 * MIN,
  },
  other: {
    title: 'Tax report by region',
    id: 'e2ec0e7e-0000-4000-8000-000000000003',
    tokens: 520_000,
    sentAgo: 240 * MIN,
  },
} as const;
const FRESH = 'Fresh start';

const list = (page: Page) => page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
const row = (page: Page, title: string) =>
  list(page).locator('[data-session-row]', {
    has: page.locator('[data-row-title]', { hasText: title }),
  });

async function setup(page: Page) {
  const now = Date.now();
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const folder = join(dirname(dirname(shop)), 'claude', 'projects', encode(shop));
  mkdirSync(folder, { recursive: true });
  for (const s of Object.values(SESSIONS)) {
    writeFileSync(join(folder, `${s.id}.jsonl`), transcript(s.id, shop, now - s.sentAgo, s.tokens));
  }
  const made: HostedSession[] = [];
  const start = async (title: string, resume: string | null) => {
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title, resume, cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    const { session } = (await res.json()) as HostedSessionResponse;
    made.push(session);
    return session;
  };
  const big = await start(SESSIONS.big.title, SESSIONS.big.id);
  const small = await start(SESSIONS.small.title, SESSIONS.small.id);
  const other = await start(SESSIONS.other.title, SESSIONS.other.id);
  const fresh = await start(FRESH, null);
  // A page listening has the indexer read the transcripts: then each session's context is known.
  await page.goto('/sessions');
  await expect
    .poll(
      async () => {
        const body = (await (
          await page.request.get('/api/hosted-sessions', { headers })
        ).json()) as HostedSessionsResponse;
        return body.sessions.filter((s) => s.context).length;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(3);
  return {
    headers,
    shop,
    big,
    small,
    other,
    fresh,
    cleanup: async () => {
      for (const s of made) {
        await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
      }
      for (const s of Object.values(SESSIONS)) {
        rmSync(join(folder, `${s.id}.jsonl`), { force: true });
      }
    },
  };
}

test('two-line rows: the title alone, the state in words, the context, no pull request number', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  // A pull request on the big one's row, as the list would carry it from the board.
  await page.route('**/api/hosted-sessions', async (route) => {
    const res = await wholeAnswer(route);
    const body = (await res.json()) as HostedSessionsResponse;
    for (const one of body.sessions) {
      if (one.title !== SESSIONS.big.title) continue;
      one.pullRequest = {
        id: 'pr-42',
        forge: 'github',
        repoPath: 'example/shop',
        number: 42,
        url: 'https://github.com/example/shop/pull/42',
        title: 'Round coupons once',
        state: 'open',
        ciState: null,
        reviewState: null,
      };
    }
    await route.fulfill({ response: res, json: body });
  });
  const s = await setup(page);
  // A row shows the context from the first compaction reminder on: here 50%, below the big one's.
  await page.request.patch('/api/settings', { data: { compactRemindAt: 50 } });
  try {
    await page.goto('/sessions');
    const big = row(page, SESSIONS.big.title);
    await expect(big).toBeVisible({ timeout: 30_000 });

    // Line 1: the title alone, cut with an ellipsis; the whole of it and the pull request on hover.
    const title = big.locator('[data-row-title]');
    await expect(title).toHaveText(SESSIONS.big.title);
    await expect(title).toHaveAttribute('title', /Pull request #42/);
    await expect(big).not.toContainText('#42');

    // At rest it says what it said last; its state is the mark's. One warning at most before its
    // age, here the context's share with its exact numbers in its name.
    const facts = big.locator('[data-row-facts]');
    const state = big.locator('[data-row-state]');
    await expect(state).toHaveText('Done: the totals are rounded once.');
    await expect(state).toHaveAttribute('data-row-state', 'Idle');
    // One that has said nothing yet has its state in words.
    await expect(row(page, FRESH).locator('[data-row-state]')).toHaveText(
      /^(Idle|Working|Starting)/,
    );
    const meter = big.getByRole('img', { name: /^Context 571,204 of [\d,]+ tokens, \d+%$/ });
    await expect(meter).toBeVisible();
    await expect(meter).toHaveText(/^\d+%$/);
    expect(await facts.locator('> [data-row-warning]').count()).toBe(1);
    // Unknown: nothing, never a zero.
    await expect(row(page, FRESH).locator('[data-context-meter]')).toHaveCount(0);
    // Below the reminder: not on the row, but in its description and its tooltip.
    const calm = row(page, SESSIONS.small.title);
    await expect(calm.locator('[data-context-meter]')).toHaveCount(0);
    await expect(calm.locator('[data-session-link]')).toHaveAccessibleDescription(
      /Context 42,000 of [\d,]+ tokens, \d+%/,
    );
    await expect(calm.locator('[data-row-facts]')).toHaveAttribute('title', /Context 42,000 of /);

    // The title and the facts on one line, 36 px a quiet card. Its fill is its icon's colour and no
    // state's: the one that warns and the quiet one are laid on their own colour by the same share.
    const height = async (el: Locator) => Math.round((await el.boundingBox())?.height ?? 0);
    const small = row(page, SESSIONS.small.title);
    await expect(small.locator('[data-state-mark]').first()).toHaveAttribute(
      'data-state-mark',
      /^(idle|working)$/,
    );
    const two = (await small.locator('[data-line-second]:not(.sr-only)').count()) > 0;
    expect(await height(small)).toBe(two ? 52 : 36);
    const share = (el: Locator) =>
      el.evaluate((node) => getComputedStyle(node).getPropertyValue('--session-share').trim());
    expect(await share(small)).toBe('6%');
    expect(await share(big)).toBe('6%');

    // The age ends at the card's right edge, inside it, on every card the same.
    const edge = async (one: Locator) => {
      const [rowBox, timeBox] = [await one.boundingBox(), await one.locator('time').boundingBox()];
      if (!rowBox || !timeBox) throw new Error('no row');
      return Math.round(rowBox.x + rowBox.width - timeBox.x - timeBox.width);
    };
    expect(await edge(big)).toBe(10);
    expect(await edge(small)).toBe(10);
    await expect(meter).toBeInViewport();

    // A phone: one line each, nothing sideways.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/sessions');
    await expect(row(page, SESSIONS.big.title).locator('[data-context-meter]')).toBeVisible();
    const sideways = await list(page).evaluate((nav) => nav.scrollWidth - nav.clientWidth);
    expect(sideways).toBe(0);
    expect(problems).toEqual([]);
  } finally {
    await page.request.patch('/api/settings', { data: { compactRemindAt: 60 } });
    await page.unroute('**/api/hosted-sessions');
    await s.cleanup();
  }
});

test('a session that sleeps shows its context muted; the tooltip says what the number means', async ({
  page,
}) => {
  // The big one asleep, as the list would carry it: past the reminder, and nothing runs.
  let asleep = false;
  await page.route('**/api/hosted-sessions', async (route) => {
    const res = await wholeAnswer(route);
    const body = (await res.json()) as HostedSessionsResponse;
    for (const one of body.sessions) {
      if (!asleep || one.title !== SESSIONS.big.title) continue;
      one.state = 'sleeping';
      one.status = null;
    }
    await route.fulfill({ response: res, json: body });
  });
  const s = await setup(page);
  await page.request.patch('/api/settings', { data: { compactRemindAt: 50 } });
  try {
    const big = row(page, SESSIONS.big.title);
    const meter = big.locator('[data-context-meter]');
    const ink = (el: Locator) => el.evaluate((node) => getComputedStyle(node).color);

    await page.goto('/sessions');
    await expect(meter).toBeVisible({ timeout: 30_000 });
    // It runs: the number wears a warning colour, not the age's muted ink.
    expect(await ink(meter)).not.toBe(await ink(big.locator('time')));

    asleep = true;
    await page.reload();
    await expect(big.locator('[data-state-mark]').first()).toHaveAttribute(
      'data-state-mark',
      'sleeping',
      { timeout: 30_000 },
    );
    await expect(meter).toBeVisible();
    await expect(meter).toHaveAttribute('data-context-meter', /^(warn|full)$/);
    expect(await ink(meter)).toBe(await ink(big.locator('time')));
    await expect(meter).toHaveAttribute('title', /Past the first compaction reminder|Nearly full/);
  } finally {
    await page.request.patch('/api/settings', { data: { compactRemindAt: 60 } });
    await page.unroute('**/api/hosted-sessions');
    await s.cleanup();
  }
});

/** The chat of the open session, chosen with Chat | Terminal. */
async function showChat(page: Page) {
  const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
  await views.getByRole('radio', { name: 'Chat' }).click();
  return page.locator('[data-chat-view]');
}

test('the bar says the exact context; a costly send asks first, in place, by click and by Enter', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const s = await setup(page);
  try {
    await page.goto(`/sessions/${s.big.id}`);
    // The bar, in both views: tokens, window, share and how fresh.
    const bar = page.locator('[data-terminal-bar]');
    const figure = bar.getByRole('img', {
      name: /^Context 571,204 of [\d,]+ tokens, \d+%, as of (now|\d+[mhdw] ago)$/,
    });
    await expect(figure).toBeVisible({ timeout: 30_000 });
    await expect(figure).toHaveText(/^571k of \S+ · \d+%as of/);

    // The terminal: a notice with Compact and Dismiss; dismissed, it goes.
    const notice = page.getByRole('region', { name: 'The cache has expired' });
    await expect(notice).toContainText('Cache expired: all 571k tokens will be read again.');
    await expect(notice.getByRole('button', { name: 'Compact' })).toBeVisible();
    await notice.getByRole('button', { name: 'Dismiss' }).click();
    await expect(notice).toHaveCount(0);

    // The chat: the figure stays in the bar; the send asks first.
    const chat = await showChat(page);
    await expect(figure).toBeVisible();
    const box = chat.getByRole('textbox', { name: 'Message Claude' });
    const prompt = page.locator('[data-chat-view] [data-cold-confirm]');
    const footprint = page.locator('[data-chat-input]').locator('xpath=../..');
    await box.fill('Is the rounding done?');
    const before = await footprint.boundingBox();

    // By Enter: the send button turns into Send anyway, the rest floats over the box's top edge;
    // the box keeps its size and text.
    await box.press('Enter');
    const ask = chat.getByRole('group', { name: 'Send with the cache expired?' });
    await expect(ask).toBeVisible();
    await expect(chat.getByRole('alert')).toHaveText(
      'Cache expired: all 571k tokens will be read again. Enter again sends it.',
    );
    await expect(chat.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    const during = await footprint.boundingBox();
    expect(during?.height).toBe(before?.height);
    expect(during?.y).toBe(before?.y);
    await expect(box).toBeFocused();
    // Esc goes back; nothing was sent, the text is still there.
    await box.press('Escape');
    await expect(ask).toHaveCount(0);
    await expect(box).toHaveValue('Is the rounding done?');

    // By click: the same, the focus on Send anyway; Back keeps the text.
    await chat.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(ask).toBeVisible();
    await expect(chat.getByRole('button', { name: 'Send anyway' })).toBeFocused();
    await expect(ask.getByRole('button', { name: 'Compact first' })).toBeVisible();
    await ask.getByRole('button', { name: 'Back' }).click();
    await expect(prompt).toHaveCount(0);
    await expect(box).toHaveValue('Is the rounding done?');
    await expect(box).toBeFocused();

    // A phone, 390 and 430 wide: asking takes nothing from the box, which keeps its width and its
    // height (three buttons beside it narrowed it, and one line wrapped to two). Measured before
    // anything is sent: a turn under way puts Interrupt beside the box, and its going when the turn
    // ends widens the box whether or not the send asks.
    const working = chat.locator('[data-chat-interrupt]');
    const jumpBack = chat
      .getByRole('button', { name: 'Jump to the end' })
      .filter({ visible: true });
    for (const width of [390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await box.fill('Is the rounding done in the cart, once?');
      // A new width can leave the conversation short of its end for a moment, and the way back
      // to it beside the box: measured at the end, where the box has its own width.
      if ((await jumpBack.count()) > 0) await jumpBack.first().click();
      await expect(jumpBack).toHaveCount(0);
      await expect(working).toHaveCount(0);
      const rest = await box.boundingBox();
      await box.press('Enter');
      await expect(ask).toBeVisible();
      await expect(chat.getByRole('button', { name: 'Send anyway' })).toBeVisible();
      await expect(ask.getByRole('button', { name: 'Back' })).toBeInViewport();
      if ((await jumpBack.count()) > 0) await jumpBack.first().click();
      await expect(jumpBack).toHaveCount(0);
      await expect(ask).toBeVisible();
      await expect(working).toHaveCount(0);
      const asking = await box.boundingBox();
      expect([asking?.width, asking?.height]).toEqual([rest?.width, rest?.height]);
      await box.press('Escape');
      await expect(ask).toHaveCount(0);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await box.fill('Is the rounding done?');

    // Send anyway sends it.
    await chat.getByRole('button', { name: 'Send', exact: true }).click();
    await chat.getByRole('button', { name: 'Send anyway' }).click();
    await expect(box).toHaveValue('');
    await expect(
      chat.locator('[data-chat-sent]', { hasText: 'Is the rounding done?' }),
    ).toBeVisible();

    // A second Enter sends too.
    await box.fill('And the tax lines?');
    await box.press('Enter');
    await expect(ask).toBeVisible();
    await box.press('Enter');
    await expect(box).toHaveValue('');
    await expect(chat.locator('[data-chat-sent]', { hasText: 'And the tax lines?' })).toBeVisible();

    // The terminal's notice goes once a message is sent there.
    await page.goto(`/sessions/${s.other.id}`);
    const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
    await views.getByRole('radio', { name: 'Terminal' }).click();
    await expect(notice).toContainText('Cache expired: all 520k tokens will be read again.');
    await page.locator('.xterm-helper-textarea').focus();
    // The fake claude works for 3 s on "busy 3", as a turn would.
    await page.keyboard.type('busy 3');
    await page.keyboard.press('Enter');
    await expect(notice).toHaveCount(0);
    // Back to idle, it stays gone: that message was sent.
    await page.waitForTimeout(4000);
    await expect(notice).toHaveCount(0);
    expect(problems).toEqual([]);
  } finally {
    await s.cleanup();
  }
});

test('the send confirm: never beside Not sent or for a screen, one for a prompt carrying answers, and Compact first compacts and keeps the text', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const prompts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/chat/prompt')) {
      prompts.push(String((r.postDataJSON() as { text?: string }).text ?? ''));
    }
  });
  const s = await setup(page);
  const flag = join(s.shop, '.prompt-hook');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${s.big.id}`);
    const bar = page.locator('[data-terminal-bar]');
    await expect(bar.locator('[data-context-meter]')).toBeVisible({ timeout: 30_000 });
    const chat = await showChat(page);
    const box = chat.getByRole('textbox', { name: 'Message Claude' });
    const ask = chat.getByRole('group', { name: 'Send with the cache expired?' });
    const notice = page.locator('[data-screen-notice]');

    // A command that opens a screen of its own reaches no model: it goes without asking, and the
    // terminal shows for it.
    await box.fill('/status');
    const commands = chat.getByRole('listbox', { name: 'Commands and skills' });
    await expect(commands.getByRole('option').first()).toContainText('/status');
    await box.press('Enter');
    await expect(box).toHaveValue('/status ');
    await box.press('Enter');
    await expect(page.locator('[data-screen-shown]')).toContainText('Shown for /status');
    await expect(page.locator('[data-cold-confirm]')).toHaveCount(0);
    expect(prompts).toEqual(['/status ']);
    await page
      .locator('[data-screen-shown]')
      .getByRole('button', { name: 'Back to the chat' })
      .click();

    // A screen open: Enter says Not sent, and the confirm does not arm beside it.
    await expect(notice).toContainText('is open in the terminal');
    await box.fill('Is the rounding done?');
    await box.press('Enter');
    await expect(chat.locator('[data-chat-held]')).toContainText('Not sent');
    await expect(ask).toHaveCount(0);
    await expect(chat.getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
    await box.press('Enter');
    await expect(ask).toHaveCount(0);
    // Closed, the screen goes and the same send asks first, once.
    await notice.getByRole('button', { name: 'Close it (Esc)' }).click();
    await expect(notice).toHaveCount(0);
    await expect(ask).toHaveCount(0);
    await box.focus();
    await box.press('Enter');
    await expect(ask).toHaveCount(1);
    await expect(chat.locator('[data-chat-held]')).toHaveCount(0);
    // A screen opened while it asks (from elsewhere): the question goes, and does not come back
    // by itself once the screen closes.
    const typed = await page.request.post(`/api/hosted-sessions/${s.big.id}/chat/prompt`, {
      headers: s.headers,
      data: { text: '/status' },
    });
    expect(typed.status()).toBe(200);
    await expect(notice).toContainText('is open in the terminal');
    await expect(ask).toHaveCount(0);
    await notice.getByRole('button', { name: 'Close it (Esc)' }).click();
    await expect(notice).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(ask).toHaveCount(0);
    await box.focus();
    await box.press('Enter');
    await expect(ask).toHaveCount(1);

    // Compact first: the session's Compact (its dialog for a focus) runs, the text stays in the box.
    await ask.getByRole('button', { name: 'Compact first' }).click();
    const compact = page.getByRole('dialog', { name: /^Compact “/ });
    await compact.getByRole('textbox', { name: 'Focus' }).fill('the totals');
    await compact.getByRole('button', { name: 'Compact' }).click();
    await expect(compact).toHaveCount(0);
    await expect(ask).toHaveCount(0);
    await expect(box).toHaveValue('Is the rounding done?');
    // Really compacted: the session's context is the compaction's result now.
    await expect
      .poll(
        async () => {
          const body = (await (
            await page.request.get('/api/hosted-sessions', { headers: s.headers })
          ).json()) as HostedSessionsResponse;
          return body.sessions.find((x) => x.id === s.big.id)?.context?.tokens ?? 0;
        },
        { timeout: 30_000 },
      )
      .toBeLessThan(100_000);
    await expect(box).toHaveValue('Is the rounding done?');
    expect(prompts).toEqual(['/status ']);

    // Answers waiting for the next prompt, on another cold session: one confirm, one send, and the
    // prompt carries them.
    writeFileSync(flag, '');
    const other = (
      (await (
        await page.request.get('/api/hosted-sessions', { headers: s.headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((x) => x.id === s.other.id);
    const sid = other?.claudeSessionId ?? '';
    let question = '';
    await expect
      .poll(
        async () => {
          const res = await page.request.post(`/api/sessions/${sid}/records`, {
            data: { kind: 'question', text: 'Round per region or once?' },
          });
          if (res.status() === 201)
            question = ((await res.json()) as { record: { id: string } }).record.id;
          return res.status();
        },
        { timeout: 20_000 },
      )
      .toBe(201);
    const answered = await page.request.post('/api/hosted-sessions/answers', {
      headers: s.headers,
      data: { question, text: 'Once, at the end', via: 'next' },
    });
    expect(answered.status()).toBe(200);
    await page.goto(`/sessions/${s.other.id}`);
    await expect(chat.locator('[data-next-prompt]')).toContainText(
      'Your next prompt carries 1 answer',
    );
    await box.fill('And the tax lines?');
    await box.press('Enter');
    await expect(page.locator('[data-cold-confirm]')).toHaveCount(1);
    await box.press('Enter');
    await expect(box).toHaveValue('');
    await expect.poll(() => prompts.length).toBe(2);
    expect(prompts[1]).toBe('And the tax lines?');
    await expect(page.locator('[data-cold-confirm]')).toHaveCount(0);
    await expect(chat.locator('[data-next-prompt]')).toHaveCount(0, { timeout: 20_000 });
    await expect(chat.locator('[data-chat-context]').last()).toContainText(
      'Sent with this prompt: your answer to',
      { timeout: 20_000 },
    );
    await page.waitForTimeout(1000);
    expect(prompts).toHaveLength(2);
    expect(problems).toEqual([]);
  } finally {
    rmSync(flag, { force: true });
    await s.cleanup();
  }
});
