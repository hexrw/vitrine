// A blocked session (docs/blocked.md): what it records with `vitrine blocked` stands at the top of its
// page, first on To do and in the list of what was refused; the owner answers it where they see it,
// or takes it away; on a phone the band and its field fit; the yes is for the words above its button.
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type { ProjectsResponse } from '../../src/shared/types.ts';
import { SESSIONS } from './fixture.ts';
import { startThread } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const WHAT = 'merging pull request 99';
const STEP = 'say: you may merge pull request 99';

/** Runs the command from source on the server's store, as a session does: the cart's by default. */
async function asSession(
  page: Page,
  args: string[],
  stdin?: string,
  sid: string = SESSIONS.cart.id,
): Promise<string> {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  const ran = promisify(execFile)(
    join(process.cwd(), 'scripts', 'pinned-bun'),
    [join(process.cwd(), 'src', 'cli', 'main.ts'), ...args],
    {
      cwd: shop,
      env: {
        PATH: process.env.PATH ?? '',
        ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
        HOME: root,
        VITRINE_HOME: join(root, 'vitrine'),
        CLAUDE_CONFIG_DIR: join(root, 'claude'),
        CLAUDE_CODE_SESSION_ID: sid,
        VITRINE_PROVIDER_SYNC: 'off',
        VITRINE_CLASSIFIER_MODEL: 'off',
      },
    },
  );
  ran.child.stdin?.end(stdin ?? '');
  return (await ran).stdout;
}

const record = (page: Page) =>
  asSession(page, [
    'blocked',
    WHAT,
    '--why',
    'The safety check refused it',
    '--needs',
    'owner',
    '--step',
    STEP,
  ]);

/** What the hook is told when auto mode's check refuses a call. */
const refused = (command: string, id: string, sid: string = SESSIONS.cart.id) =>
  JSON.stringify({
    session_id: sid,
    hook_event_name: 'PermissionDenied',
    permission_mode: 'auto',
    tool_name: 'Bash',
    tool_input: { command },
    tool_use_id: id,
    reason: '[Merge Without Review]',
  });

const band = (page: Page) => page.getByRole('region', { name: `Blocked: ${WHAT}` });

test('the band at the top of the page says what, why and the step, and To do lists it first', async ({
  page,
}) => {
  await record(page);
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await expect(band(page)).toBeVisible();
  await expect(band(page)).toContainText('The safety check refused it');
  await expect(band(page)).toContainText(STEP);
  await page.goto('/todo');
  const first = page.locator('[data-todo-line]').first();
  await expect(first).toContainText(WHAT);
  await expect(page.locator('[data-todo-blocker]')).toHaveCount(1);
});

test('Not a blocker takes it away, everywhere', async ({ page }) => {
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await band(page).getByRole('button', { name: 'Not a blocker' }).click();
  await expect(band(page)).toHaveCount(0);
  await page.goto('/todo');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[data-todo-blocker]')).toHaveCount(0);
});

test('the same thing refused twice blocks by itself, and the list says who refused and why', async ({
  page,
}) => {
  const command = 'gh pr merge 41 --squash';
  for (const id of ['call-1', 'call-2']) {
    await asSession(page, ['hook', 'permission-denied'], refused(command, id));
  }
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await expect(
    page.getByRole('region', { name: 'Blocked: merging pull request 41' }),
  ).toBeVisible();
  const row = page.locator('[data-blocked-section] [data-refused]').first();
  await expect(row).toContainText(command);
  await expect(row).toContainText('Safety check');
  await row.getByRole('button').click();
  await expect(row.getByText('[Merge Without Review]').last()).toBeVisible();

  await page.goto('/blocked');
  await page.getByRole('radio', { name: /^Safety check/ }).click();
  await expect(page).toHaveURL(/by=auto/);
  await expect(page.locator('[data-refused]').first()).toContainText(command);
});

test('on a phone the band fits, and its field is reached without scrolling sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(`/s/${SESSIONS.cart.id}`);
  const card = page.getByRole('region', { name: 'Blocked: merging pull request 41' });
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 393).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(393);
});

test('Allow it sends the words above it, and is not there for a command that is cut', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { head, cleanup } = await startThread(page, 'b10c6ed0', 'Ship the cart', []);
  const refuse = async (command: string, calls: string[]) => {
    for (const id of calls) {
      const stdin = refused(command, id, head.claude);
      await asSession(page, ['hook', 'permission-denied'], stdin, head.claude);
    }
  };
  try {
    const long = `gh pr merge 43 --body "${'word '.repeat(80)}" && npm publish`;
    await refuse(long, ['long-1', 'long-2']);
    await page.goto(`/s/${head.claude}`);
    const cut = page.getByRole('region', { name: 'Blocked: merging pull request 43, and more' });
    await expect(cut.locator('[data-blocker-refused]')).toContainText('gh pr merge 43');
    await expect(cut.locator('[data-blocker-part]')).toBeVisible();
    await expect(cut.getByRole('button', { name: 'Allow it' })).toHaveCount(0);

    const command = 'gh pr merge 42 --squash';
    const words = `You may do this now, then go on: ${command}`;
    await refuse(command, ['short-1', 'short-2']);
    await page.goto(`/s/${head.claude}`);
    const card = page.getByRole('region', { name: 'Blocked: merging pull request 42' });
    await expect(card.locator('[data-blocker-refused]')).toContainText(command);
    const shown = card.locator('[data-blocker-words]');
    await expect(shown).toContainText(words);
    const allow = card.getByRole('button', { name: 'Allow it' });
    const [above, below] = [await shown.boundingBox(), await allow.boundingBox()];
    expect(above && below && above.y + above.height <= below.y).toBe(true);
    expect(await shown.evaluate((p) => p.scrollWidth <= p.clientWidth)).toBe(true);
    const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/answer'));
    await allow.click();
    expect((await sent).postDataJSON()).toMatchObject({ text: words });
  } finally {
    await cleanup();
  }
});
