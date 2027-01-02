// Starting a session from a GitHub repository, against the e2e server's fake GitHub (a fake gh
// that clones from bare repositories on disk, printing git's progress, and stubbed GitHub answers:
// tests/e2e/server.ts, tests/github-stub.ts): From GitHub beside the projects; the account's
// repositories listed and searched; the folder confirmed; git's progress as the clone goes; the
// dialog going on in the cloned folder (its own repository trusted) and the session starting
// there. A failed clone says why and leaves nothing behind. A repository already here offers its
// folder instead; someone else's, pasted as a URL, is not trusted once cloned.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { GITHUB } from './fixture.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

/** Opens the New session dialog on From GitHub, through the Project list. */
async function fromGitHub(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'New session' });
  await page.locator('[data-new-session]').click();
  await dialog.getByRole('combobox', { name: 'Project' }).click();
  await page.getByRole('option', { name: 'From GitHub…' }).click();
  return dialog;
}

test('new session from GitHub: a repository cloned into the folder confirmed, then started in', async ({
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
  if (!shop) throw new Error('no folder for shop');
  const work = dirname(shop);
  const hidden = () => readdirSync(work).filter((f) => f.includes('.vitrine-clone-'));
  const made: HostedSession[] = [];

  try {
    await page.goto('/sessions');
    const dialog = await fromGitHub(page);
    await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('From GitHub');
    await expect(dialog.getByText('Enter clones the repository')).toBeVisible();
    await expect(
      dialog.getByText('mira-okafor on github.com, through the GitHub CLI'),
    ).toBeVisible();
    const repository = dialog.getByRole('combobox', { name: 'Repository' });
    await expect(repository).toBeFocused();
    // Where and What wait for the clone.
    await expect(dialog.getByRole('combobox', { name: 'Ticket' })).toHaveCount(0);

    // The account's repositories, the most recently pushed first, private ones said so.
    await page.keyboard.press('ArrowDown');
    const listed = page.getByRole('option');
    await expect(listed).toHaveCount(GITHUB.repositories.length);
    await expect(listed.first()).toContainText('pantry');
    await expect(listed.first()).toContainText('Private');
    await expect(listed.nth(1)).toContainText('tide-tables');
    await expect(listed.nth(1)).toContainText('Public');
    await page.keyboard.type('pant');
    await expect(listed).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(repository).toContainText('pantry');

    // The folder to clone into: the usual place, its absolute path said; Enter clones.
    const into = dialog.getByRole('textbox', { name: 'Clone into' });
    const pantry = join(work, 'pantry');
    await expect(into).toHaveValue(pantry);
    await expect(dialog.getByText(`Clones into ${pantry}.`)).toBeVisible();
    const clone = dialog.getByRole('button', { name: 'Clone', exact: true });
    await expect(clone).toBeEnabled();
    await clone.click();
    await expect(dialog.getByRole('status', { name: 'Cloning' })).toContainText(
      'Receiving objects',
    );
    await expect(dialog.getByRole('progressbar', { name: 'Clone progress' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cloning' })).toBeDisabled();

    // Cloned: the dialog goes on in that folder, as for another folder. Its own repository: trusted.
    await expect(dialog.getByText(`Cloned mira-okafor/pantry into ${pantry}.`)).toBeVisible({
      timeout: 20_000,
    });
    await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText(
      'mira-okafor/pantry',
    );
    await expect(dialog.locator('[data-where-fact]')).toHaveAccessibleName(/^Where: Folder /);
    expect(readFileSync(join(pantry, 'README.md'), 'utf8')).toBe('# pantry\n');
    expect(hidden()).toEqual([]);
    // Cloned, the focus goes to what Claude starts on.
    await expect(dialog.getByRole('textbox', { name: 'First prompt' })).toBeFocused();
    // Trusted, so nothing is asked: the box is among the start options, ticked.
    await expect(dialog.getByRole('checkbox', { name: 'Trust this folder' })).toHaveCount(0);
    await dialog.getByTestId('start-options').click();
    await expect(dialog.getByRole('checkbox', { name: 'Trust this folder' })).toBeChecked();
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Pantry setup');
    await dialog.getByRole('button', { name: 'Start session' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    const id = page.url().split('/').pop() ?? '';
    const started = async () =>
      (
        (await (
          await page.request.get('/api/hosted-sessions', { headers })
        ).json()) as HostedSessionsResponse
      ).sessions.find((s) => s.id === id);
    await expect.poll(async () => (await started())?.cwd).toBe(pantry);
    const session = await started();
    if (session) made.push(session);
    await expect(page.locator('[data-terminal-title]')).toHaveText('Pantry setup');

    // A failed clone says why, and leaves nothing behind.
    await fromGitHub(page);
    await repository.click();
    await page.keyboard.type(GITHUB.failing);
    await page.keyboard.press('Enter');
    const lighthouse = join(work, GITHUB.failing);
    await expect(into).toHaveValue(lighthouse);
    await clone.click();
    await expect(dialog.getByRole('alert')).toHaveText(
      `Not cloned: GraphQL: Could not resolve to a Repository with the name 'harbour-labs/${GITHUB.failing}'. (repository) Nothing was left at ${lighthouse}.`,
      { timeout: 20_000 },
    );
    expect(existsSync(lighthouse)).toBe(false);
    expect(hidden()).toEqual([]);
    await expect(dialog.getByRole('button', { name: 'Try again' })).toBeEnabled();

    // Already on this machine (the seeded shop's origin): its folder, one click from being used.
    await repository.click();
    await page.keyboard.type('https://github.com/example/shop');
    await page.getByRole('option', { name: 'Use example/shop' }).click();
    await expect(dialog.getByText('example/shop is on this machine already.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Use this folder' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('shop');
    await expect(dialog.getByRole('textbox', { name: 'First prompt' })).toBeVisible();

    // Someone else's repository, pasted as owner/name: once cloned, Claude Code's own question shows.
    await dialog.getByRole('combobox', { name: 'Project' }).click();
    await page.getByRole('option', { name: 'From GitHub…' }).click();
    await repository.click();
    await page.keyboard.type('octo-garden/greenhouse');
    await page.getByRole('option', { name: 'Use octo-garden/greenhouse' }).click();
    await expect(into).toHaveValue(join(work, 'greenhouse'));
    await clone.click();
    await expect(
      dialog.getByText(`Cloned octo-garden/greenhouse into ${join(work, 'greenhouse')}.`),
    ).toBeVisible({
      timeout: 20_000,
    });
    await expect(dialog.getByRole('checkbox', { name: 'Trust this folder' })).not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  } finally {
    for (const s of made) {
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
    // Its clones too: a second try on the same server (CI's retry) is offered pantry again, not
    // pantry-2.
    for (const name of ['pantry', 'greenhouse']) {
      rmSync(join(work, name), { recursive: true, force: true });
    }
  }
  expect(problems).toEqual([]);
});
