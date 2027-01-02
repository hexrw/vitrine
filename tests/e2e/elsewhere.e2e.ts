// A session brought over from herdr whose Claude session now runs in a plain terminal window
// (docs/sessions.md, "Running elsewhere"): the import dialog, the Sessions page's row and its pane
// name that terminal, as the process table shows it, and never herdr. The e2e server's `ps` is a
// fake that prints the table this spec writes (tests/e2e/server.ts). And one that is not in
// Vitrine: its page says why it cannot be written to while it runs elsewhere, and offers Continue in
// Vitrine once it ended there.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import type {
  HostedSessionsResponse,
  ProjectsResponse,
  SessionResponse,
} from '../../src/shared/types.ts';
import { undoneAfterEachTest } from './after-test.ts';
import { hostedHeaders, hostedSessions, otherProcess } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);
const afterTest = undoneAfterEachTest();

test('a herdr record whose session runs in a terminal window: where it runs, not herdr', async ({
  page,
  browser,
  baseURL,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  const claude = join(root, 'claude');
  const sid = '5a0f3c1e-77aa-4d2b-9c11-0000000000c1';

  // Claude Code's live file for a process that runs, and the process table: that process in a
  // shell in a kitty window.
  const other = otherProcess();
  const table = join(root, 'ps-table');
  writeFileSync(
    table,
    [
      '  744     1 ??       /Applications/kitty.app/Contents/MacOS/kitty',
      '  910   744 ttys003  -zsh',
      `${other.pid}   910 ttys003  claude`,
      '',
    ].join('\n'),
  );
  const live = join(claude, 'sessions', 'e2e-where.json');
  mkdirSync(dirname(live), { recursive: true });
  writeFileSync(
    live,
    JSON.stringify({
      pid: other.pid,
      sessionId: sid,
      cwd: shop,
      startedAt: Date.now() - 600_000,
      status: 'idle',
    }),
  );
  // herdr still lists the pane the session once ran in.
  const herdr = join(root, 'no-herdr');
  const panes = {
    result: {
      panes: [
        {
          agent: 'claude',
          agent_session: { agent: 'claude', value: sid },
          cwd: shop,
          label: 'Invoice export',
          pane_id: 'w9:p1',
        },
      ],
    },
  };
  writeFileSync(herdr, `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify(panes)}\nEOF\n`, { mode: 0o755 });

  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const cleanUp = afterTest(async () => {
    const { sessions } = (await (
      await page.request.get('/api/hosted-sessions', { headers })
    ).json()) as HostedSessionsResponse;
    for (const s of sessions.filter((x) => x.claudeSessionId === sid)) {
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
    for (const path of [live, table, herdr]) rmSync(path, { force: true });
    other.end();
  });
  // herdr is on the machine now: its import is in Settings.
  await page.goto('/settings?q=herdr');
  await page.getByRole('main').getByRole('button', { name: 'Import from herdr' }).click();
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByText(
      /^Running elsewhere: in kitty, since .*\(pid \d+, ttys003\)\. Close it there before waking it here\.$/,
    ),
  ).toBeVisible();
  await expect(dialog.getByText(/running in herdr/i)).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Invoice export' }).check();
  await dialog.getByRole('button', { name: 'Import 1 session' }).click();
  await expect(dialog).toBeHidden();

  await page.goto('/sessions');
  const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
  const row = nav.locator('[data-session-link]', { hasText: 'Invoice export' });
  await expect(row).toContainText('Running elsewhere: in kitty');
  // On a phone the row says what can be done with it, too.
  const phone = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const small = await phone.newPage();
    await small.goto('/sessions');
    await expect(small.locator('[data-session-link]', { hasText: 'Invoice export' })).toContainText(
      'Running elsewhere: in kitty · read and answer here',
    );
  } finally {
    await phone.close();
  }
  await row.click();
  // Never ran here: what to do first, where it runs, and, apart, where the record came from.
  await expect(page.getByText('Close it where it runs first')).toBeVisible();
  await expect(
    page
      .getByRole('main')
      .getByText(
        /^Running elsewhere: in kitty, since .*\(pid \d+, ttys003\)\. It has not run in Vitrine yet/,
      ),
  ).toBeVisible();
  await expect(page.getByText('Imported from herdr')).toBeVisible();
  await expect(page.getByText(/herdr or another terminal|in a herdr pane/)).toHaveCount(0);
  await cleanUp();
  expect(problems).toEqual([]);
});

test('a session not in Vitrine: why it cannot be written to while it runs elsewhere, and Continue in Vitrine once it ended', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const claude = join(dirname(dirname(shop)), 'claude');
  const sid = '5a0f3c1e-77aa-4d2b-9c11-0000000000c2';

  // Its transcript, and Claude Code's live file for a process that runs.
  const other = otherProcess();
  const folder = join(claude, 'projects', shop.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(folder, { recursive: true });
  const common = {
    isSidechain: false,
    cwd: shop,
    sessionId: sid,
    timestamp: new Date(Date.now() - 600_000).toISOString(),
    entrypoint: 'cli',
  };
  const lines = [
    {
      ...common,
      type: 'user',
      uuid: 'c2-1',
      message: { role: 'user', content: 'Sort the parcels by weight' },
      promptSource: 'typed',
      origin: { kind: 'human' },
    },
    { type: 'custom-title', customTitle: 'Parcel sorting', sessionId: sid },
  ];
  writeFileSync(join(folder, `${sid}.jsonl`), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const live = join(claude, 'sessions', 'e2e-not-hosted.json');
  mkdirSync(dirname(live), { recursive: true });
  writeFileSync(
    live,
    JSON.stringify({
      pid: other.pid,
      sessionId: sid,
      cwd: shop,
      startedAt: Date.now() - 600_000,
      status: 'idle',
    }),
  );
  const status = async () => {
    const res = await page.request.get(`/api/sessions/${sid}`);
    return res.ok() ? ((await res.json()) as SessionResponse).session.status : null;
  };

  const cleanUp = afterTest(async () => {
    rmSync(live, { force: true });
    other.end();
    const headers = await hostedHeaders(page);
    for (const s of (await hostedSessions(page)).filter((x) => x.claudeSessionId === sid)) {
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
  });
  await expect.poll(status, { timeout: 15_000 }).toBe('idle');
  await page.goto(`/s/${sid}`);
  const showConversation = async () => {
    await page
      .getByRole('tablist', { name: 'On this page' })
      .getByRole('tab', { name: /^Conversation/ })
      .click();
    const section = page.getByRole('region', { name: 'Conversation' });
    await section.getByRole('button', { name: 'Show', exact: true }).click();
    return section;
  };
  const section = await showConversation();
  await expect(section.getByText('Sort the parcels by weight')).toBeVisible();
  // In the box's place: where it runs, what can be done here, and the way on, not yet open.
  const line = section.locator('[data-cannot-type]');
  await expect(line).toHaveAttribute('data-cannot-type', 'elsewhere');
  await expect(line).toContainText(
    /Running elsewhere.*Here you can read it and answer its questions/,
  );
  const go = section.getByRole('button', { name: 'Continue in Vitrine' });
  await expect(go).toBeDisabled();
  await expect(section.getByRole('textbox')).toHaveCount(0);
  // Its page's menu has it too, saying what to do first.
  await page.getByRole('button', { name: 'More for this session' }).click();
  await expect(page.getByRole('menuitem', { name: /^Continue in Vitrine/ })).toContainText(
    'Running elsewhere: close it there first',
  );
  await page.keyboard.press('Escape');

  // Claude Code ends there: the same place offers it, and pressing it hosts the same session.
  rmSync(live, { force: true });
  await expect.poll(status, { timeout: 15_000 }).toBe('ended');
  await expect(line).toHaveAttribute('data-cannot-type', 'ended');
  await expect(go).toBeEnabled();
  await go.click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  const id = page.url().split('/').pop();
  const made = (await hostedSessions(page)).filter((s) => s.claudeSessionId === sid);
  expect(made.map((s) => [s.id, s.cwd, s.origin])).toEqual([[id, shop, 'resume']]);
  await cleanUp();
  expect(problems).toEqual([]);
});
