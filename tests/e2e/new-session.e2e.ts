// Starting sessions from the Sessions page's New session dialog, against the e2e server's session
// daemon and its fake claude (tests/sessions-env.ts): from a project heading's +, in a new
// worktree made as `claude --worktree` makes one, for a ticket typed by its key, in a repository
// whose origin is a bare repository beside it; the same name refused afterwards, that worktree
// offered instead; then "New session here" from a row, a known ticket naming the session.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { WORK_ITEMS } from './fixture.ts';

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

/** The terminal's text as drawn (xterm's DOM renderer, WebGL being off). */
const screen = (page: Page) =>
  page.evaluate(() => {
    const rows = document.querySelector<HTMLElement>('.xterm-rows');
    // biome-ignore lint/performance/useDomNodeTextContent: the rows' line breaks come from layout
    return rows?.innerText.replace(/\u00a0/g, ' ') ?? '';
  });

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.email=e2e@example.com',
      '-c',
      'user.name=E2E',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();

test('new sessions: a new worktree for a ticket from a project heading, then one here from a row', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));

  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const projects = async () =>
    ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse).projects;
  const shop = (await projects()).find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const work = dirname(shop);

  // kiosk: its origin a bare repository beside it, default branch main; one commit not pushed,
  // which a new worktree must not start from.
  const kiosk = join(work, 'kiosk');
  git(work, 'init', '-q', '--bare', '-b', 'main', join(work, 'kiosk.git'));
  git(work, 'clone', '-q', join(work, 'kiosk.git'), kiosk);
  git(kiosk, 'commit', '-q', '--allow-empty', '-m', 'first');
  git(kiosk, 'push', '-q', 'origin', 'main');
  git(kiosk, 'remote', 'set-head', 'origin', '--auto');
  git(kiosk, 'commit', '-q', '--allow-empty', '-m', 'local only');
  const remoteTip = git(kiosk, 'rev-parse', 'origin/main');

  const start = async (cwd: string, title: string) => {
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd, title, cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    return ((await res.json()) as HostedSessionResponse).session;
  };
  const made: HostedSession[] = [];
  // Its Claude session reporting makes kiosk a project Vitrine knows.
  made.push(await start(kiosk, 'Kiosk setup'));
  made.push(await start(shop, 'Coupon fix'));
  const listed = async (id: string) =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === id);
  const opened = () => {
    const id = page.url().split('/').pop() ?? '';
    return listed(id);
  };

  try {
    await expect
      .poll(async () => (await projects()).some((p) => p.name === 'kiosk'), { timeout: 15_000 })
      .toBe(true);
    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const group = (name: string) =>
      nav.locator('section[data-group]').filter({ hasText: new RegExp(`^${name}`) });
    await expect(group('kiosk').locator('[data-session-link]')).toHaveCount(1);
    const dialog = page.getByRole('dialog', { name: 'New session' });

    // The kiosk heading's +: the dialog opens on kiosk, where its sessions run: its folder.
    await group('kiosk').locator('h2').hover();
    await nav.getByRole('button', { name: 'New session in kiosk' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('kiosk');
    await expect(dialog.getByRole('radio', { name: 'Folder' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // A new worktree, from the origin's default branch, for a ticket typed by its key: the key
    // names the worktree (in lower case) and the session.
    await dialog.getByRole('radio', { name: 'New worktree' }).click();
    await expect(dialog.getByRole('textbox', { name: 'From' })).toHaveValue('origin/main');
    const ticket = dialog.getByRole('combobox', { name: 'Ticket' });
    await ticket.focus();
    await page.keyboard.type('kio-7');
    await expect(page.getByRole('option', { name: 'Use KIO-7' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('kio-7');
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('KIO-7');
    await expect(
      dialog.getByText(/\/kiosk\/\.claude\/worktrees\/kio-7, on a new branch worktree-kio-7$/),
    ).toBeVisible();
    // Enter on the ticket, the list closed, starts it: the worktree is made, Claude starts in it.
    await expect(ticket).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    await expect
      .poll(async () => screen(page), { timeout: 15_000 })
      .toMatch(/fake claude \S+ ready/);
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
    const tree = join(kiosk, '.claude', 'worktrees', 'kio-7');
    const inTree = await opened();
    if (inTree) made.push(inTree);
    expect(inTree?.cwd).toBe(tree);
    expect(inTree?.title).toBe('KIO-7');
    expect(existsSync(join(tree, 'claude.args'))).toBe(true);
    expect(git(tree, 'branch', '--show-current')).toBe('worktree-kio-7');
    expect(git(tree, 'rev-parse', 'HEAD')).toBe(remoteTip);
    await expect(group('kiosk').locator('[data-session-link][data-active="true"]')).toContainText(
      'KIO-7',
    );

    // The same name again is refused before anything is made; that worktree is there to choose,
    // a session running in it.
    await group('kiosk').locator('h2').hover();
    await nav.getByRole('button', { name: 'New session in kiosk' }).click();
    await dialog.getByRole('radio', { name: 'New worktree' }).click();
    await dialog.getByRole('textbox', { name: 'Name' }).fill('kio-7');
    await expect(
      dialog.getByText('A worktree named kio-7 already exists: choose it under Worktree.'),
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeDisabled();
    await dialog.getByRole('radio', { name: 'Worktree', exact: true }).click();
    await expect(dialog.getByRole('combobox', { name: 'Choose a worktree' })).toContainText(
      /kio-7.*In use/,
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // New session here, from a shop row's menu: shop, its folder; a known ticket names it.
    const shopRow = group('shop').locator('li').filter({ hasText: 'Coupon fix' });
    await shopRow.hover();
    await shopRow.getByRole('button', { name: /: more$/ }).click();
    await page.getByRole('menuitem', { name: 'New session here' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('shop');
    await expect(dialog.getByRole('radio', { name: 'Folder' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await dialog.getByRole('combobox', { name: 'Ticket' }).click();
    await page.getByRole('option', { name: new RegExp(WORK_ITEMS.checkout.key) }).click();
    const named = `${WORK_ITEMS.checkout.key} ${WORK_ITEMS.checkout.title}`;
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue(named);
    await dialog.getByRole('button', { name: 'Start session' }).click();
    await expect(page.locator('[data-terminal-title]')).toHaveText(named);
    const here = await opened();
    if (here) made.push(here);
    expect(here?.cwd).toBe(shop);
    await expect(group('shop').locator('[data-session-link][data-active="true"]')).toContainText(
      WORK_ITEMS.checkout.title,
    );
  } finally {
    for (const s of made) {
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
  }
  expect(problems).toEqual([]);
});
