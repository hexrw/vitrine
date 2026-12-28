// The sessions' life cycle on the Sessions page (docs/sessions.md, "Life cycle"), against the e2e
// server's session daemon and its fake claude: opening a sleeping session wakes it; j and k over
// sleeping rows wake none of them, and the one the choice rests on wakes after a moment; Keep
// awake; Done with its dialog of what the session leaves open (here uncommitted files), Undo,
// the Archived view, where opening a session shows it still archived and asleep with Bring back
// in its bar, Bring back, and a prompt bringing one back; and the page at 390 px. On the board, an archived card's mark says why and when on hover
// and on keyboard focus. An archived session's own page leaves it archived and offers Bring back;
// Archive there holds. Remove for good takes an archived throwaway session out of the list, also
// after a reload.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  SessionRemovalResponse,
  SessionResponse,
} from '../../src/shared/types.ts';
import { asDevice, DEVICE_ORIGIN } from './device.ts';
import { SESSIONS } from './fixture.ts';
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
  return {
    shop,
    start: async (cwd: string, title: string) => {
      const res = await page.request.post('/api/hosted-sessions', {
        headers,
        data: { cwd, title, cols: 100, rows: 30 },
      });
      expect(res.status()).toBe(201);
      return ((await res.json()) as HostedSessionResponse).session;
    },
    stop: (id: string) => page.request.post(`/api/hosted-sessions/${id}/stop`, { headers }),
    remove: (id: string) => page.request.delete(`/api/hosted-sessions/${id}`, { headers }),
    post: (path: string, data: unknown) => page.request.post(path, { headers, data }),
    list: async () =>
      (
        (await (
          await page.request.get('/api/hosted-sessions', { headers })
        ).json()) as HostedSessionsResponse
      ).sessions,
  };
}

const stateOf = async (list: () => Promise<HostedSession[]>, id: string) =>
  (await list()).find((s) => s.id === id)?.state;

test('open wakes; j and k pass sleeping rows by; Keep awake; Done, Undo, Archived and back', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const s = await api(page);

  // A folder of its own, a git repository with a file nobody committed: Done says so.
  const repo = join(dirname(s.shop), 'lifecycle-notes');
  mkdirSync(repo, { recursive: true });
  await run('git', ['init', '-q', repo]);
  writeFileSync(join(repo, 'draft.md'), 'not committed\n');

  const made: HostedSession[] = [];
  for (const title of ['Alpha notes', 'Beta notes', 'Gamma notes']) {
    made.push(await s.start(repo, title));
  }
  const [alpha, beta, gamma] = made;
  if (!alpha || !beta || !gamma) throw new Error('not started');

  try {
    // Every one stopped: they sleep.
    for (const m of made) await s.stop(m.id);
    await expect
      .poll(async () => (await s.list()).filter((x) => x.state !== 'running').length)
      .toBeGreaterThanOrEqual(3);

    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const rows = nav.locator('[data-session-link]');
    const rowOf = (id: string) => nav.locator(`[data-session-link][href$="/${id}"]`);
    // The row says that it sleeps; why is in its description (its tooltip).
    const asleep = rows.filter({ hasText: 'Gamma notes' });
    await expect(asleep.locator('[data-row-state]')).toHaveText('Sleeping');
    await expect(asleep).toHaveAccessibleDescription(/^Sleeping, stopped by you, /);

    // j and k move the choice over sleeping rows: each shows its last screen, none wakes.
    const order = await rows.evaluateAll((links) =>
      links.map((a) => (a.getAttribute('href') ?? '').split('/').pop() ?? ''),
    );
    const ours = order.filter((id) => made.some((m) => m.id === id));
    expect(ours).toHaveLength(3);
    const [first, second, third] = ours as [string, string, string];
    // Down the list to the last of ours, a row at a time without resting on any.
    for (const id of order.slice(0, order.indexOf(third) + 1)) {
      await page.keyboard.press('j');
      await expect(page).toHaveURL(new RegExp(`/sessions/${id}$`));
      await expect(rowOf(id)).toHaveAttribute('data-active', 'true');
      // Its bar gives the reason its row does.
      if (id === first) {
        await expect(page.locator('[data-terminal-line]')).toContainText(
          'Sleeping, stopped by you',
        );
      }
      // A person's pace between two keys, well under the time the choice must rest to wake.
      await page.waitForTimeout(150);
    }
    // The two passed over stay asleep; the one the choice rests on wakes after a moment.
    await expect.poll(() => stateOf(s.list, third), { timeout: 15_000 }).toBe('running');
    expect(await stateOf(s.list, first)).not.toBe('running');
    expect(await stateOf(s.list, second)).not.toBe('running');

    // A click on a sleeping row opens it, and opening wakes it.
    await rowOf(first).click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${first}$`));
    await expect.poll(() => stateOf(s.list, first), { timeout: 15_000 }).toBe('running');
    expect(await stateOf(s.list, second)).not.toBe('running');

    // Keep awake, from the bar's menu.
    const bar = page.locator('[data-terminal-bar]');
    await bar.getByRole('button', { name: /: more$/ }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Keep awake' }).click();
    await expect
      .poll(async () => (await s.list()).find((x) => x.id === first)?.keepAwake)
      .toBe(true);

    // Done (E, the keys with the page: the menu gave the focus back to the bar): the dialog says
    // what it leaves open, then archives it, with Undo.
    await page.keyboard.press('e');
    const done = page.getByRole('alertdialog');
    await expect(done.getByRole('heading', { name: /^Done with “/ })).toBeVisible();
    // The fake claude leaves files of its own there too.
    await expect(done.getByText(/^\d+ uncommitted changes in its folder$/)).toBeVisible();
    await expect(done.getByText('?? draft.md')).toBeVisible();
    await done.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByText(/^Archived: /)).toBeVisible();
    await expect(rowOf(first)).toHaveCount(0);
    await expect.poll(() => stateOf(s.list, first)).not.toBe('running');
    // Undo: back in the list, asleep.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(rowOf(first)).toHaveCount(1);
    await expect
      .poll(async () => (await s.list()).find((x) => x.id === first)?.archivedAt ?? null)
      .toBeNull();

    // Several at once: Cmd or Ctrl click chooses rows, Done with 2 archives both.
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await rowOf(second).click({ modifiers: [mod] });
    await rowOf(third).click({ modifiers: [mod] });
    const choice = nav.getByRole('toolbar', { name: 'Chosen sessions' });
    await expect(choice).toContainText('2 chosen');
    await choice.getByRole('button', { name: 'Done with 2' }).click();
    await expect(done.getByRole('heading', { name: 'Done with 2 sessions?' })).toBeVisible();
    await done.getByRole('button', { name: 'Archive 2' }).click();
    await expect(page.getByText('Archived 2 sessions')).toBeVisible();
    await expect(rowOf(second)).toHaveCount(0);
    await expect(rowOf(third)).toHaveCount(0);

    // The Archived view lists them, with why and since when; opening one shows it, still archived
    // and asleep: its bar says why, with Bring back in place of Wake. Bring back brings it back.
    const archivedToggle = nav.getByRole('button', { name: /^Archived, \d+$/ });
    await archivedToggle.click();
    await expect(rowOf(second).locator('[data-row-state]')).toHaveText('Archived');
    await expect(rowOf(second)).toHaveAccessibleDescription(/^Archived by you, /);
    await rowOf(second).click();
    const note = page.locator('[data-ended-note]');
    await expect(note).toContainText('Archived by you');
    // Not "Waking resumes it": no Wake is offered until it is brought back.
    await expect(note).toContainText('Bring it back to wake it here.');
    const bringBack = page.locator('[data-bring-back]');
    await expect(bringBack).toBeVisible();
    // Opening it used to start its terminal: give anything that would time to run.
    await page.waitForTimeout(1500);
    expect(await stateOf(s.list, second)).not.toBe('running');
    expect((await s.list()).find((x) => x.id === second)?.archivedAt ?? null).not.toBeNull();
    await bringBack.click();
    await expect
      .poll(async () => (await s.list()).find((x) => x.id === second)?.archivedAt ?? null)
      .toBeNull();
    await expect(rowOf(second)).toHaveCount(0);
    await archivedToggle.click();
    await expect(rowOf(second)).toHaveCount(1);

    // A prompt sent to an archived session brings it back too, as the deliberate act it is.
    const archivedAt = async (id: string) =>
      (await s.list()).find((x) => x.id === id)?.archivedAt ?? null;
    expect(await archivedAt(third)).not.toBeNull();
    const sent = await s.post(`/api/hosted-sessions/${third}/chat/prompt`, {
      text: 'one more pass',
    });
    expect(sent.ok()).toBe(true);
    await expect.poll(() => archivedAt(third), { timeout: 15_000 }).toBeNull();

    // 390 px: the list alone, its quick filter, Archived beside its filter field, nothing sideways.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/sessions');
    await expect(nav.getByRole('radio', { name: /^All/ })).toBeVisible();
    await expect(nav.getByRole('button', { name: /^Archived, \d+$/ })).toBeVisible();
    const sideways = await nav.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
    expect(problems).toEqual([]);
  } finally {
    for (const m of made) await s.remove(m.id);
  }
});

test('Wake on a machine without Claude Code: the bar says why nothing runs and how to get it', async ({
  page,
}) => {
  const s = await api(page);
  const session = await s.start(s.shop, 'No claude here');
  // The fake claude lies in the e2e server's folder, above the seeded projects.
  let root = s.shop;
  while (!existsSync(join(root, 'fake-claude'))) {
    if (dirname(root) === root) throw new Error('no fake claude above the shop folder');
    root = dirname(root);
  }
  const claude = join(root, 'fake-claude');
  try {
    await s.stop(session.id);
    await expect.poll(() => stateOf(s.list, session.id), { timeout: 15_000 }).not.toBe('running');
    renameSync(claude, `${claude}.away`);
    // It ends as the login shell does for a name it does not find.
    writeFileSync(claude, '#!/bin/sh\nexit 127\n', { mode: 0o755 });
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`/sessions/${session.id}`);
    const wake = page.getByRole('button', { name: 'Wake', exact: true }).filter({ visible: true });
    const problem = page.locator('[data-start-problem]');
    await expect(problem).toHaveCount(0);
    // Where a process starts fast (Linux), the shell has ended, and the terminal's socket has said
    // so, before the answer to Wake is back saying that it runs. Here always: the answer waits.
    const answer = `**/api/hosted-sessions/${session.id}/wake`;
    await page.route(answer, async (route) => {
      // Asked again from here it lacks what the browser adds, which says that a page asks.
      const headers = { ...route.request().headers(), 'sec-fetch-site': 'same-origin' };
      const running = await route.fetch({ headers });
      await problem.waitFor();
      await route.fulfill({ response: running });
    });
    const answered = page.waitForResponse(answer);
    await wake.first().click();
    await expect(problem).toContainText('Claude Code did not start: no claude command was found', {
      timeout: 15_000,
    });
    await (await answered).finished();
    // Said once, with the way to fix it; Wake can only fail again, so it is not the filled button.
    await expect(page.locator('[data-ended-note]')).not.toContainText('Waking resumes');
    await expect(problem.getByRole('link', { name: 'How to install' })).toHaveAttribute(
      'href',
      /\/guide\?page=.*a-session-will-not-start/,
    );
    // Wake is there again once the page has taken the answer in; the words stay.
    await expect(wake.first()).toBeEnabled();
    await expect(problem).toContainText('Claude Code did not start');
    await expect(problem.getByRole('link', { name: 'How to install' })).toHaveAttribute(
      'title',
      /https:\/\/claude\.com\/claude-code/,
    );
    await page.unroute(answer);
    // The Chat view says the same above its box, with a Wake of its own.
    const switcher = page.getByRole('radiogroup', { name: /chat or terminal/i });
    await switcher.getByRole('radio', { name: 'Chat' }).click();
    const line = page.locator('[data-chat-asleep]');
    await expect(line).toContainText('Claude Code did not start: no claude command was found');
    await expect(line.getByRole('button', { name: 'Wake', exact: true })).toBeVisible();
    await switcher.getByRole('radio', { name: 'Terminal' }).click();
    await expect(problem).toBeVisible();
    // Once it is there, the same button starts the session and the words go.
    renameSync(`${claude}.away`, claude);
    await wake.first().click();
    await expect.poll(() => stateOf(s.list, session.id), { timeout: 15_000 }).toBe('running');
    await expect(problem).toHaveCount(0);
  } finally {
    if (existsSync(`${claude}.away`)) renameSync(`${claude}.away`, claude);
    await s.remove(session.id);
  }
});

test('a tab opened on a sleeping session from outside leaves it asleep and says so; its row wakes it', async ({
  page,
}) => {
  const s = await api(page);
  const made: HostedSession[] = [];
  for (const title of ['Outside notes', 'Inside notes']) made.push(await s.start(s.shop, title));
  const [outside, inside] = made;
  if (!outside || !inside) throw new Error('not started');
  try {
    for (const m of made) await s.stop(m.id);
    for (const m of made) {
      await expect.poll(() => stateOf(s.list, m.id), { timeout: 15_000 }).not.toBe('running');
    }
    await page.setViewportSize({ width: 1280, height: 860 });
    // The tab's first page, with no link behind it: as `open <address>` loads it.
    await page.goto(`/sessions/${outside.id}`);
    const why = page
      .getByText('Opened from outside Vitrine, so it was left asleep.')
      .filter({ visible: true });
    await expect(why).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Wake', exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();
    // Loading it used to start its terminal: give anything that would time to run.
    await page.waitForTimeout(1500);
    expect(await stateOf(s.list, outside.id)).not.toBe('running');

    // A click from the list wakes: another session's row, then its own.
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const rowOf = (id: string) => nav.locator(`[data-session-link][href$="/${id}"]`);
    await rowOf(outside.id).click();
    await expect.poll(() => stateOf(s.list, outside.id), { timeout: 15_000 }).toBe('running');
    await expect(why).toHaveCount(0);
    await rowOf(inside.id).click();
    await expect.poll(() => stateOf(s.list, inside.id), { timeout: 15_000 }).toBe('running');

    // The same in a new tab on its chat, a phone's first view: the line has a Wake of its own.
    await s.stop(inside.id);
    await expect.poll(() => stateOf(s.list, inside.id), { timeout: 15_000 }).not.toBe('running');
    const chat = await page.context().newPage();
    await chat.goto(`/sessions/${inside.id}?pane=chat`);
    const line = chat.locator('[data-chat-asleep]');
    await expect(line).toContainText('Opened from outside Vitrine, so it was left asleep.');
    await line.getByRole('button', { name: 'Wake', exact: true }).click();
    await expect.poll(() => stateOf(s.list, inside.id), { timeout: 15_000 }).toBe('running');
    await expect(line).toHaveCount(0);
  } finally {
    for (const m of made) await s.remove(m.id);
  }
});

test('the board’s Archived mark says why and when, on hover and on keyboard focus', async ({
  page,
}) => {
  const { id, name } = SESSIONS.shipping;
  const archive = (archived: boolean) =>
    page.request.patch(`/api/sessions/${id}`, { data: { archived } });
  expect((await archive(true)).ok()).toBe(true);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/everything?hidden=true&group=sessions');
    const card = page.getByRole('link', { name });
    // The link's name carries the why, for a screen reader.
    await expect(card).toHaveAccessibleName(/Archived by you, /);
    // Its tooltip, while open, describes the mark (Radix's aria-describedby).
    const mark = card.locator('[data-archived]');
    const tip = page.getByRole('tooltip').filter({ hasText: /^Archived by you, / });
    await mark.hover();
    await expect(mark).toHaveAccessibleDescription(/^Archived by you, \S/);
    // Away in steps, as a pointer moves: Radix lets one cross to the tooltip before it closes.
    await page.mouse.move(1400, 880, { steps: 10 });
    await expect(tip).toHaveCount(0);
    // From the keyboard: the card in focus shows it too (j moves through the archived cards,
    // which may hold others before it).
    await expect(async () => {
      await page.keyboard.press('j');
      await expect(card).toBeFocused({ timeout: 500 });
    }).toPass({ timeout: 20_000 });
    await expect(mark).toHaveAccessibleDescription(/^Archived by you, \S/);
  } finally {
    await archive(false);
  }
});

test('an archived session’s page leaves it archived; Bring back there works, Archive there holds', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { id } = SESSIONS.shipping;
  const archive = (archived: boolean) =>
    page.request.patch(`/api/sessions/${id}`, { data: { archived } });
  const archivedNow = async () =>
    ((await (await page.request.get(`/api/sessions/${id}`)).json()) as SessionResponse).session
      .archived;
  expect((await archive(true)).ok()).toBe(true);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Opened by a link, in a visible tab: it stays archived, and its page says so, with Bring back.
    await page.goto(`/s/${id}`);
    const line = page.locator('[data-archived-line]');
    await expect(line).toContainText('Archived by you');
    await expect(line.getByRole('button', { name: 'Bring back' })).toBeVisible();
    // The page used to bring it back as soon as it showed: give anything that would time to run.
    await page.waitForTimeout(1500);
    expect(await archivedNow()).toBe(true);

    // Said in the line alone, not in a badge too; the Terminal card can bring it back as well.
    const facts = page.locator('section[aria-labelledby="overview-title"]');
    await expect(facts.getByText('Archived', { exact: true })).toHaveCount(0);
    const terminal = page.getByRole('region', { name: 'Terminal', exact: true });
    await expect(terminal.getByRole('button', { name: 'Bring back' })).toBeVisible();

    // Bring back on the line works, and the line goes.
    await line.getByRole('button', { name: 'Bring back' }).click();
    await expect.poll(archivedNow).toBe(false);
    await expect(line).toHaveCount(0);

    // Archive from the page's own menu holds while the page stays open.
    await page.getByRole('button', { name: 'More for this session' }).click();
    await page.getByRole('menuitem', { name: /^Archive/ }).click();
    await expect.poll(archivedNow).toBe(true);
    await expect(line.getByRole('button', { name: 'Bring back' })).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await archivedNow()).toBe(true);

    // Loaded again, as a check would: still archived.
    await page.reload();
    await expect(line).toContainText('Archived by you');
    expect(await archivedNow()).toBe(true);
    expect(problems).toEqual([]);
  } finally {
    await archive(false);
  }
});

test('an archived session’s Chat view says it is archived, with Bring back; sending brings it back', async ({
  page,
}) => {
  const s = await api(page);
  const made = await s.start(s.shop, 'Archived chat');
  const archivedAt = async () => (await s.list()).find((x) => x.id === made.id)?.archivedAt ?? null;
  try {
    // Its Claude session known, so the Chat view has a conversation to read.
    await expect
      .poll(async () => (await s.list()).find((x) => x.id === made.id)?.claudeSessionId ?? null, {
        timeout: 20_000,
      })
      .not.toBeNull();
    const archived = await s.post('/api/hosted-sessions/archive', {
      ids: [made.id],
      archived: true,
    });
    expect(archived.ok()).toBe(true);

    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    await nav.getByRole('button', { name: /^Archived, \d+$/ }).click();
    await nav.locator(`[data-session-link][href$="/${made.id}"]`).click();
    const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
    await views.getByRole('radio', { name: 'Chat' }).click();
    const chat = page.locator('[data-chat-view]');
    // The header names it Archived, as the Terminal view's bar does, never Sleeping.
    const header = page.locator('[data-terminal-line]');
    await expect(header).toContainText('Archived');
    await expect(header).not.toContainText('Sleeping');
    // Above the box: why, with the same Bring back; the box says sending brings it back.
    const line = chat.locator('[data-chat-archived]');
    await expect(line).toContainText('Archived by you');
    await expect(line.getByRole('button', { name: 'Bring back' })).toBeVisible();
    await expect(chat.getByRole('textbox', { name: 'Message Claude' })).toHaveAttribute(
      'placeholder',
      'Archived: sending brings it back',
    );
    // Showing it in the Chat view changes nothing; Bring back does.
    await page.waitForTimeout(1000);
    expect(await archivedAt()).not.toBeNull();
    await line.getByRole('button', { name: 'Bring back' }).click();
    await expect.poll(archivedAt).toBeNull();
  } finally {
    await s.remove(made.id);
  }
});

test('Remove for good: an archived throwaway session leaves the list, also after a reload', async ({
  page,
  baseURL,
}) => {
  const s = await api(page);
  const made = await s.start(s.shop, 'Throwaway to remove');
  try {
    await s.stop(made.id);
    const archived = await s.post('/api/hosted-sessions/archive', {
      ids: [made.id],
      archived: true,
    });
    expect(archived.ok()).toBe(true);
    // Removable once nothing of it runs: its board session ends when the live mirror sees it stop.
    const refused = async () =>
      (
        (await (
          await s.post('/api/hosted-sessions/remove-preview', { ids: [made.id] })
        ).json()) as SessionRemovalResponse
      ).refused.length;
    await expect.poll(refused, { timeout: 20_000 }).toBe(0);

    await page.goto('/sessions');
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const rowOf = (id: string) => nav.locator(`[data-session-link][href$="/${id}"]`);
    await nav.getByRole('button', { name: /^Archived, \d+$/ }).click();
    await expect(rowOf(made.id)).toHaveCount(1);
    await expect(nav.locator('[data-remove-for-good-button]')).toBeVisible();
    // A paired device lists it too, without the step only the Mac may take.
    const device = await page.context().newPage();
    await asDevice(device, baseURL);
    await device.goto(`${DEVICE_ORIGIN}/sessions`);
    const there = device.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    await there.getByRole('button', { name: /^Archived, \d+$/ }).click();
    await expect(there.locator(`[data-session-link][href$="/${made.id}"]`)).toHaveCount(1);
    await expect(there.locator('[data-remove-for-good-button]')).toHaveCount(0);
    await device.close();
    // Its row's menu: Remove terminal, then behind a separator Delete its records for good…, last;
    // the confirmation with what goes and that it stays on disk.
    await rowOf(made.id).click({ button: 'right' });
    const items = page.getByRole('menuitem');
    await expect(items.last()).toContainText('Delete its records for good…');
    await expect(items.nth(-2)).toContainText('Remove terminal');
    await page.getByRole('menuitem', { name: /^Delete its records for good…/ }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Claude Code’s transcript files stay on disk');
    await expect(dialog).toContainText('cannot be undone');
    await dialog.getByRole('button', { name: 'Remove for good' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(rowOf(made.id)).toHaveCount(0);
    expect((await s.list()).some((x) => x.id === made.id)).toBe(false);
    // After a reload the list, read again, still does not have it. With no session left the
    // list's controls are not shown, so the list's own answer says when it has loaded.
    const listed = page.waitForResponse(
      (r) =>
        r.request().method() === 'GET' &&
        new URL(r.url()).pathname === '/api/hosted-sessions' &&
        r.ok(),
    );
    await page.reload();
    await listed;
    await expect(rowOf(made.id)).toHaveCount(0);
  } finally {
    await s.remove(made.id).catch(() => {});
  }
});
