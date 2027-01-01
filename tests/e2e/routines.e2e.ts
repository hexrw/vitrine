// The Routines page (docs/scheduling.md, "Routines") against the e2e server's seeded routines: the
// list puts what needs the owner first, a line each, and the detail beside it follows the keys;
// New routine by keys alone makes one; Pause then Resume move it between the groups; a routine's
// runs stand in its detail with their outcome and why; Accept turns a session's proposal into a
// routine; Delete, Decline and Skip the next one are taken back; New routine is filled in from a
// starter, a routine and a session; words the When box's reader refuses are read by the small model
// (the e2e server's stand-in, tests/e2e/helper-sdk.ts) and read back before saving; a check is
// tried from the form, stands in the detail and its run, and an end is read back; what the runs of one
// that keeps a memory share stands there with Undo. Nothing here starts a session
// (Run now is covered by the lib test and the server's tests/routines.test.ts).
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type {
  ProjectsResponse,
  RoutineResponse,
  RoutineRunView,
  RoutinesResponse,
} from '../../src/shared/types.ts';
import { ROUTINES_SEED, SESSIONS } from './fixture.ts';
import { hostedHeaders, hostedSessions } from './hosted.ts';
import { resetState } from './reset.ts';
import { changeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

const { review, backup, proposal } = ROUTINES_SEED;

const listed = async (page: Page) =>
  (
    (await (
      await page.request.get('/api/routines', { headers: await hostedHeaders(page) })
    ).json()) as RoutinesResponse
  ).routines;
const routineIds = async (page: Page) => (await listed(page)).map((r) => r.id).sort();
const sessionIds = async (page: Page) => (await hostedSessions(page)).map((s) => s.id).sort();

// The routines a test makes are deleted once it ends: Standup notes runs every weekday at 8:30,
// and on the shared server a run would start a session that the specs after this one count. The
// test also checks that it started no session itself.
let before = { routines: [] as string[], sessions: [] as string[] };
test.beforeEach(async ({ page }) => {
  before = { routines: await routineIds(page), sessions: await sessionIds(page) };
});
test.afterEach(async ({ page }) => {
  const headers = await hostedHeaders(page);
  for (const id of await routineIds(page)) {
    if (!before.routines.includes(id))
      await page.request.delete(`/api/routines/${id}`, { headers });
  }
  expect(await routineIds(page)).toEqual(before.routines);
  expect(await sessionIds(page)).toEqual(before.sessions);
});

/** The lines, by the group they stand in, and the detail beside them. */
const parts = (page: Page) => {
  const lines = page.locator('[data-routine]');
  return {
    lines,
    names: page.locator('[data-routine-name]'),
    line: (name: string) =>
      lines.filter({ has: page.locator('[data-routine-name]', { hasText: name }) }),
    group: (key: string) => page.locator(`[data-routine-group="${key}"] [data-routine-name]`),
    detail: page.locator('[data-routine-detail]'),
    title: page.locator('[data-routine-detail] h2'),
    state: page.locator('[data-routine-detail] [data-routine-state]'),
    dialog: page.locator('[data-routine-dialog]'),
  };
};

const shopFolder = async (page: Page) => {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  return shop;
};

test('the list and its detail by keys: move, filter, open, the runs', async ({ page }) => {
  await page.goto('/routines');
  const { lines, names, line, group, detail, title, state } = parts(page);

  // The proposal, then the script that paused itself, then the routine that runs next.
  await expect(names).toHaveText([proposal.name, backup.name, review.name]);
  await expect(group('proposed')).toHaveText([proposal.name]);
  await expect(group('failures')).toHaveText([backup.name]);
  await expect(line(review.name).locator('[data-routine-next]')).toHaveText(/in (19|20) h/);
  await expect(line(review.name).locator('[data-routine-said]')).toContainText('2 h ago');
  await expect(line(backup.name)).toContainText('Paused itself after 3 failed runs');

  // The first line stands near the bar; a line that waits for nobody is 40 px.
  const first = await lines.first().boundingBox();
  expect(first?.y).toBeGreaterThanOrEqual(48);
  expect(first?.y).toBeLessThanOrEqual(80);
  expect((await line(review.name).boundingBox())?.height).toBeCloseTo(40, 0);

  // The first line is current on arrival; j and k change the detail at once.
  await expect(title).toHaveText(proposal.name);
  await expect(state).toHaveText('Proposed by a session');
  await page.keyboard.press('j');
  await expect(title).toHaveText(backup.name);
  await expect(state).toHaveText('Paused itself after 3 failed runs');
  await expect(detail).toContainText(backup.command);
  await page.keyboard.press('j');
  await expect(title).toHaveText(review.name);
  await expect(detail).toContainText(/Next run in (19|20) h/);

  // Its runs, newest first; the newest is open.
  const runs = page.locator('[data-routine-runs] [data-run]');
  await expect(runs).toHaveCount(2);
  await expect(runs.first().locator('[data-outcome]')).toHaveText('Stopped at its limit');
  await expect(runs.first()).toContainText('Stopped at 60 minutes of work.');
  await expect(runs.nth(1).locator('[data-outcome]')).toHaveText('Done');
  await page.keyboard.press('k');
  await expect(title).toHaveText(backup.name);

  // Enter goes on into the detail, "." opens the line's menu, / filters and Esc gives it back.
  await page.keyboard.press('Enter');
  await expect(title).toBeFocused();
  await page.keyboard.press('.');
  await expect(page.getByRole('menuitem', { name: 'Resume' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('/');
  const filter = page.getByRole('searchbox', { name: 'Filter the routines' });
  await expect(filter).toBeFocused();
  await page.keyboard.type('review');
  await expect(names).toHaveText([review.name]);
  await page.keyboard.press('Escape');
  await expect(names).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(filter).toHaveCount(0);
});

test('Delete and Decline are taken back, from the toast and by z', async ({ page }) => {
  await page.goto('/routines');
  const { names, line, group, title } = parts(page);
  await expect(names).toHaveCount(3);

  // No question first: the line goes, the next one is current, and Undo brings it back as it was.
  await line(backup.name).locator('[data-routine-line]').click();
  await page.keyboard.press('.');
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(names).toHaveText([proposal.name, review.name]);
  await expect(title).toHaveText(review.name);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(names).toHaveCount(3);
  await expect(title).toHaveText(backup.name);
  await expect(line(backup.name)).toContainText('Paused itself after 3 failed runs');

  await line(proposal.name).locator('[data-routine-line]').click();
  await expect(title).toHaveText(proposal.name);
  await page.keyboard.press('e');
  await expect(group('proposed')).toHaveCount(0);
  await page.locator('body').press('z');
  await expect(group('proposed')).toHaveText([proposal.name]);
  await expect(title).toHaveText(proposal.name);
});

// The proposal is a routine from here on: what needs it as a proposal stands above.
test('New routine by keys, Pause and Resume, Accept, words read by the model', async ({ page }) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const shop = await shopFolder(page);
  await page.goto('/routines');
  const { names, line, group, detail, title, state, dialog } = parts(page);
  await expect(names).toHaveCount(3);

  // New routine with the keys alone: c opens the dialog with the focus in Name; Enter makes it.
  await page.locator('body').press('c');
  await expect(dialog.getByLabel('Name')).toBeFocused();
  await page.keyboard.type('Release notes');
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Prompt')).toBeFocused();
  await page.keyboard.type('Draft the release notes from the merged pull requests.');
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Folder')).toBeFocused();
  await page.keyboard.type(shop);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(line('Release notes').locator('[data-routine-next]')).toHaveText('on demand');
  await expect(group('on')).toHaveText([review.name, 'Release notes']);

  // Pause from the line's menu, then Resume from the detail's button.
  await line(review.name).locator('[data-routine-line]').click();
  await expect(title).toHaveText(review.name);
  await line(review.name)
    .getByRole('button', { name: `${review.name}: more` })
    .click();
  await page.getByRole('menuitem', { name: 'Pause' }).click();
  await expect(group('paused')).toHaveText([review.name]);
  await expect(state).toHaveText('Paused');
  await expect(detail).toContainText('No runs while paused');
  await detail.getByRole('button', { name: 'Resume' }).click();
  await expect(state).toHaveText('Active');
  await expect(group('paused')).toHaveCount(0);

  // Accept: the proposal becomes an active routine, no longer first.
  await line(proposal.name).locator('[data-routine-line]').click();
  await detail.getByRole('button', { name: 'Accept' }).click();
  await expect(state).toHaveText('Active');
  await expect(names.first()).toHaveText(backup.name);

  // The When box: words its reader refuses go to the small model a moment after typing stops;
  // the box keeps them as typed, reads back the schedule, and Make routine saves that schedule.
  await page.locator('body').press('c');
  await expect(dialog.getByLabel('Name')).toBeFocused();
  await dialog.getByLabel('Name').fill('Standup notes');
  await dialog.getByLabel('Prompt').fill('Write the standup notes.');
  await dialog.getByLabel('Folder').fill(shop);
  const when = dialog.getByLabel('When', { exact: true });
  await when.fill('workdays at half past eight');
  const understood = dialog.locator('[data-routine-understood]');
  await expect(understood).toHaveText('Reading…');
  await expect(understood).toContainText(/Every weekday at .*8:30/);
  await expect(understood).toContainText('(read as “every weekday 8:30”)');
  await expect(when).toHaveValue('workdays at half past eight');
  await dialog.getByRole('button', { name: 'Make routine' }).click();
  await expect(dialog).toBeHidden();
  await expect(group('on').filter({ hasText: 'Standup notes' })).toHaveCount(1);

  expect(problems).toEqual([]);
});

test('Skip the next one, then Undo from the toast, by z and in its times', async ({ page }) => {
  await page.goto('/routines');
  const { line, detail, title } = parts(page);
  const skipped = line(review.name).locator('[data-line-second]');
  const next = line(review.name).locator('[data-routine-next]');
  await line(review.name).locator('[data-routine-line]').click();
  await expect(title).toHaveText(review.name);
  const times = detail.locator('[data-routine-times] li');
  await expect(times).toHaveCount(5);

  await page.keyboard.press('.');
  await page.getByRole('menuitem', { name: 'Skip the next one' }).click();
  await expect(skipped).toHaveText(/^Skipped /);
  await expect(next).toHaveText(/in (43|44) h/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(skipped).toHaveCount(0);
  await expect(next).toHaveText(/in (19|20) h/);

  await detail.getByRole('button', { name: 'Skip the next one' }).click();
  await expect(skipped).toHaveText(/^Skipped /);
  await expect(times.first()).toContainText('skipped');
  await page.locator('body').press('z');
  await expect(skipped).toHaveCount(0);

  await detail.getByRole('button', { name: 'Skip the next one' }).click();
  await detail.getByRole('button', { name: 'Put it back' }).click();
  await expect(next).toHaveText(/in (19|20) h/);
});

test('what a run found: on the line, on the run and as the whole reply', async ({ page }) => {
  // The seeded runs started no session: the server's answers are given one with its last reply.
  const reply = '**Two** pull requests wait for you.\n\nResult: 2 pull requests wait for review';
  const said = (run: RoutineRunView): RoutineRunView => ({
    ...run,
    outcome: 'done',
    why: null,
    hostedId: 'made-up',
    output: reply,
    result: '2 pull requests wait for review',
  });
  const id = (await listed(page)).find((r) => r.name === review.name)?.id;
  await page.route('**/api/routines', (route) =>
    changeAnswer<RoutinesResponse>(route, (body) => ({
      ...body,
      routines: body.routines.map((r) =>
        r.id === id && r.lastRun ? { ...r, lastRun: said(r.lastRun) } : r,
      ),
    })),
  );
  await page.route(`**/api/routines/${id}`, (route) =>
    changeAnswer<RoutineResponse>(route, (body) => ({
      ...body,
      runs: body.runs.map((run, i) => (i === 0 ? said(run) : run)),
    })),
  );
  await page.goto(`/routines?runs=${id}`);
  const { line } = parts(page);
  await expect(line(review.name).locator('[data-routine-said]')).toHaveText(
    /^Done, .+ ago: 2 pull requests wait for review$/,
  );
  const run = page.locator('[data-run]').first();
  await expect(run.getByRole('button').first()).toContainText('2 pull requests wait for review');
  await expect(run.locator('[data-run-said] strong')).toHaveText('Two');
});

test('a starter, a duplicate and a session fill New routine in; nothing is made by it', async ({
  page,
}) => {
  const shop = await shopFolder(page);
  const { line, dialog } = parts(page);
  const name = dialog.getByLabel('Name');

  // From a session's page: its title, first prompt and folder, the schedule left to say.
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await page.getByRole('button', { name: 'More for this session' }).click();
  await page.getByRole('menuitem', { name: 'Make a routine from this…' }).click();
  await expect(page).toHaveURL(new RegExp(`/routines\\?new=true&from=${SESSIONS.cart.id}`));
  await expect(name).not.toHaveValue('');
  await expect(dialog.getByLabel('Prompt')).not.toHaveValue('');
  await expect(dialog.getByLabel('Folder')).toHaveValue(/^\//);
  await expect(dialog.getByLabel('When', { exact: true })).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/from=/);

  // A starter from the form's first field: all but the folder.
  await page.locator('body').press('c');
  await dialog.getByLabel('Start from').click();
  await page.getByRole('option', { name: 'Docs against the code' }).click();
  await expect(name).toHaveValue('Docs against the code');
  await expect(dialog.getByLabel('Folder')).toHaveValue('');
  await expect(dialog.locator('[data-routine-understood]')).toContainText('Every month at');
  await expect(dialog.getByLabel('Notify me')).toHaveText('When there is something to say');
  // Until the list has faded out Escape is still its own.
  await expect(page.locator('[data-slot="select-content"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Duplicate…: a new routine with the same rule, made only by its button.
  await line(review.name)
    .getByRole('button', { name: `${review.name}: more` })
    .click();
  await page.getByRole('menuitem', { name: 'Duplicate…' }).click();
  await expect(name).toHaveValue(`${review.name} copy`);
  await expect(dialog.getByLabel('Prompt')).toHaveValue(review.prompt);
  expect(await routineIds(page)).toEqual(before.routines);
  await dialog.getByRole('button', { name: 'Make routine' }).click();
  await expect(line(`${review.name} copy`).locator('[data-routine-next]')).toHaveText(
    /in (19|20) h/,
  );

  // With no routine at all, the starters stand on the page; one opens the form with the folder next.
  await page.route('**/api/routines', (route) =>
    changeAnswer<RoutinesResponse>(route, (body) => ({ ...body, routines: [] })),
  );
  await page.goto('/routines');
  await expect(page.locator('[data-routine-starter]')).toHaveCount(5);
  await page.getByRole('button', { name: /^Morning brief/ }).click();
  await expect(name).toHaveValue('Morning brief');
  await expect(dialog.getByLabel('Folder')).toBeFocused();
  await dialog.getByLabel('Folder').fill(shop);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

test('a check: tried from the form, whole in the detail, folded in a run; an end read back', async ({
  page,
}) => {
  const shop = await shopFolder(page);
  await page.goto('/routines?new=true');
  const { line, detail, dialog } = parts(page);
  await dialog.getByLabel('Name').fill('Triage');
  await dialog.getByLabel('Prompt').fill('Sort the new ones.');
  await dialog.getByLabel('Folder').fill(shop);

  // Empty, it is one box; once there is a command, what its exits mean and Try it now.
  const check = dialog.getByLabel('Start only if this command says so');
  const tried = dialog.locator('[data-routine-tried]');
  const tryIt = dialog.getByRole('button', { name: 'Try it now' });
  await expect(tryIt).toHaveCount(0);
  await check.fill('echo two new ones');
  await expect(dialog.locator('[data-routine-check]')).toContainText('Exit 1 to 99 means nothing');
  await tryIt.click();
  await expect(tried).toContainText(/Exit 0 after [\d.]+ s: the session would start\./);
  await expect(tried).toContainText('two new ones');
  // A change of it takes the answer away.
  await check.fill('echo none; exit 1');
  await expect(tried).toBeEmpty();
  await tryIt.click();
  await expect(tried).toContainText('nothing to do, so no session would start');
  await check.fill('echo broken; exit 100');
  await tryIt.click();
  await expect(tried).toContainText('its check failed with exit 100');

  // What Vitrine never runs by itself is refused when saved, in words.
  await check.fill('sudo true');
  await dialog.getByRole('button', { name: 'Make routine' }).click();
  await expect(page.getByText('which Vitrine never runs by itself')).toBeVisible();

  await check.fill('echo none; exit 1');
  await dialog.getByLabel('Exit for nothing to do').fill('1');
  await dialog.getByLabel('Last day').fill('soon');
  await dialog.getByRole('button', { name: 'Make routine' }).click();
  await expect(dialog.getByLabel('Last day')).toBeFocused();
  await expect(dialog.getByRole('alert')).toContainText('not a date');
  await dialog.getByLabel('Last day').fill('in 30d');
  await dialog.getByLabel('At most, runs').fill('5');
  await expect(dialog.locator('[data-routine-end]')).toContainText('Ends ');
  await dialog.getByRole('button', { name: 'Make routine' }).click();
  await expect(dialog).toBeHidden();

  await line('Triage').click();
  await expect(detail).toContainText('echo none; exit 1');
  await expect(detail.locator('[data-routine-fact="check"]')).toContainText(
    'At most 30 s; exit 1 is nothing to do',
  );
  await expect(detail.locator('[data-routine-fact="ends"]')).toContainText(
    'after 5 runs (0 so far)',
  );

  // Run now runs the check: nothing to do, no session, and what it printed under the run.
  await detail.getByRole('button', { name: 'Run now' }).click();
  const run = page.locator('[data-routine-runs] [data-run]').first();
  await expect(run.locator('[data-outcome]')).toHaveText('Nothing to do', { timeout: 20_000 });
  await expect(run.locator('[data-run-check]')).toHaveAttribute('open', '');
  await expect(run.locator('[data-run-check]')).toContainText('none');

  // Edit shows it as it was made.
  await detail.getByRole('button', { name: 'Edit' }).click();
  await expect(check).toHaveValue('echo none; exit 1');
  await expect(dialog.getByLabel('Exit for nothing to do')).toHaveValue('1');
  await page.setViewportSize({ width: 393, height: 852 });
  const box = await dialog.boundingBox();
  const inner = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(box?.width).toBeLessThanOrEqual(393);
  expect(inner).toBeLessThanOrEqual(0);
});

/** What a run leaves in its routine's memory, written to the e2e store as a run's commands do. */
async function leave(shop: string, id: string) {
  const root = dirname(dirname(shop));
  const src = (file: string) => JSON.stringify(join(process.cwd(), 'src', 'core', file));
  await promisify(execFile)(
    join(process.cwd(), 'scripts', 'pinned-bun'),
    [
      '-e',
      `const { open } = await import(${src('db.ts')});
       const { ensureRoutineMemory } = await import(${src('long/memory.ts')});
       const { addLesson } = await import(${src('long/lessons.ts')});
       const db = open();
       addLesson(db, ensureRoutineMemory(db, ${JSON.stringify(id)}).id,
         { rule: 'Read the newest notes first', happened: 'an old one was answered', when: null },
         { by: 'session', proof: ['v1@abcdef'] });`,
    ],
    {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH ?? '',
        HOME: root,
        VITRINE_HOME: join(root, 'vitrine'),
        CLAUDE_CONFIG_DIR: join(root, 'claude'),
      },
    },
  );
}

test('a memory between its runs: switched on, what a run left, Undo for the last change, off', async ({
  page,
}) => {
  const shop = await shopFolder(page);
  await page.goto('/routines?new=true');
  const { line, detail, dialog } = parts(page);
  await dialog.getByLabel('Name').fill('Notes');
  await dialog.getByLabel('Prompt').fill('Sum the notes up.');
  await dialog.getByLabel('Folder').fill(shop);
  const keep = dialog.getByRole('switch', { name: 'Keep a memory between runs' });
  await expect(keep).not.toBeChecked();
  await keep.click();
  await dialog.getByRole('button', { name: 'Make routine' }).click();
  await expect(dialog).toBeHidden();

  await line('Notes').click();
  await expect(detail.locator('[data-routine-fact="memory"]')).toContainText('Kept between');
  const memory = detail.locator('[data-routine-memory]');
  await expect(memory).toContainText('Nothing yet: the first run writes it as it ends.');

  const made = (await listed(page)).find((r) => r.name === 'Notes');
  await leave(shop, made?.id ?? '');
  await page.reload();
  await expect(memory.locator('[data-long-lesson="l1"]')).toContainText('Read the newest notes');
  const last = memory.locator('[data-long-last]');
  await expect(last).toContainText('l1 learned: “Read the newest notes first”');

  // At a phone's width, in dark, nothing of it is wider than the screen.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 393, height: 852 });
  await expect(memory).toBeVisible();
  expect(await memory.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  await last.getByRole('button', { name: 'Undo' }).click();
  await expect(last).toHaveCount(0);
  await expect(memory.locator('[data-long-lesson="l1"]')).toHaveCount(0);
  await memory.getByRole('button', { name: 'Show 1 dropped' }).click();
  await expect(memory.locator('[data-long-lesson="l1"]')).toContainText('dropped');

  await detail.getByRole('button', { name: 'Edit' }).click();
  await expect(keep).toBeChecked();
  await keep.click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(memory).toHaveCount(0);
});
