// The Routines page (docs/scheduling.md, "Routines") against the e2e server's seeded routines: the
// list puts what needs the owner first; New routine by keys alone makes one; Pause then Resume
// change the state's word; a routine's runs open in a side sheet with their outcome and why;
// Accept turns a session's proposal into a routine; words the When box's reader refuses are read
// by the small model (the e2e server's stand-in, tests/e2e/helper-sdk.ts) and read back before
// saving. Nothing here starts a session (Run now is covered by the lib test and the server's
// tests/routines.test.ts).
import { expect, type Page, test } from '@playwright/test';
import type { ProjectsResponse, RoutinesResponse } from '../../src/shared/types.ts';
import { ROUTINES_SEED } from './fixture.ts';
import { hostedHeaders, hostedSessions } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const { review, backup, proposal } = ROUTINES_SEED;

const routineIds = async (page: Page) =>
  (
    (await (
      await page.request.get('/api/routines', { headers: await hostedHeaders(page) })
    ).json()) as RoutinesResponse
  ).routines
    .map((r) => r.id)
    .sort();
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

test('the order, New routine by keys, Pause and Resume, the runs, Accept', async ({ page }) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');

  await page.goto('/routines');
  const rows = page.locator('[data-routine]');
  const row = (name: string) => rows.filter({ has: page.getByRole('heading', { name }) });

  // The proposal, then the script that paused itself, then the routine that runs next.
  await expect(rows.getByRole('heading')).toHaveText([proposal.name, backup.name, review.name]);
  await expect(row(proposal.name).locator('[data-routine-state]')).toHaveText(
    'Proposed by a session',
  );
  await expect(row(backup.name).locator('[data-routine-state]')).toHaveText(
    'Paused itself after 3 failed runs',
  );
  await expect(row(review.name)).toContainText(/Next run in (19|20) h/);

  // New routine with the keys alone: c opens the dialog with the focus in Name; Enter makes it.
  await page.locator('body').press('c');
  const dialog = page.locator('[data-routine-dialog]');
  const name = dialog.getByLabel('Name');
  await expect(name).toBeFocused();
  await page.keyboard.type('Release notes');
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Prompt')).toBeFocused();
  await page.keyboard.type('Draft the release notes from the merged pull requests.');
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Folder')).toBeFocused();
  await page.keyboard.type(shop);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(row('Release notes')).toContainText('Runs only on Run now');
  await expect(row('Release notes').locator('[data-routine-state]')).toHaveText('Active');

  // Pause from the row's menu, then Resume from its button: the state's word follows.
  const daily = row(review.name);
  await daily.getByRole('button', { name: `${review.name}: more` }).click();
  await page.getByRole('menuitem', { name: 'Pause' }).click();
  await expect(daily.locator('[data-routine-state]')).toHaveText('Paused');
  await expect(daily).toContainText('No runs while paused');
  await daily.getByRole('button', { name: 'Resume' }).click();
  await expect(daily.locator('[data-routine-state]')).toHaveText('Active');

  // Its runs: the last one's outcome and why, newest first, in the side sheet.
  await daily.getByRole('button', { name: /^Last run: Stopped at its limit/ }).click();
  const sheet = page.locator('[data-routine-runs]');
  await expect(sheet.getByRole('heading', { name: `${review.name}: runs` })).toBeVisible();
  const runs = sheet.locator('[data-run]');
  await expect(runs).toHaveCount(2);
  await expect(runs.first().locator('[data-outcome]')).toHaveText('Stopped at its limit');
  await expect(runs.first()).toContainText('Stopped at 60 minutes of work.');
  await expect(runs.nth(1).locator('[data-outcome]')).toHaveText('Done');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // Accept: the proposal becomes an active routine, no longer first.
  await row(proposal.name).getByRole('button', { name: 'Accept' }).click();
  await expect(row(proposal.name).locator('[data-routine-state]')).toHaveText('Active');
  await expect(rows.getByRole('heading').first()).toHaveText(backup.name);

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
  await expect(row('Standup notes').locator('[data-routine-state]')).toHaveText('Active');

  expect(problems).toEqual([]);
});
