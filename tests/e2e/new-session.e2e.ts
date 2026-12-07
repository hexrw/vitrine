// Starting sessions from the Sessions page's New session dialog, against the e2e server's session
// daemon and its fake claude (tests/sessions-env.ts): from a project heading's +, in a new
// worktree made as `claude --worktree` makes one, for a ticket typed by its key, in a repository
// whose origin is a bare repository beside it; the same name refused afterwards, that worktree
// offered instead; the same ticket again picks its worktree, where Enter opens the session already
// there (the fields only a new session takes are not shown) and "Start another here" shows them,
// Enter then starting a second one with the prompt typed; then "New session here" from a row, a
// known ticket naming the session; a repository no project holds, under a broad project's folder, gets a
// new worktree; and a ticket whose sessions ran in two projects opens the dialog on its own page,
// on no project, and Esc leaves that page as it was.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  WorkItemResponse,
  WorkItemsResponse,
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

    // The kiosk heading's +: the dialog opens on kiosk, where its sessions run: its folder. Esc
    // gives the focus back to the +.
    const plus = nav.getByRole('button', { name: 'New session in kiosk' });
    await expect(plus).toBeVisible();
    await plus.click();
    await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('kiosk');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(plus).toBeFocused();
    await plus.click();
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
    // The Title field holds a title of one's own only: left empty, the key names the session.
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('');
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveAttribute(
      'placeholder',
      'KIO-7',
    );
    await expect(dialog.getByText('Enter makes the worktree and starts it there.')).toBeVisible();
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
    await plus.click();
    await dialog.getByRole('radio', { name: 'New worktree' }).click();
    await dialog.getByRole('textbox', { name: 'Name' }).fill('kio-7');
    await expect(dialog.getByText('A worktree named kio-7 already exists.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Choose it' }).click();
    await expect(dialog.getByRole('radio', { name: 'Worktree', exact: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(dialog.getByRole('combobox', { name: 'Choose a worktree' })).toContainText(
      /kio-7.*In use/,
    );
    await expect(dialog.getByText('“KIO-7” runs in this worktree.')).toBeVisible();
    // A base that names no commit: said by the field, Start off until it does.
    await dialog.getByRole('radio', { name: 'New worktree' }).click();
    await dialog.getByRole('textbox', { name: 'Name' }).fill('kio-8');
    await dialog.getByRole('textbox', { name: 'From' }).fill('no-such-branch');
    await expect(dialog.getByText('Not a branch or commit here: no-such-branch')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'From' }).fill('main');
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // The ticket again: its worktree is chosen, and says so; the session running there is what
    // Enter opens (one session per ticket), and nothing new starts.
    const pickKio7 = async () => {
      await dialog.getByRole('combobox', { name: 'Ticket' }).focus();
      await page.keyboard.type('kio-7');
      // Known by now (its session ran in a worktree named after it), or taken as typed.
      await expect(page.getByRole('option', { name: /KIO-7/ }).first()).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(dialog.getByRole('radio', { name: 'Worktree', exact: true })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(dialog.getByRole('combobox', { name: 'Choose a worktree' })).toContainText(
        'kio-7',
      );
      await expect(
        dialog.getByText('KIO-7 already has this worktree.', { exact: true }),
      ).toBeVisible();
      await expect(
        dialog.getByText('“KIO-7” runs in this worktree. Enter opens it.'),
      ).toBeVisible();
      await expect(
        dialog.getByText('Enter opens the session already in this worktree.'),
      ).toBeVisible();
      // Nothing to type that opening it would drop: those fields are for a new session.
      await expect(dialog.getByRole('textbox', { name: 'First prompt' })).toHaveCount(0);
      await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveCount(0);
      await expect(dialog.getByRole('checkbox', { name: 'Trust this folder' })).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Start session' })).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Start another here' })).toBeVisible();
    };
    const counted = async () =>
      (
        (await (
          await page.request.get('/api/hosted-sessions', { headers })
        ).json()) as HostedSessionsResponse
      ).sessions.length;
    const before = await counted();
    await page.goto('/sessions');
    await plus.click();
    await pickKio7();
    await expect(dialog.getByRole('combobox', { name: 'Ticket' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/sessions/${inTree?.id}$`));
    expect(await counted()).toBe(before);
    // Start another here: the fields for a new session show, the prompt focused, and Start is what
    // Enter does; Enter then starts a second session in the same worktree, with that prompt.
    await plus.click();
    await pickKio7();
    await dialog.getByRole('button', { name: 'Start another here' }).click();
    const promptField = dialog.getByRole('textbox', { name: 'First prompt' });
    await expect(promptField).toBeFocused();
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: 'Trust this folder' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeEnabled();
    await expect(dialog.getByRole('button', { name: 'Start another here' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Open it' })).toBeVisible();
    await expect(
      dialog.getByText('A second session starts in this worktree, beside “KIO-7”.'),
    ).toBeVisible();
    await expect(dialog.getByText('Enter starts a second session in this worktree.')).toBeVisible();
    const secondPrompt = 'check the receipt totals';
    await page.keyboard.type(secondPrompt);
    await dialog.getByRole('textbox', { name: 'Title' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    await expect.poll(async () => (await opened())?.id).not.toBe(inTree?.id);
    const again = await opened();
    if (again) made.push(again);
    expect(again?.cwd).toBe(tree);
    await expect
      .poll(() => readFileSync(join(tree, 'claude.args'), 'utf8').split('\n'), { timeout: 15_000 })
      .toContain(secondPrompt);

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
    await expect(dialog.getByRole('combobox', { name: 'Ticket' })).toContainText(
      WORK_ITEMS.checkout.title,
    );
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveAttribute(
      'placeholder',
      'The ticket’s key and title',
    );
    await dialog.getByRole('button', { name: 'Start session' }).click();
    await expect(page.locator('[data-terminal-title]')).toHaveText(named);
    const here = await opened();
    if (here) made.push(here);
    expect(here?.cwd).toBe(shop);
    await expect(group('shop').locator('[data-session-link][data-active="true"]')).toContainText(
      WORK_ITEMS.checkout.title,
    );

    // A repository no project holds, under a broad project's folder: Another folder, typed with
    // ~, offers its worktrees, and a new one is made in its checkout.
    made.push(await start(work, 'Notes in the work folder'));
    const tool = join(work, 'tool');
    git(work, 'init', '-q', '--bare', '-b', 'main', join(work, 'tool.git'));
    git(work, 'clone', '-q', join(work, 'tool.git'), tool);
    git(tool, 'commit', '-q', '--allow-empty', '-m', 'first');
    git(tool, 'push', '-q', 'origin', 'main');
    git(tool, 'remote', 'set-head', 'origin', '--auto');
    await expect
      .poll(async () => (await projects()).some((p) => p.name === 'work'), { timeout: 15_000 })
      .toBe(true);
    await page.locator('[data-new-session]').click();
    const projectBox = dialog.getByRole('combobox', { name: 'Project' });
    await projectBox.focus();
    await page.keyboard.type('another');
    await page.keyboard.press('Enter');
    // Typed at once, while the list fades out: every key lands in the path field.
    await page.keyboard.type('~/work/nowhere');
    const folderField = dialog.getByRole('textbox', { name: 'Folder' });
    await expect(folderField).toBeFocused();
    await expect(folderField).toHaveValue('~/work/nowhere');
    await expect(dialog.getByText(`No such folder: ${join(work, 'nowhere')}`)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeDisabled();
    await folderField.fill('~/work/tool');
    await expect(dialog.getByText('Project: work')).toBeVisible();
    await dialog.getByRole('radio', { name: 'New worktree' }).click();
    await expect(dialog.getByRole('textbox', { name: 'From' })).toHaveValue('origin/main');
    await dialog.getByRole('textbox', { name: 'Name' }).fill('t-1');
    await dialog.getByRole('button', { name: 'Start session' }).click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    const toolTree = join(tool, '.claude', 'worktrees', 't-1');
    await expect.poll(async () => (await opened())?.cwd).toBe(toolTree);
    const inTool = await opened();
    if (inTool) made.push(inTool);
    expect(git(toolTree, 'branch', '--show-current')).toBe('worktree-t-1');

    // A ticket whose sessions ran in two projects (shop, and catalog under a folder named after
    // it): its page opens the dialog right there, on no project, the ticket picked, Start off
    // until one is; Esc leaves the page as it was, its button focused.
    const elsewhere = join(work, 'catalog', '.claude', 'worktrees', 'shop-51');
    mkdirSync(elsewhere, { recursive: true });
    made.push(await start(elsewhere, 'Gift message, catalog side'));
    const items = ((await (await page.request.get('/api/work-items')).json()) as WorkItemsResponse)
      .workItems;
    const checkout = items.find((w) => w.key === WORK_ITEMS.checkout.key);
    if (!checkout) throw new Error(`no work item ${WORK_ITEMS.checkout.key}`);
    await expect
      .poll(
        async () =>
          (
            (await (
              await page.request.get(`/api/work-items/${checkout.id}`)
            ).json()) as WorkItemResponse
          ).sessions.some((s) => s.cwd === elsewhere),
        { timeout: 15_000 },
      )
      .toBe(true);
    await page.goto(`/w/${checkout.id}`);
    const newHere = page.getByRole('button', { name: 'New session' });
    await newHere.click();
    await expect(projectBox).toContainText('Choose a project');
    await expect(page).toHaveURL(new RegExp(`/w/${checkout.id}$`));
    await expect(dialog.getByRole('combobox', { name: 'Ticket' })).toContainText(
      WORK_ITEMS.checkout.key,
    );
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeDisabled();
    await projectBox.click();
    await page.getByRole('option', { name: /^shop/ }).click();
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/w/${checkout.id}$`));
    await expect(newHere).toBeFocused();
  } finally {
    for (const s of made) {
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
  }
  expect(problems).toEqual([]);
});
