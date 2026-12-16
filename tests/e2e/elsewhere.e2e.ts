// A session brought over from herdr whose Claude session now runs in a plain terminal window
// (docs/sessions.md, "Running elsewhere"): the import dialog, the Sessions page's row and its pane
// name that terminal, as the process table shows it, and never herdr. The e2e server's `ps` is a
// fake that prints the table this spec writes (tests/e2e/server.ts).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { HostedSessionsResponse, ProjectsResponse } from '../../src/shared/types.ts';

test('a herdr record whose session runs in a terminal window: where it runs, not herdr', async ({
  page,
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

  // Claude Code's live file for a process that runs (this one), and the process table: this
  // process in a shell in a kitty window.
  const table = join(root, 'ps-table');
  writeFileSync(
    table,
    [
      '  744     1 ??       /Applications/kitty.app/Contents/MacOS/kitty',
      '  910   744 ttys003  -zsh',
      `${process.pid}   910 ttys003  claude`,
      '',
    ].join('\n'),
  );
  const live = join(claude, 'sessions', 'e2e-where.json');
  mkdirSync(dirname(live), { recursive: true });
  writeFileSync(
    live,
    JSON.stringify({
      pid: process.pid,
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
  try {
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
    await row.click();
    // Never ran here: what to do first, where it runs, and, apart, where the record came from.
    await expect(page.getByText('Close it where it runs first')).toBeVisible();
    await expect(
      page.getByText(
        /^Running elsewhere: in kitty, since .*\(pid \d+, ttys003\)\. It has not run in Vitrine yet/,
      ),
    ).toBeVisible();
    await expect(page.getByText('Imported from herdr')).toBeVisible();
    await expect(page.getByText(/herdr or another terminal|in a herdr pane/)).toHaveCount(0);
  } finally {
    const { sessions } = (await (
      await page.request.get('/api/hosted-sessions', { headers })
    ).json()) as HostedSessionsResponse;
    for (const s of sessions.filter((x) => x.claudeSessionId === sid)) {
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
    for (const path of [live, table, herdr]) rmSync(path, { force: true });
  }
  expect(problems).toEqual([]);
});
