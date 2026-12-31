// A session's wake-ups on the Sessions page (docs/scheduling.md), against the e2e server's session
// daemon and its fake claude: the session asks with `vitrine wake` as its Bash tool would; the
// pending wake-up shows on its row and in its bar with its time and what it will re-read at list
// price; Cancel from the row's menu with the mouse and with the keys; and a due wake-up wakes the
// session and types its note, marked as its own, the server's clock moved forward through its test
// clock (clock-skew) rather than waited for. One asked for in a branch starts the branch, and the
// pages of both say so. One that waits for a file says so on the row and the session's page, is
// cancelled there, and wakes the session once the file is there. And a session that archives itself
// (`vitrine session archive`, docs/sessions.md, "A session ends itself"): shown while its turn runs,
// taken back from the row's menu and on its page, then done once the turn has ended, with one
// notification in the Inbox.
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  SessionResponse,
} from '../../src/shared/types.ts';
import { startThread } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

const run = promisify(execFile);

async function api(page: Page) {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const list = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions;
  return {
    shop,
    list,
    start: async (title: string, resume: string) => {
      const res = await page.request.post('/api/hosted-sessions', {
        headers,
        data: { cwd: shop, title, resume, cols: 100, rows: 30 },
      });
      expect(res.status()).toBe(201);
      return ((await res.json()) as HostedSessionResponse).session;
    },
    remove: (id: string) => page.request.delete(`/api/hosted-sessions/${id}`, { headers }),
    /** Interrupt: the turn under way ends. */
    stop: (id: string) => page.request.post(`/api/hosted-sessions/${id}/chat/stop`, { headers }),
    keepAwake: (id: string) =>
      page.request.post(`/api/hosted-sessions/${id}/keep-awake`, { headers, data: { on: true } }),
    find: async (id: string) => (await list()).find((x) => x.id === id),
  };
}

/** `vitrine wake` as the session's Bash tool runs it: in its folder, with its environment. */
function wakeIn(shop: string, hosted: string, claudeId: string, args: string[]) {
  const root = dirname(dirname(shop));
  return run(
    join(process.cwd(), 'scripts', 'pinned-bun'),
    [join(process.cwd(), 'src', 'cli', 'main.ts'), 'wake', ...args],
    {
      cwd: shop,
      env: {
        PATH: process.env.PATH ?? '',
        ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
        HOME: root,
        VITRINE_HOME: join(root, 'vitrine'),
        CLAUDE_CONFIG_DIR: join(root, 'claude'),
        VITRINE_PROVIDER_SYNC: 'off',
        VITRINE_TERMINAL: hosted,
        CLAUDE_CODE_SESSION_ID: claudeId,
      },
    },
  );
}

test('a wake-up on the row and the bar, Cancel by mouse and by keys, and a due one wakes the session', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const s = await api(page);
  const root = dirname(dirname(s.shop));
  const skew = join(root, 'clock-skew');
  // A session resumed from an invented transcript (as Claude Code 2.1.33x writes one): its context
  // 420,000 tokens on Opus 5.5, its one-hour cache written three hours ago.
  const claudeId = 'e2ec0e7e-0000-4000-8000-0000000000a1';
  const iso = (ms: number) => new Date(ms).toISOString();
  const sentAt = Date.now() - 3 * 3_600_000;
  const folder = join(root, 'claude', 'projects', s.shop.replace(/[^A-Za-z0-9-]/g, '-'));
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `${claudeId}.jsonl`),
    [
      {
        type: 'user',
        sessionId: claudeId,
        cwd: s.shop,
        isSidechain: false,
        timestamp: iso(sentAt - 1000),
        promptSource: 'typed',
        origin: { kind: 'human' },
        message: { role: 'user', content: 'Deploy PR 412' },
      },
      {
        type: 'api-request',
        sessionId: claudeId,
        id: 'req-1',
        timestamp: iso(sentAt),
        querySource: 'repl_main_thread',
      },
      {
        parentUuid: 'p',
        isSidechain: false,
        message: {
          model: 'claude-opus-5-5',
          id: 'msg-1',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'Deployed; waiting for it to finish.' }],
          usage: {
            input_tokens: 4,
            output_tokens: 30,
            cache_read_input_tokens: 420_000 - 1004,
            cache_creation_input_tokens: 1000,
            cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 },
          },
        },
        requestRef: 'req-1',
        promptCacheRequested: '1h',
        type: 'assistant',
        timestamp: iso(sentAt + 20_000),
        sessionId: claudeId,
        cwd: s.shop,
      },
    ]
      .map((l) => `${JSON.stringify(l)}\n`)
      .join(''),
  );
  const made = await s.start('Deploy watch', claudeId);
  // A page listening has the indexer read the transcript: then its context is known.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sessions');
  await expect
    .poll(async () => {
      const found = await s.find(made.id);
      return found?.status === 'idle' ? (found.context?.tokens ?? 0) : 0;
    })
    .toBe(420_000);

  // The fake claude never works a turn, so its turn has always ended: without Keep awake the
  // clock would put it to sleep for its wake-up at the next tick, under the open menu.
  await s.keepAwake(made.id);

  const wake = (args: string[]) => wakeIn(s.shop, made.id, claudeId, args);

  try {
    const first = await wake(['--in', '2h', 'Check the deploy of PR 412']);
    expect(first.stdout).toContain('set for');
    expect(first.stdout).toContain('Context: 420k tokens');

    await page.goto(`/sessions/${made.id}`);
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const row = nav.locator(`[data-session-link][href$="/${made.id}"]`);
    // The row says it in its description (its tooltip); its line only once the wake-up is due.
    const WAKES = /Wakes .+, as it is, with its own note/;
    await expect(row).toHaveAccessibleDescription(
      /Wakes .+ \(in 2 h\), as it is, with its own note: “Check the deploy of PR 412”\./,
    );
    await expect(row).toHaveAccessibleDescription(
      /it re-reads 420k tokens, about \$3\.36 at list price\./,
    );
    // The bar: the time and what it re-reads.
    const bar = page.locator('[data-terminal-bar]');
    await expect(bar.locator('[data-wake-up-mark]')).toContainText('re-reads 420k ($3.36)');

    // Cancel from the row's menu, with the mouse.
    const menu = page.getByRole('menu');
    await row.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: /^Cancel the wake-up at / }).click();
    await expect(
      page.locator('[data-sonner-toast]', { hasText: 'Wake-up cancelled' }),
    ).toBeVisible();
    await expect(row).not.toHaveAccessibleDescription(WAKES);

    // Another, cancelled from the keys: Shift+F10 on the row, down to the entry, Enter.
    await wake(['--in', '3h', 'Look at the review']);
    await expect(row).toHaveAccessibleDescription(WAKES);
    await row.focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    const cancel = menu.getByRole('menuitem', { name: /^Cancel the wake-up at / });
    // Each press waits for the focus to move: a press sent before the last one landed starts
    // from the entry it just left, and the highlight falls short.
    for (let i = 0; i < 40; i++) {
      if ((await cancel.getAttribute('data-highlighted')) !== null) break;
      const before = await page.evaluateHandle(() => document.activeElement);
      await page.keyboard.press('ArrowDown');
      await page.waitForFunction((was) => document.activeElement !== was, before);
      await before.dispose();
    }
    await expect(cancel).toHaveAttribute('data-highlighted', '');
    await page.keyboard.press('Enter');
    await expect(row).not.toHaveAccessibleDescription(WAKES);

    // A due one: set ten minutes ahead, then the server's clock moves eleven minutes on.
    await wake(['--in', '10m', 'The deploy should be done: run the smoke check']);
    await expect(row).toHaveAccessibleDescription(WAKES);
    writeFileSync(skew, String(11 * 60_000));
    // The session gets its note as a prompt that begins with the marker (the fake claude echoes it;
    // the terminal wraps it at its width).
    await expect(page.locator('[data-terminal-bar]')).toBeVisible();
    await expect
      .poll(
        async () =>
          (
            await run(
              join(process.cwd(), 'scripts', 'pinned-bun'),
              [
                join(process.cwd(), 'src', 'cli', 'main.ts'),
                'session',
                'read',
                made.id,
                '--lines',
                '80',
              ],
              {
                env: {
                  PATH: process.env.PATH ?? '',
                  HOME: root,
                  VITRINE_HOME: join(root, 'vitrine'),
                  ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
                },
              },
            )
          ).stdout.replace(/\n/g, ''),
        { timeout: 30_000 },
      )
      .toMatch(
        /reply: \[Vitrine wake-up w-[0-9a-f]{8} · asked by this session at \d\d:\d\d · due \d\d:\d\d\] The deploy should be done: run the smoke check/,
      );
    await expect(row).not.toHaveAccessibleDescription(WAKES);
    expect(problems).toEqual([]);
  } finally {
    writeFileSync(skew, '0');
    await s.remove(made.id);
  }
});

test('one that waits for a file: on the row, on its page with Cancel, and woken once it is there', async ({
  page,
}) => {
  const s = await api(page);
  const thread = await startThread(page, 'e2e3a4ec', 'Report watch', []);
  const { hosted, claude } = thread.head;
  const report = join(s.shop, 'report-e2e.csv');
  const wait = (note: string) =>
    wakeIn(s.shop, hosted, claude, ['--when-file', 'report-e2e.csv', '--by', '6h', note]);
  try {
    // Without it the clock would put it to sleep once its cache is gone, under the open menu.
    await s.keepAwake(hosted);
    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const row = nav.locator(`[data-session-row="${hosted}"]`);
    // Its menu is open on a submenu as it asks: the entries the wait brings come above that one,
    // which stays under the pointer, open. Closed and opened again the menu has them.
    await expect(row).toContainText('Laid out.');
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'More', exact: true }).click();
    const inMore = page.getByRole('menuitem', { name: 'Remind me…' });
    await expect(inMore).toBeVisible();
    expect((await wait('Read the report')).stdout).toContain('waits for report-e2e.csv to appear');
    await expect(row).toContainText('Waits for report-e2e.csv to appear, until ');
    await page.waitForTimeout(500);
    await expect(inMore).toBeVisible();
    const cancel = page.getByRole('menuitem', { name: /^Cancel/ });
    await expect(cancel).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await row.click({ button: 'right' });
    await expect(cancel).toBeVisible();
    await page.keyboard.press('Escape');

    // Its page: what for, the last look, the note, and Cancel.
    await page.goto(`/s/${claude}`);
    const block = page.getByRole('region', { name: 'Scheduled' });
    await expect(block).toContainText('Waits for report-e2e.csv to appear, until ');
    await expect(block).toContainText('it is not there yet');
    await expect(block).toContainText('“Read the report”');
    await block.getByRole('button', { name: 'Cancel what it waits for' }).click();
    await expect(block).toHaveCount(0);

    // Again, and the file comes: the session gets its note, told what happened.
    await wait('Read the report now');
    writeFileSync(report, 'a,b\n');
    await expect.poll(async () => (await s.find(hosted))?.wakeUps?.length).toBe(0);
    await page.goto(`/sessions/${hosted}`);
    await expect(page.locator('[data-terminal-bar]')).toBeVisible();
    await expect(row).not.toContainText('Waits for');
  } finally {
    rmSync(report, { force: true });
    await thread.cleanup();
  }
});

test('a wake-up in a branch: Wake now starts the branch with the note, and each page says how it came', async ({
  page,
}) => {
  const HEAD = 'Nightly import watch';
  const s = await api(page);
  const thread = await startThread(page, 'e2e3a4eb', HEAD, []);
  try {
    // Without it the clock would put it to sleep for its wake-up, under the open menu.
    await s.keepAwake(thread.head.hosted);
    const set = await wakeIn(s.shop, thread.head.hosted, thread.head.claude, [
      '--in',
      '3h',
      '--as',
      'branch',
      'Check the nightly import',
    ]);
    expect(set.stdout).toContain('as a branch');
    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const row = nav.locator(`[data-session-link][href$="/${thread.head.hosted}"]`);
    await expect(row).toHaveAccessibleDescription(
      /Wakes .+, as a branch, with its own note: “Check the nightly import”\. A branch gets the note; the session itself is not woken\./,
    );
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Wake now with its note' }).click();
    await expect(
      page.locator('[data-sonner-toast]', { hasText: 'A branch started with its note' }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(row).not.toHaveAccessibleDescription(/Wakes .+, as a branch/);
    // The server reads whose branch it is, and what made it, from its transcript, a moment later.
    await expect
      .poll(
        async () => {
          const res = await page.request.get(`/api/sessions/${thread.head.claude}`);
          return ((await res.json()) as SessionResponse).branches?.map((b) => b.by) ?? [];
        },
        { timeout: 30_000 },
      )
      .toEqual(['wake']);

    // The original's page names the branch, the branch's the original.
    await page.goto(`/s/${thread.head.claude}`);
    const line = page.locator('[data-thread-line]');
    await expect(line).toContainText(`${HEAD} (branch) (woken as a branch)`, { timeout: 15_000 });
    await line.getByRole('link', { name: `${HEAD} (branch)` }).click();
    await expect(line).toContainText(`Woken as a branch of ${HEAD}`);
  } finally {
    await thread.cleanup();
  }
});

test('a session a plan limit stopped: its switch, its row says when it carries on, Cancel', async ({
  page,
}) => {
  const s = await api(page);
  const root = dirname(dirname(s.shop));
  const claudeId = 'e2ec0e7e-0000-4000-8000-0000000000c1';
  const folder = join(root, 'claude', 'projects', s.shop.replace(/[^A-Za-z0-9-]/g, '-'));
  mkdirSync(folder, { recursive: true });
  const at = (ms: number) => new Date(ms).toISOString();
  const line = { sessionId: claudeId, cwd: s.shop, isSidechain: false };
  // As Claude Code ends a turn a limit refused: one error entry with the window and its reset.
  writeFileSync(
    join(folder, `${claudeId}.jsonl`),
    [
      {
        ...line,
        type: 'user',
        uuid: 'u-1',
        timestamp: at(Date.now() - 60_000),
        message: { role: 'user', content: 'Build the coupon form' },
      },
      {
        ...line,
        type: 'assistant',
        uuid: 'e-1',
        timestamp: at(Date.now() - 30_000),
        error: 'rate_limit',
        isApiErrorMessage: true,
        quotaLimits: {
          status: 'rejected',
          resetsAt: Math.round(Date.now() / 1000) + 2 * 3600,
          rateLimitType: 'five_hour',
        },
        message: {
          role: 'assistant',
          model: '<synthetic>',
          content: [{ type: 'text', text: 'Limit reached' }],
        },
      },
    ]
      .map((l) => `${JSON.stringify(l)}\n`)
      .join(''),
  );
  const made = await s.start('Coupon form', claudeId);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${made.id}`);
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const row = nav.locator(`[data-session-link][href$="/${made.id}"]`);
    await expect.poll(async () => (await s.find(made.id))?.status).toBe('idle');
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'On its own' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Carry on after a limit' }).click();
    // The clock makes its wake-up at its next tick.
    await expect(nav).toContainText(/Stopped by the plan limit; carries on at /);
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Do not carry on after the limit' }).click();
    await expect(nav).not.toContainText('Stopped by the plan limit');
  } finally {
    await s.remove(made.id);
  }
});

test('a session archives itself: shown while its turn runs, Cancel, then archived with a notification', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const s = await api(page);
  const root = dirname(dirname(s.shop));
  // The fake claude's turn is waited out.
  test.setTimeout(120_000);
  const claudeId = 'e2ec0e7e-0000-4000-8000-0000000000b2';
  const folder = join(root, 'claude', 'projects', s.shop.replace(/[^A-Za-z0-9-]/g, '-'));
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `${claudeId}.jsonl`),
    `${JSON.stringify({
      type: 'user',
      sessionId: claudeId,
      cwd: s.shop,
      isSidechain: false,
      timestamp: new Date(Date.now() - 60_000).toISOString(),
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content: 'Wrap up the coupon form and archive' },
    })}\n`,
  );
  const made = await s.start('Coupon form', claudeId);
  const vitrine = (args: string[]) =>
    run(
      join(process.cwd(), 'scripts', 'pinned-bun'),
      [join(process.cwd(), 'src', 'cli', 'main.ts'), ...args],
      {
        cwd: s.shop,
        env: {
          PATH: process.env.PATH ?? '',
          ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
          HOME: root,
          VITRINE_HOME: join(root, 'vitrine'),
          CLAUDE_CONFIG_DIR: join(root, 'claude'),
          VITRINE_PROVIDER_SYNC: 'off',
          VITRINE_TERMINAL: made.id,
          CLAUDE_CODE_SESSION_ID: claudeId,
        },
      },
    );
  const archiveItself = () =>
    vitrine(['session', 'archive', '--why', 'Coupon form shipped, pull request merged']);
  /**
   * A turn of the fake claude, as a turn that asks would be: `work 25`, the longest it can, ended
   * by `ends`; `busy 10` ends by itself.
   */
  const works = async (prompt: 'work 25' | 'busy 10') => {
    await expect.poll(async () => (await s.find(made.id))?.status).toBe('idle');
    await vitrine(['session', 'prompt', made.id, prompt]);
    await expect.poll(async () => (await s.find(made.id))?.status).toBe('busy');
  };
  const ends = async () => {
    expect((await s.stop(made.id)).ok()).toBe(true);
    await expect.poll(async () => (await s.find(made.id))?.status).toBe('idle');
  };

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${made.id}`);
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const row = nav.locator(`[data-session-link][href$="/${made.id}"]`);
    const mark = nav.locator(`[data-session-row="${made.id}"] [data-self-control]`);
    await works('work 25');
    expect((await archiveItself()).stdout).toContain(
      'This session is archived once this turn has ended: end your turn now.',
    );
    await expect(mark).toHaveAccessibleName(
      'Archives itself once its turn has ended: “Coupon form shipped, pull request merged”. A prompt you send first cancels it.',
    );
    // Taken back from the row's menu.
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Cancel archiving itself' }).click();
    await expect(
      page.locator('[data-sonner-toast]', { hasText: 'It is not archived' }),
    ).toBeVisible();
    await expect(mark).toHaveCount(0);

    // Or from the button beside the words, on its row and in its bar.
    await archiveItself();
    const bar = page.getByRole('toolbar', { name: 'Session bar' });
    await expect(bar.getByRole('button', { name: 'Cancel archiving itself' })).toBeVisible();
    await nav.getByRole('button', { name: /^Cancel archiving itself: / }).click();
    await expect(mark).toHaveCount(0);
    await expect(bar.getByRole('button', { name: 'Cancel archiving itself' })).toHaveCount(0);
    await archiveItself();
    await bar.getByRole('button', { name: 'Cancel archiving itself' }).click();
    await expect(mark).toHaveCount(0);
    await ends();

    // Asked again, in the next turn: its page says so in the Scheduled block, with the same Cancel.
    await works('work 25');
    await archiveItself();
    await page.goto(`/s/${claudeId}`);
    const block = page.getByRole('region', { name: 'Scheduled' });
    await expect(block).toContainText('Archives itself once its turn has ended');
    await block.getByRole('button', { name: 'Cancel archiving itself' }).click();
    await expect(block).toHaveCount(0);
    expect((await s.find(made.id))?.archivedAt ?? null).toBeNull();
    await ends();

    // Asked for once more and left alone: the turn ends, and it is archived and asleep.
    await works('busy 10');
    await archiveItself();
    await expect
      .poll(async () => (await s.find(made.id))?.archivedWhy ?? null, { timeout: 45_000 })
      .toBe('self');
    await expect.poll(async () => (await s.find(made.id))?.state).toBe('sleeping');
    // Its kind alone: among the others it may stand in a day's folded line of quiet ones.
    await page.goto('/inbox?kind=archived');
    const notice = page
      .locator('li[data-notification]')
      .filter({ hasText: 'Coupon form archived itself' });
    await expect(notice).toHaveCount(1);
    expect(problems).toEqual([]);
  } finally {
    await s.remove(made.id);
  }
});
