// A blocked session (docs/blocked.md): what it records with `vitrine blocked` stands at the top of its
// page, first on To do and in the list of what was refused; the owner answers it where they see it,
// or takes it away; on a phone the band and its field fit; the yes is for the words above its button.
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type { HostedSessionResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { SESSIONS } from './fixture.ts';
import { hostedHeaders, hostedSessions, startThread } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);
// The terminal's text is read from the page, which a drawing of WebGL's does not hold.
test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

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
const refused = (
  command: string,
  id: string,
  sid: string = SESSIONS.cart.id,
  reason = '[Merge Without Review]',
) =>
  JSON.stringify({
    session_id: sid,
    hook_event_name: 'PermissionDenied',
    permission_mode: 'auto',
    tool_name: 'Bash',
    tool_input: { command },
    tool_use_id: id,
    reason,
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
  // What stands goes by the filter as well.
  const blocker = page.getByRole('region', { name: 'Blocked: merging pull request 41' });
  await expect(blocker).toBeVisible();
  await page.goto('/blocked?by=rule');
  await expect(page.getByText('Nothing like this was refused.')).toBeVisible();
  await expect(blocker).toHaveCount(0);
});

test('Sessions says Blocked and leads to the list; an answer reaches the session', async ({
  page,
  browser,
}) => {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const cwd = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  const made = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd, title: 'Release the cart', cols: 100, rows: 30 },
  });
  const { session } = (await made.json()) as HostedSessionResponse;
  const claudeId = async () =>
    (await hostedSessions(page)).find((s) => s.id === session.id)?.claudeSessionId ?? '';
  await expect.poll(claudeId).not.toBe('');
  const sid = await claudeId();
  const title = 'Blocked: running terraform apply -auto-approve';
  const refuse = async (...calls: string[]) => {
    for (const id of calls) {
      const line = `cd ${cwd} && terraform apply -auto-approve`;
      await asSession(page, ['hook', 'permission-denied'], refused(line, id, sid), sid);
    }
  };
  const phone = await browser.newContext({
    hasTouch: true,
    viewport: { width: 393, height: 852 },
  });
  try {
    await refuse('call-5', 'call-6');
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('/sessions');
    const needs = page.locator('[data-needs]', { hasText: 'Blocked · Release the cart' });
    await expect(needs).toContainText('running terraform apply');
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Blocked: what was refused' }).click();
    await expect(page).toHaveURL(/\/blocked$/);
    // A page of its own in the phone's More and the sidebar's, with how many are blocked now.
    const small = await phone.newPage();
    await small.goto('/sessions');
    await small.getByRole('button', { name: 'More', exact: true }).click();
    const entry = small.locator('[data-more-entry="blocked"]');
    await expect(entry).toContainText(/Blocked now: \d+$/);
    await entry.click();
    await expect(small).toHaveURL(/\/blocked$/);
    await small.close();

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('button', { name: 'More pages', exact: true }).click();
    const more = page.getByRole('list', { name: 'More pages' });
    await expect(more.getByRole('link', { name: /^Blocked/ })).toContainText(/\d+$/);
    await page.keyboard.press('Escape');
    await page.goto(`/sessions/${session.id}`);
    const card = page.getByRole('region', { name: title });
    // The title is short; the whole line stands under it, and in the words the button sends.
    await expect(card.locator('[data-blocker-refused]')).toContainText(`cd ${cwd} && terraform`);
    await expect(card.locator('[data-blocker-words]')).toContainText(`cd ${cwd} && terraform`);
    await card.getByRole('textbox').fill('Leave it, write the notes first');
    await card.getByRole('textbox').press('Enter');
    await expect(page.getByText('Told the session')).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(page.locator('.xterm-rows')).toContainText('Leave it, write the notes first');

    // On a phone, by touch, the band keeps to the screen over the chat, with a long command as well.
    const long = `deploy --file=${'environments/production/'.repeat(4)}cart.tfvars`;
    for (const id of ['call-8', 'call-9']) {
      await asSession(page, ['hook', 'permission-denied'], refused(long, id, sid), sid);
    }
    const chat = await phone.newPage();
    await chat.goto(`/sessions/${session.id}`);
    const band = chat.getByRole('region', { name: 'Blocked: running deploy' });
    await expect(band).toBeVisible();
    for (const part of [band, band.getByRole('textbox')]) {
      const box = await part.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 393, JSON.stringify(box)).toBe(true);
    }
    await expect(chat.getByRole('textbox', { name: 'Message Claude' })).toBeInViewport();
    await chat.close();
    await page
      .getByRole('region', { name: 'Blocked: running deploy' })
      .getByRole('button', { name: 'Not a blocker' })
      .click();

    // Refused again after the answer, it stands again; Allow it sends the words it shows.
    await refuse('call-7');
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Allow it' }).click();
    await expect(card).toHaveCount(0);
    await expect(page.locator('.xterm-rows')).toContainText('You may do this now, then go on:');
  } finally {
    await phone.close();
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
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
  browser,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const { head, cleanup } = await startThread(page, 'b10c6ed0', 'Ship the cart', []);
  const refuse = async (command: string, calls: string[]) => {
    for (const id of calls) {
      // As long as the check's own sentences are.
      const why =
        '[Merge Without Review] Merging a pull request that nobody approved changes the shared branch.';
      const stdin = refused(command, id, head.claude, why);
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
    // Over the chat of a phone the button is in sight with its words, before anything is scrolled.
    const phone = await browser.newContext({
      hasTouch: true,
      viewport: { width: 393, height: 852 },
    });
    const chat = await phone.newPage();
    await chat.goto(`/sessions/${head.hosted}`);
    const over = chat.getByRole('region', { name: 'Blocked: merging pull request 42' });
    await expect(over.locator('[data-blocker-words]')).toBeInViewport({ ratio: 1 });
    await expect(over.getByRole('button', { name: 'Allow it' })).toBeInViewport({ ratio: 1 });
    await phone.close();
    const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/answer'));
    await allow.click();
    expect((await sent).postDataJSON()).toMatchObject({ text: words });
  } finally {
    await cleanup();
  }
});
