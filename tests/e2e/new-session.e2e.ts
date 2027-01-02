// Starting sessions from the Sessions page's New session dialog, against the e2e server's session
// daemon and its fake claude (tests/sessions-env.ts): from a project heading's +, in a new
// worktree made as `claude --worktree` makes one, for a ticket typed by its key, in a repository
// whose origin is a bare repository beside it; the same name refused afterwards, that worktree
// offered instead; the same ticket again picks its worktree, where Enter opens the session already
// there (the fields only a new session takes are not shown) and "Start another here" shows them,
// Enter then starting a second one with the prompt typed; then "New session here" from a row, a
// known ticket naming the session; a repository no project holds, under a broad project's folder, gets a
// new worktree; and a ticket whose sessions ran in two projects opens the dialog on its own page,
// on no project, and Esc leaves that page as it was. Then resuming: the project chosen above the
// tabs lists its sessions on Resume, a ticket key only another project's session names is offered
// under its own heading, All projects groups them by project and stays a Resume choice, and a
// session whose worktree was removed resumes in the repository's checkout, saying so. Keys typed
// right after choosing Resume, by a click or the arrow keys, go to its search; a session whose
// Claude runs in another terminal is held back, and chosen, says to close it there. The project the
// dialog opened on stays while sessions of other projects start.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { SDK_OFF } from '../../src/shared/start-options.ts';
import { ticketStartPrompt } from '../../src/shared/ticket-start.ts';
import type {
  HostedSession,
  HostedSessionCreate,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  StartOptionsResponse,
  WorkItemResponse,
  WorkItemsResponse,
} from '../../src/shared/types.ts';
import { WORK_ITEMS } from './fixture.ts';
import { hostedHeaders, openWhere, otherProcess } from './hosted.ts';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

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
    const whereButton = dialog.locator('[data-where-fact]');
    await expect(whereButton).toHaveAccessibleName(/^Where: Folder /);

    // What Claude starts on comes first, with the focus, 14 px on four lines; under it one group,
    // a row for each: the project, where, the team, the session's type, the model, the permissions,
    // the ticket.
    const firstPrompt = dialog.getByRole('textbox', { name: 'First prompt' });
    await expect(firstPrompt).toBeFocused();
    await expect(firstPrompt).toHaveCSS('font-size', '14px');
    const facts = dialog.locator('[data-start-facts]');
    await expect(facts.getByRole('combobox', { name: 'Project' })).toBeVisible();
    await expect(facts.getByRole('combobox', { name: 'Team' })).toContainText('None');
    await expect(facts.getByRole('combobox', { name: 'Session type' })).toContainText(
      'Short-living',
    );
    await expect(facts.getByRole('combobox', { name: 'Model' })).toContainText('Default model');
    await expect(facts.getByRole('combobox', { name: 'Permissions' })).toBeVisible();
    await expect(facts.getByRole('combobox', { name: 'Ticket' })).toContainText('No ticket');
    // Measured once the dialog has opened: it grows to its size.
    await dialog.evaluate((el) =>
      Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(() => undefined),
    );
    const above = await firstPrompt.boundingBox();
    const place = await facts.boundingBox();
    expect((above?.y ?? 9999) + (above?.height ?? 0)).toBeLessThanOrEqual(place?.y ?? 0);
    // One under the other, each 40 px high and as wide as the group, a hairline round them.
    const rows = await facts.locator('button:not([data-combo-clear])').evaluateAll((all) =>
      all.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
    expect(rows).toHaveLength(7);
    for (const [i, row] of rows.entries()) {
      expect(Math.abs(row.height - 40)).toBeLessThanOrEqual(1);
      expect(Math.abs(row.width - ((place?.width ?? 0) - 2))).toBeLessThanOrEqual(1);
      if (i > 0) expect(row.y).toBeGreaterThanOrEqual((rows[i - 1]?.y ?? 9999) + 39);
    }
    await expect(facts).toHaveCSS('border-top-left-radius', '12px');
    // A known project's folder is trusted: nothing is asked of it.
    await expect(dialog.getByRole('checkbox', { name: 'Trust this folder' })).toHaveCount(0);
    // Where's choices, by the keyboard alone: Enter on its button opens them.
    await whereButton.focus();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('radio', { name: 'Folder' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // The title is in Start options, closed.
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveCount(0);
    await dialog.getByTestId('start-options').click();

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
    // The First prompt holds what the session starts on (the setting's words, no title or link
    // known for a key typed), said by the line under it.
    const startWords = ticketStartPrompt({ key: 'KIO-7' }) ?? '-';
    await expect(dialog.getByRole('textbox', { name: 'First prompt' })).toHaveValue(startWords);
    await expect(dialog.getByText(/^Starts on the ticket right away\./)).toBeVisible();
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
    // It started on the ticket at once: the server made the same words its first prompt.
    expect(readFileSync(join(tree, 'claude.args'), 'utf8').split('\n')).toContain(startWords);
    expect(git(tree, 'branch', '--show-current')).toBe('worktree-kio-7');
    expect(git(tree, 'rev-parse', 'HEAD')).toBe(remoteTip);
    await expect(group('kiosk').locator('[data-session-link][data-active="true"]')).toContainText(
      'KIO-7',
    );

    // The same name again is refused before anything is made; that worktree is there to choose,
    // a session running in it.
    await plus.click();
    await openWhere(dialog);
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
    await expect(dialog.getByTestId('start-options')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeEnabled();
    await expect(dialog.getByRole('button', { name: 'Start another here' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Open it' })).toBeVisible();
    await expect(
      dialog.getByText('A second session starts in this worktree, beside “KIO-7”.'),
    ).toBeVisible();
    await expect(dialog.getByText('Enter starts a second session in this worktree.')).toBeVisible();
    const secondPrompt = 'check the receipt totals';
    await page.keyboard.type(secondPrompt);
    // Enter in the first prompt starts it, as it sends in the chat.
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    await expect.poll(async () => (await opened())?.id).not.toBe(inTree?.id);
    const again = await opened();
    if (again) made.push(again);
    expect(again?.cwd).toBe(tree);
    await expect
      .poll(() => readFileSync(join(tree, 'claude.args'), 'utf8').split('\n'), { timeout: 15_000 })
      .toContain(secondPrompt);

    // Its chat shows the prompt it was started with, though Claude Code has written no transcript
    // yet; after a reload too.
    const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
    await views.getByRole('radio', { name: 'Chat' }).click();
    const first = page.locator('[data-chat-view] [data-chat-sent]');
    await expect(first).toContainText(secondPrompt);
    await expect(first).toHaveAttribute('data-chat-sent', /^(starting|sent)$/);
    await expect(page.locator('[data-chat-empty]')).toHaveCount(0);
    await page.reload();
    await expect(first).toContainText(secondPrompt);
    await expect(page.locator('[data-chat-empty]')).toHaveCount(0);
    await views.getByRole('radio', { name: 'Terminal' }).click();

    // New session here, from a shop row's menu: shop, its folder; a known ticket names it.
    const shopRow = group('shop').locator('li').filter({ hasText: 'Coupon fix' });
    await shopRow.hover();
    await shopRow.getByRole('button', { name: /: more$/ }).click();
    // It stays open: the session page opened just before does not move the focus to its heading.
    const rowMenu = page.getByRole('menu');
    await expect(rowMenu).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(rowMenu).toBeVisible();
    await page.getByRole('menuitem', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New session here' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('shop');
    await expect(whereButton).toHaveAccessibleName(/^Where: Folder /);
    await dialog.getByTestId('start-options').click();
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
    await openWhere(dialog);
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
    const newHere = page
      .getByRole('main')
      .getByRole('button', { name: 'New session', exact: true });
    await newHere.click();
    // Opened on a ticket, the dialog shows it and stands on it, where Enter starts.
    await expect(dialog.getByRole('combobox', { name: 'Ticket' })).toBeFocused();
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

/**
 * A transcript where Claude Code keeps it: the project folder of the folder it started in. A
 * prompt, then (when given) a reply long enough to be its report, on a branch when given.
 */
function transcript(
  claude: string,
  id: string,
  cwd: string,
  title: string,
  prompt: string,
  { branch = null, said = null }: { branch?: string | null; said?: string | null } = {},
) {
  const dir = join(claude, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const common = { isSidechain: false, cwd, sessionId: id, timestamp: at, entrypoint: 'cli' };
  const lines = [
    {
      ...common,
      type: 'user',
      message: { role: 'user', content: prompt },
      promptSource: 'typed',
      origin: { kind: 'human' },
      ...(branch ? { gitBranch: branch } : {}),
    },
    ...(said
      ? [
          {
            ...common,
            type: 'assistant',
            message: {
              id: `msg_${id.slice(-4)}`,
              role: 'assistant',
              content: [{ type: 'text', text: said }],
            },
          },
        ]
      : []),
    { type: 'custom-title', customTitle: title, sessionId: id },
  ];
  writeFileSync(join(dir, `${id}.jsonl`), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
}

test('resuming: the project chosen above lists its sessions, a ticket found in another project, a removed worktree', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  const catalog = projects.find((p) => p.name === 'catalog')?.roots[0]?.path;
  if (!shop || !catalog) throw new Error('no folder for shop or catalog');
  // Claude Code's folder, beside the projects' (tests/e2e/seed.ts).
  const claude = join(dirname(dirname(shop)), 'claude');
  // A session that worked in a worktree of shop removed since, never imported to the board; and one
  // in catalog for a ticket no shop session names.
  const gone = '5a0f3c1e-77aa-4d2b-9c11-0000000000a1';
  const elsewhere = '5a0f3c1e-77aa-4d2b-9c11-0000000000a2';
  const tree = join(shop, '.claude', 'worktrees', 'shop-77');
  const branch = 'feat/shop-77-gift-message';
  // The branch the removed worktree had is still in the repository; the checkout has its own.
  git(shop, 'branch', branch);
  const head = git(shop, 'branch', '--show-current');
  transcript(
    claude,
    gone,
    tree,
    'SHOP-77 Gift message on the receipt',
    'Print the gift message on the receipt',
    { branch },
  );
  transcript(claude, elsewhere, catalog, 'KIO-31 Catalog import', 'Import the spring catalog');
  // One whose report alone says "lighthouse".
  const reported = '5a0f3c1e-77aa-4d2b-9c11-0000000000a3';
  transcript(claude, reported, catalog, 'Spring banner', 'Make the spring banner', {
    said: `The banner now shows a lighthouse over the bay. ${'Its colours follow the season. '.repeat(8)}`,
  });
  // One whose title takes two lines on a phone.
  const long = 'Compare the spring catalog with last year and list the changes';
  transcript(claude, '5a0f3c1e-77aa-4d2b-9c11-0000000000a4', catalog, long, 'Compare them');
  let resumed: string | null = null;

  try {
    // On a phone: the tabs above the project and the search, nothing wider than the screen; the
    // keys go from the tabs to the project, then to the tab's search; Esc gives the focus back.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/sessions');
    const opener = page.locator('[data-new-session]:visible').first();
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'New session' });
    const projectBox = dialog.getByRole('combobox', { name: 'Project' });
    const resumeTab = dialog.getByRole('tab', { name: 'Resume' });
    const search = dialog.getByRole('combobox', { name: 'Session to resume' });
    // Keys alone: the tabs, an arrow to Resume, Tab to the project and to the search.
    await dialog.getByRole('tab', { name: 'New' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(resumeTab).toBeFocused();
    await expect(resumeTab).toHaveAttribute('aria-selected', 'true');
    // The tab's panel takes no focus of its own: Tab goes straight to its first control.
    await page.keyboard.press('Tab');
    await expect(projectBox).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(search).toBeFocused();
    const top = async (l: typeof projectBox) => (await l.boundingBox())?.y ?? Number.NaN;
    expect(await top(dialog.getByRole('tablist'))).toBeLessThan(await top(projectBox));
    expect(await top(projectBox)).toBeLessThan(await top(search));
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    // A long title there takes two lines and is not cut.
    await projectBox.click();
    await page.getByRole('option', { name: 'All projects' }).click();
    await search.fill('spring catalog with last year');
    const title = dialog.locator('[data-resume-title]').filter({ hasText: long });
    await expect(title).toBeVisible();
    const lines = await title.evaluate((el) => {
      const words = el.closest('[data-line-words]') as Element;
      return {
        cut: words.scrollHeight - words.clientHeight,
        count: Math.round(
          words.clientHeight / Number.parseFloat(getComputedStyle(words).lineHeight),
        ),
      };
    });
    expect(lines.cut).toBeLessThanOrEqual(1);
    expect(lines.count).toBe(2);
    await search.fill('');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 800 });

    // The project is chosen above the tabs, and Resume lists that project's sessions.
    await page.locator('[data-new-session]:visible').first().click();
    await projectBox.click();
    await page.getByRole('option', { name: /^shop/ }).click();
    await resumeTab.click();
    await expect(projectBox).toContainText('shop');
    const list = dialog.getByRole('listbox', { name: 'Sessions', exact: true });
    const row = (text: RegExp) => list.getByRole('option', { name: text });
    await expect(row(/SHOP-77/)).toBeVisible();
    await expect(row(/shop-77 \(gone\)/)).toBeVisible();
    await expect(row(/KIO-31/)).toHaveCount(0);

    // A ticket key only another project's session names: offered under its own heading.
    await search.fill('kio-31');
    await expect(list.getByRole('group', { name: 'In other projects' })).toBeVisible();
    await expect(row(/KIO-31/)).toContainText('catalog');

    // Every project's, grouped by project: a choice of the Project field on this tab only, kept
    // across the tabs.
    await search.fill('');
    await projectBox.click();
    await page.getByRole('option', { name: 'All projects' }).click();
    await expect(projectBox).toContainText('All projects');
    await expect(list.getByRole('group', { name: 'catalog' })).toBeVisible();
    await expect(list.getByRole('group', { name: 'shop' })).toBeVisible();
    await dialog.getByRole('tab', { name: 'New' }).click();
    await expect(projectBox).toContainText('shop');
    await projectBox.click();
    await expect(page.getByRole('option', { name: 'All projects' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await resumeTab.click();
    await expect(projectBox).toContainText('All projects');

    // Found by what it said: a word only its report holds, shown where it was found.
    await search.fill('lighthouse');
    await expect(row(/Spring banner/)).toContainText('In its report:');
    await expect(row(/Spring banner/).locator('mark')).toHaveText('lighthouse');

    // The removed worktree: the row says where it runs instead, the checkout on its branch, as
    // claude --resume there would; a new worktree on the branch it had is the other choice.
    await search.fill('gift message');
    await expect(row(/SHOP-77/)).toContainText(`shop-77 (gone): runs in shop, on ${head}`);
    await row(/SHOP-77/).click();
    const escaped = (text: string) => text.replace(/[/.]/g, '\\$&');
    await expect(
      dialog.getByText(
        new RegExp(
          `^Its worktree shop-77 is gone, so it resumes in ${escaped(shop)}, on ${escaped(head)}, as claude --resume there would\\.$`,
        ),
      ),
    ).toBeVisible();
    const inCheckout = dialog.getByRole('radio', { name: `shop, on ${head}` });
    await expect(inCheckout).toHaveAttribute('aria-checked', 'true');
    await dialog.getByRole('radio', { name: `New worktree shop-77 on ${branch}` }).click();
    await expect(
      dialog.getByText(
        `A new worktree shop-77 is made on ${branch}, at ${tree}, and it resumes there.`,
      ),
    ).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue(
      'SHOP-77 Gift message on the receipt',
    );
    await dialog.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    resumed = page.url().split('/').pop() ?? null;
    const record = (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.find((s) => s.id === resumed);
    expect(record?.cwd).toBe(tree);
    expect(record?.claudeSessionId).toBe(gone);
    expect(git(tree, 'branch', '--show-current')).toBe(branch);
    await expect
      .poll(() => readFileSync(join(tree, 'claude.args'), 'utf8').split('\n'), { timeout: 15_000 })
      .toEqual(expect.arrayContaining(['--resume', gone]));
  } finally {
    if (resumed) await page.request.delete(`/api/hosted-sessions/${resumed}`, { headers });
  }
  expect(problems).toEqual([]);
});

test('the project the dialog opened on stays when another project becomes the last used', async ({
  page,
}) => {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  await page.goto('/sessions');
  await page.locator('[data-new-session]:visible').first().click();
  const project = page
    .getByRole('dialog', { name: 'New session' })
    .getByRole('combobox', { name: 'Project' });
  await expect(project).toContainText(/shop|catalog/);
  const on = (await project.textContent())?.includes('catalog') ? 'catalog' : 'shop';
  const cwd = projects.find((p) => p.name === (on === 'shop' ? 'catalog' : 'shop'))?.roots[0]?.path;
  if (!cwd) throw new Error('no folder for the other project');

  // A session of the other project starts meanwhile, as sessions do by themselves all day.
  const headers = await hostedHeaders(page);
  const made = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd, title: 'Weigh the anchors', cols: 100, rows: 30 } satisfies HostedSessionCreate,
  });
  const { session } = (await made.json()) as HostedSessionResponse;
  try {
    await expect(page.getByText('Weigh the anchors').first()).toBeVisible();
    await expect(project).toContainText(on);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
});

test('resuming: keys typed right after choosing Resume go to its search; a session running in another terminal says to close it there', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const claude = join(dirname(dirname(shop)), 'claude');
  const running = '5a0f3c1e-77aa-4d2b-9c11-0000000000b1';
  transcript(claude, running, shop, 'Zeppelin hangar doors', 'Open the zeppelin hangar doors');
  // Its Claude runs in another terminal: Claude Code's live file, for a process that runs.
  const other = otherProcess();
  const live = join(claude, 'sessions', 'e2e-elsewhere.json');
  mkdirSync(dirname(live), { recursive: true });
  writeFileSync(
    live,
    JSON.stringify({ pid: other.pid, sessionId: running, cwd: shop, status: 'idle' }),
  );

  try {
    await page.goto('/sessions');
    await page.locator('[data-new-session]:visible').first().click();
    const dialog = page.getByRole('dialog', { name: 'New session' });
    const newTab = dialog.getByRole('tab', { name: 'New' });
    const resumeTab = dialog.getByRole('tab', { name: 'Resume' });
    const search = dialog.getByRole('combobox', { name: 'Session to resume' });

    // Clicked, then typed at once: the words go to the search.
    await resumeTab.click();
    await page.keyboard.type('zep');
    await expect(search).toHaveValue('zep');

    // Reached by the arrow keys, the focus stays on the tab; a key typed there goes to the search.
    await newTab.click();
    await newTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(resumeTab).toBeFocused();
    await page.keyboard.type('zeppelin');
    await expect(search).toHaveValue('zeppelin');
    await expect(search).toBeFocused();

    // Held back, as running in another terminal: counted, listed on request, and once chosen the
    // note says to close it there; Resume stays off.
    await expect(
      dialog.getByText(/^Also found, not offered: 1 running elsewhere\.$/),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Show them' }).click();
    const list = dialog.getByRole('listbox', { name: 'Sessions', exact: true });
    const row = list.getByRole('option', { name: /Zeppelin hangar doors/ });
    await expect(row).toContainText('Running elsewhere');
    await row.click();
    await expect(
      dialog.getByText(
        'Running elsewhere. Close it there to resume it here: two processes on one session would corrupt it.',
      ),
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Resume', exact: true })).toBeDisabled();
  } finally {
    rmSync(live, { force: true });
    other.end();
  }
  expect(problems).toEqual([]);
});

test('the ticket field: GitHub and Jira searched as typed, chosen by mouse and by keys, cleared each way, its sources shown and one failing without blocking a key', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop');
  if (!shop) throw new Error('no project shop');
  await page.goto(`/sessions?new&project=${shop.id}`);
  const dialog = page.getByRole('dialog', { name: 'New session' });
  await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('shop');
  await dialog.getByTestId('start-options').click();
  const ticket = dialog.getByRole('combobox', { name: 'Ticket' });
  const title = dialog.getByRole('textbox', { name: 'Title' });
  const clear = dialog.getByRole('button', { name: 'Clear the ticket' });
  const search = page.getByPlaceholder('Search GitHub and Jira, or type a key');
  const option = (name: RegExp) => page.getByRole('option', { name });
  // Where it starts and what names it before any ticket, once the project's folders are read.
  await openWhere(dialog);
  const where = dialog.getByRole('radio', { checked: true });
  await expect(where).toHaveCount(1);
  const whereBefore = await where.textContent();
  const placeholder = await title.getAttribute('placeholder');

  // Opened: the sources it searches, with their recent open issues, and where they are set.
  await ticket.click();
  const sources = page.locator('[data-source]');
  await expect(sources.filter({ hasText: 'example/shop on GitHub' })).toContainText('2 found');
  await expect(sources.filter({ hasText: /^SHOP on 127\.0\.0\.1:\d+/ })).toContainText('found');
  await expect(page.getByRole('link', { name: 'Ticket sources' })).toHaveAttribute(
    'href',
    `/p/${shop.id}#ticket-sources`,
  );

  // By mouse: words find the Jira issue and the shop's own ticket; a click takes it.
  await search.fill('gift');
  await expect(option(/SHOP-51.*Gift message at checkout/)).toBeVisible();
  await option(/SHOP-77.*Gift cards at checkout/).click();
  await expect(ticket).toContainText('SHOP-77');
  await expect(ticket).toContainText('Gift cards at checkout');
  await expect(title).toHaveAttribute('placeholder', 'The ticket’s key and title');
  // Cleared by its button: as before any ticket, the focus back on the field.
  await clear.click();
  await expect(ticket).toContainText('No ticket');
  await expect(clear).toHaveCount(0);
  await expect(title).toHaveAttribute('placeholder', placeholder ?? '');
  await expect(where).toHaveText(whereBefore ?? '');
  await expect(ticket).toBeFocused();

  // By keys: typed on the field, a GitHub issue found, Enter takes it; Backspace clears it.
  await page.keyboard.type('receipts pdf');
  await expect(option(/#31.*Receipts as PDF/)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(ticket).toContainText('#31');
  await expect(ticket).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(ticket).toContainText('No ticket');

  // No ticket in the list, by keys (End, Enter) and by mouse; Delete in the empty search.
  await page.keyboard.type('gift wrap');
  await expect(option(/SHOP-78/)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(ticket).toContainText('SHOP-78');
  await page.keyboard.press('ArrowDown');
  await expect(option(/^No ticket$/)).toBeVisible();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(ticket).toContainText('No ticket');
  await ticket.click();
  await option(/SHOP-77/).click();
  await ticket.click();
  await option(/^No ticket$/).click();
  await expect(ticket).toContainText('No ticket');
  await ticket.click();
  await option(/SHOP-77/).click();
  await ticket.press('ArrowDown');
  await expect(search).toBeFocused();
  await expect(option(/^No ticket$/)).toBeVisible();
  // The list stays open for another search; its No ticket entry goes with the ticket.
  await page.keyboard.press('Delete');
  await expect(option(/^No ticket$/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(ticket).toContainText('No ticket');

  // One source failing: said under the list in words, the other's issues and a key typed by hand
  // still there.
  await ticket.click();
  await search.fill('boom');
  await expect(page.locator('[data-source="jira"]')).toHaveText(
    /^Jira at 127\.0\.0\.1:\d+ had a problem \(HTTP 500\)\.$/,
  );
  await expect(page.locator('[data-source="github"]')).toHaveText(
    'example/shop on GitHub: nothing found',
  );
  await search.fill('shop-90');
  await expect(option(/^Use SHOP-90$/)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(ticket).toContainText('SHOP-90');

  // Where the sources are set: the project page's Ticket sources, reached from the list.
  await ticket.click();
  await page.getByRole('link', { name: 'Ticket sources' }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${shop.id}#ticket-sources$`));
  const section = page.getByRole('region', { name: 'Ticket sources' });
  await expect(section.getByRole('heading', { name: 'Ticket sources' })).toBeFocused();
  const preview = (pattern: RegExp) => section.getByText(pattern);
  await expect(
    preview(/^The Ticket field searches: example\/shop on GitHub and SHOP on 127\.0\.0\.1:\d+\.$/),
  ).toBeVisible();
  await section
    .getByRole('radiogroup', { name: 'GitHub' })
    .getByRole('radio', { name: 'Off' })
    .click();
  await section.getByRole('button', { name: 'Save' }).click();
  await expect(preview(/^The Ticket field searches: SHOP on 127\.0\.0\.1:\d+\.$/)).toBeVisible();
  await section
    .getByRole('radiogroup', { name: 'GitHub' })
    .getByRole('radio', { name: 'Automatic' })
    .click();
  await section.getByRole('button', { name: 'Save' }).click();
  await expect(
    preview(/^The Ticket field searches: example\/shop on GitHub and SHOP/),
  ).toBeVisible();

  // The Jira site, in Settings' Connections: Test reads who the login is.
  await page.goto('/settings#settings-providers');
  const jira = page
    .locator('#connections')
    .getByRole('listitem', { name: /^Jira 127\.0\.0\.1:\d+$/ });
  await expect(jira).toContainText('Added here');
  await jira.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(jira.getByRole('status')).toHaveText(
    'It works: the provider knows this login as Mira Okafor.',
  );
  expect(await page.content()).not.toContain('ATATT3xFfGF0e2eFakeJiraToken');
  expect(problems).toEqual([]);
});

test('another folder: Choose… is there in the desktop app alone, and fills the field as typing does', async ({
  page,
}) => {
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const folder = mkdtempSync(join(dirname(dirname(shop)), 'choose-'));
  const form = `/sessions?new=1&folder=${encodeURIComponent(folder)}`;
  const dialog = page.getByRole('dialog', { name: 'New session' });
  const field = dialog.getByRole('textbox', { name: 'Folder' });
  const choose = dialog.getByRole('button', { name: 'Choose…' });
  try {
    await page.goto(form);
    await expect(field).toBeVisible();
    await expect(choose).toHaveCount(0);
    // The app's bridge, stood in for: a folder the first time, none the second.
    await page.addInitScript((chosen) => {
      const answers = [chosen, null];
      Object.assign(window, {
        __VITRINE_DESKTOP_BRIDGE__: { chooseFolder: async () => answers.shift() },
      });
    }, shop);
    await page.goto(form);
    await field.fill('/nowhere');
    await choose.click();
    await expect(field).toHaveValue(shop);
    await expect(field).toBeFocused();
    await expect(dialog.getByText('Project: shop')).toBeVisible();
    await choose.click();
    await expect(field).toHaveValue(shop);
    // Nothing starts before the form's own button.
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeVisible();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a path typed in the Project list is taken as the folder, and the ways on stay for a name no project has', async ({
  page,
}) => {
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const folder = mkdtempSync(join(dirname(dirname(shop)), 'typed-'));
  const dialog = page.getByRole('dialog', { name: 'New session' });
  const option = (name: string | RegExp) => page.getByRole('option', { name });
  try {
    // As on a new install: no project known, so none is chosen.
    await page.route('**/api/projects', async (route) => {
      const response = await wholeAnswer(route);
      await route.fulfill({ response, json: { ...(await response.json()), projects: [] } });
    });
    await page.goto('/sessions');
    await page.locator('[data-new-session]').click();
    // No project chosen: the dialog says what Start session waits for, and Enter in the first
    // prompt goes to that choice, keeping what is written.
    const projectBox = dialog.getByRole('combobox', { name: 'Project' });
    const words = dialog.getByRole('textbox', { name: 'First prompt' });
    await expect(words).toBeFocused();
    await expect(projectBox).toContainText('Choose a project');
    await page.keyboard.type('sort the shelves');
    await page.keyboard.press('Enter');
    await expect(projectBox).toBeFocused();
    await expect(words).toHaveValue('sort the shelves');
    const start = dialog.getByRole('button', { name: 'Start session' });
    await expect(start).toBeDisabled();
    await expect(start).toHaveAccessibleDescription('Choose a folder first');
    await page.keyboard.type('no-such-name');
    await expect(page.getByText('No project matches.')).toBeVisible();
    await expect(option('Another folder…')).toBeVisible();
    await expect(option('From GitHub…')).toBeVisible();
    await page.keyboard.press('Escape');

    await projectBox.focus();
    await page.keyboard.type(folder);
    await expect(option(`Use the folder ${folder}`)).toHaveAttribute('data-selected', 'true');
    await expect(page.getByText('No project matches.')).toHaveCount(0);
    await page.keyboard.press('Enter');
    const field = dialog.getByRole('textbox', { name: 'Folder' });
    await expect(field).toHaveValue(folder);
    await expect(field).toBeFocused();
    await expect(start).toBeEnabled();
    await expect(dialog.getByText('Choose a folder first')).toHaveCount(0);
    // A folder no project holds: what leaving the box unticked means stands under it.
    const trust = dialog.getByRole('checkbox', { name: 'Trust this folder' });
    const hint = dialog.getByText('Unticked, Claude Code asks first');
    await expect(trust).not.toBeChecked();
    await expect(hint).toBeVisible();
    await trust.click();
    await expect(hint).toHaveCount(0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('start options: the part opens on the defaults, and a choice goes with the create to the daemon', async ({
  page,
}) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  // Outside every project (an earlier case makes the work folder one): Other folder, as typed. New
  // on each run: a session that ran in it makes it a project.
  const folder = mkdtempSync(join(dirname(dirname(shop)), 'start-options-'));
  const made: HostedSession[] = [];
  try {
    // The daemon the e2e server runs is this build's: it applies start options.
    const info = (await (
      await page.request.get('/api/hosted-sessions/start-options', { headers })
    ).json()) as StartOptionsResponse;
    // None runs through the Agent SDK: the setting sdkSessions is off.
    expect(info).toEqual({
      applies: true,
      defaults: {},
      sdk: { applies: false, why: SDK_OFF, startBacking: 'terminal' },
    });

    await page.goto(`/sessions?new=1&folder=${encodeURIComponent(folder)}`);
    const dialog = page.getByRole('dialog', { name: 'New session' });
    // Another folder: typed, as the field fills only when the projects were there at its opening.
    await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('Another folder');
    await dialog.getByRole('textbox', { name: 'Folder' }).fill(folder);
    await expect(dialog.getByRole('button', { name: 'Start session' })).toBeEnabled();
    const summary = dialog.getByTestId('start-options-summary');
    // Closed, one line of what applies besides the buttons over it: Claude Code's own effort; no
    // restart line.
    await expect(summary).toHaveText('Effort: default');
    await expect(dialog.getByTestId('start-options-note')).toHaveCount(0);
    // The model and the permissions are rows of the group under the prompt, one under the other.
    const permissions = dialog.getByRole('combobox', { name: 'Permissions' });
    await expect(permissions).toContainText('Default mode');
    const model = dialog.getByRole('combobox', { name: 'Model' });
    const [over, under] = [await model.boundingBox(), await permissions.boundingBox()];
    expect(Math.abs((over?.x ?? 0) - (under?.x ?? 999))).toBeLessThanOrEqual(1);
    expect(Math.abs((over?.width ?? 0) - (under?.width ?? 999))).toBeLessThanOrEqual(1);
    expect(under?.y ?? 0).toBeGreaterThanOrEqual((over?.y ?? 9999) + (over?.height ?? 0));
    await dialog.getByTestId('start-options').click();
    // What it runs in: the Agent SDK stands in the list though it is off, with the way to turn it on.
    const runsIn = dialog.getByRole('combobox', { name: 'Runs in' });
    await expect(runsIn).toContainText('A terminal');
    await runsIn.click();
    await expect(page.getByRole('option', { name: 'The Agent SDK' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await page.keyboard.press('Escape');
    const off = dialog.getByTestId('start-runs-in-off');
    await expect(off).toHaveText('The Agent SDK is off: turn on in Settings');
    await expect(off.getByRole('link', { name: 'turn on in Settings' })).toHaveAttribute(
      'href',
      /^\/settings\?q=Sessions/,
    );
    await expect(dialog.getByRole('combobox', { name: 'Effort' })).toContainText(
      'Claude Code’s own default',
    );
    // A folder added with Enter stays in the part (the dialog neither starts nor closes), and
    // goes again with its remove button.
    const folders = dialog.getByRole('textbox', { name: 'Add to Other folders' });
    await folders.fill(folder);
    await folders.press('Enter');
    await expect(summary).toHaveText('Effort: default · Other folders: 1');
    await dialog.getByRole('button', { name: `Remove “${folder}”` }).click();
    await expect(summary).toHaveText('Effort: default');
    // The mode chosen shows on its button, what it means under the line.
    await permissions.click();
    await page.getByRole('option', { name: 'Plan only' }).click();
    await expect(permissions).toContainText('Plan only');
    await expect(dialog.locator('[data-mode-note]')).toContainText(/^Plan only: /);
    // The model, Claude Code's own default until one is chosen.
    await expect(model).toContainText('Default model');
    await model.click();
    await page.getByRole('option', { name: 'Sonnet' }).click();
    await expect(model).toContainText('Sonnet');

    const sent = page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/hosted-sessions',
    );
    await dialog.getByRole('button', { name: 'Start session' }).click();
    const body = (await sent).postDataJSON() as HostedSessionCreate;
    expect(body.startOptions).toEqual({ permissionMode: 'plan' });
    expect(body.backing).toBe('terminal');
    expect(body.model).toBe('sonnet');
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    // What the daemon's claude (the fake) was started with: the model, then the mode, no more.
    const args = join(folder, 'claude.args');
    await expect
      .poll(() => (existsSync(args) ? readFileSync(args, 'utf8').split('\n') : []), {
        timeout: 15_000,
      })
      .toEqual(['--model', 'sonnet', '--permission-mode', 'plan', '']);
    // Kept with the session: its record says so.
    const sessions = (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.filter((s) => s.cwd === folder);
    made.push(...sessions);
    expect(sessions.map((s) => s.startOptions)).toEqual([{ permissionMode: 'plan' }]);
    // Its own page says so: the line of its options; Plan only carries no badge.
    let sid: string | null = null;
    await expect
      .poll(
        async () => {
          const all = (
            (await (
              await page.request.get('/api/hosted-sessions', { headers })
            ).json()) as HostedSessionsResponse
          ).sessions;
          sid = all.find((s) => s.id === sessions[0]?.id)?.claudeSessionId ?? null;
          return sid;
        },
        { timeout: 15_000 },
      )
      .not.toBeNull();
    // Opened before the board has it, as a page sent there at once may be: "not found" twice, and
    // the page asks again by itself. The board has it by now, so these two are all it is told.
    await expect
      .poll(async () => (await page.request.get(`/api/sessions/${sid}`)).status(), {
        timeout: 15_000,
      })
      .toBe(200);
    let early = 0;
    await page.route(`**/api/sessions/${sid}`, (route) =>
      ++early > 2
        ? route.fallback()
        : route.fulfill({ status: 404, json: { error: 'no such session' } }),
    );
    await page.goto(`/s/${sid}`);
    await expect(page.getByTestId('session-start-options')).toHaveText(
      'Start options: Permissions: Plan only · Effort: default',
    );
    await expect(page.getByRole('main').locator('[data-start-badge]')).toHaveCount(0);
  } finally {
    for (const s of made) {
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
    rmSync(folder, { recursive: true, force: true });
  }
});
