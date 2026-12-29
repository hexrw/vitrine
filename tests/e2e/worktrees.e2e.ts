// The Worktrees group (docs/worktrees.md) against the e2e server, with the real git in a repository
// made beside the seeded ones: a merged worktree goes with two presses and comes back with Undo; one
// with work shows what would be lost by name, and Remove waits for each tick; the setup command is
// kept; Storage has both with their sizes, and nothing scrolls sideways on a phone.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type { ProjectsResponse } from '../../src/shared/types.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const PROJECT = 'market-stall';
const SESSION = 'e2e00000-0000-4000-8000-00000077ee01';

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

const projects = async (page: Page) =>
  ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse).projects;

/** A repository with two worktrees nobody touched lately, known by a session that ran in it. */
async function stall(page: Page) {
  const shop = (await projects(page)).find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  const folder = join(root, 'work', PROJECT);
  mkdirSync(folder, { recursive: true });
  git(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, '.gitignore'), '.claude/\n.env*\n');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'First');
  const at = (name: string) => join(folder, '.claude/worktrees', name);
  for (const name of ['done', 'coupons']) {
    git(folder, 'worktree', 'add', '-q', '-b', `worktree-${name}`, at(name), 'main');
  }
  writeFileSync(join(at('coupons'), 'coupon.ts'), 'export {};\n');
  git(at('coupons'), 'add', '-A');
  git(at('coupons'), 'commit', '-q', '-m', 'Take a coupon');
  writeFileSync(join(at('coupons'), 'notes.txt'), 'to do\n');
  writeFileSync(join(at('coupons'), '.env.local'), 'A=1\n');
  // Used in the last minutes with no session known, a worktree is somebody's.
  for (const name of ['done', 'coupons']) {
    for (const file of ['HEAD', 'index', 'logs/HEAD']) {
      const path = join(folder, '.git/worktrees', name, file);
      if (existsSync(path)) utimesSync(path, 1, 1);
    }
  }
  await promisify(execFile)(
    join(process.cwd(), 'scripts', 'pinned-bun'),
    [join(process.cwd(), 'src', 'cli', 'main.ts'), 'set', '--name', 'Set up the stall'],
    {
      cwd: folder,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: root,
        ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
        VITRINE_HOME: join(root, 'vitrine'),
        CLAUDE_CONFIG_DIR: join(root, 'claude'),
        CLAUDE_CODE_SESSION_ID: SESSION,
        VITRINE_PROVIDER_SYNC: 'off',
        VITRINE_CLASSIFIER_MODEL: 'off',
      },
    },
  );
  const project = (await projects(page)).find((p) => p.name === PROJECT);
  if (!project) throw new Error(`${PROJECT} is no project`);
  return { id: project.id, at };
}

test('worktrees: one that can go, its undo, one with work, and Storage on a phone', async ({
  page,
}) => {
  const { id, at } = await stall(page);
  await page.goto(`/p/${id}`);
  const group = page.getByRole('region', { name: /^Worktrees/ });
  const line = (name: string) => group.locator(`[data-worktree="${name}"]`);
  await expect(line('done')).toHaveAttribute('data-verdict', 'safe');
  await expect(line('done')).toContainText('Safe to remove: All its commits are on main');
  await expect(line('coupons')).toContainText('Has work: 1 commit not on main; 1 changed file');

  // One that can go: nothing to tick; its branch stays.
  await line('done').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  await expect(dialog.getByRole('checkbox', { name: 'Delete the branch too' })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Remove worktree' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(line('done')).toHaveCount(0);
  expect(existsSync(at('done'))).toBe(false);
  await group
    .locator('[data-worktree-removed="done"]')
    .getByRole('button', { name: /Undo/ })
    .click();
  // Just made again and with no session, it is not offered to go at once.
  await expect(line('done')).toHaveAttribute('data-verdict', 'in-use');
  expect(existsSync(at('done'))).toBe(true);

  // One with work: each part by name, and Remove only once all are ticked.
  await line('coupons').click();
  const remove = dialog.getByRole('button', { name: 'Remove worktree' });
  await expect(dialog.locator('[data-worktree-loss="commits"]')).toHaveText('Take a coupon');
  await expect(dialog.locator('[data-worktree-loss="files"]')).toHaveText('notes.txt');
  await expect(dialog.locator('[data-worktree-loss="ignored"]')).toHaveText('.env.local');
  await expect(dialog.getByRole('checkbox', { name: 'Delete the branch too' })).toHaveCount(0);
  for (const name of ['Commits not merged', 'Changed files', 'Ignored files that are only here']) {
    await expect(remove).toBeDisabled();
    await dialog.getByRole('checkbox', { name }).click();
  }
  await expect(remove).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(existsSync(at('coupons'))).toBe(true);

  // The setup command is kept.
  await group.getByRole('textbox', { name: 'Setup command' }).fill('npm ci');
  await group.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('The setup command is saved')).toBeVisible();
  await page.reload();
  await expect(group.getByRole('textbox', { name: 'Setup command' })).toHaveValue('npm ci');

  // Storage has every project's, with their sizes, and fits a phone.
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/storage');
  await expect(line('coupons')).toContainText(PROJECT);
  await expect(line('coupons').locator('[data-line-facts]')).toContainText(/\d+(\.\d+)? [KM]?B/);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
});
