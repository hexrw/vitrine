// A question its session went on without (docs/questions.md, "A late answer"): on To do it stands
// under a heading of its own, not counted, and its card says what the session went on with and
// holds, folded, what the session noted for itself; the session's page has it apart from what needs
// the owner, at 390 px too; it is answered like any other. The seeded cart session asks and notes
// with the command, as a session does.
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type { ProjectsResponse } from '../../src/shared/types.ts';
import { SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';
import { openTodo } from './todo-frame.ts';

test.beforeAll(resetState);

const QUESTION = 'Should the cart keep its old colours?';
const NOTE = 'Branch cart-colours. Yes means dropping theme.css; no means Total.tsx next.';
const WENT = 'Kept the old colours, to finish the page';
const SECTION = 'Answer when you can: the session went on';

/** `vitrine <args>` as the cart session runs it, on the e2e store. */
async function asSession(page: Page, args: string[]): Promise<string> {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  const { stdout } = await promisify(execFile)(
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
        CLAUDE_CODE_SESSION_ID: SESSIONS.cart.id,
        VITRINE_PROVIDER_SYNC: 'off',
        VITRINE_CLASSIFIER_MODEL: 'off',
      },
    },
  );
  return stdout;
}

/** The question asked with its note, and gone on without; once per seed. */
async function goneOn(page: Page): Promise<void> {
  const said = await asSession(page, [
    'question',
    QUESTION,
    '--default',
    'keep them',
    '--remember',
    NOTE,
  ]);
  const ref = /recorded (q\d+)/.exec(said)?.[1];
  if (!ref) throw new Error(`no question: ${said}`);
  await asSession(page, ['question', ref, 'went-on', WENT]);
}

const wide = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test('on To do and on the session’s page it stands apart, with its session’s note, and is answered', async ({
  page,
}) => {
  await goneOn(page);
  await page.goto('/todo');
  const quiet = page.getByRole('region', { name: SECTION });
  await expect(quiet.locator('li[data-todo]')).toHaveCount(1);
  await expect(quiet).toContainText(`Went on with: ${WENT}`);

  const detail = await openTodo(page, QUESTION);
  await expect(detail.locator('[data-question-standing]')).toContainText(
    `the session went on with: ${WENT}; it gets your answer with its own notes.`,
  );
  await expect(detail.getByText(NOTE)).toHaveCount(0);
  await detail.getByRole('button', { name: 'What the session noted for itself' }).click();
  await expect(detail.getByText(NOTE)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/s/${SESSIONS.cart.id}`);
  const apart = page.getByRole('region', { name: SECTION });
  await expect(apart).toContainText(QUESTION);
  const needs = page.getByRole('main').getByRole('region', { name: /^Needs you/ });
  await expect(needs.getByText(QUESTION)).toHaveCount(0);
  expect(await wide(page)).toBe(false);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/todo');
  const again = await openTodo(page, QUESTION);
  await again.getByRole('textbox', { name: /^Your answer/ }).fill('No, use the new ones');
  await again.getByRole('button', { name: /^Send with the next prompt/ }).click();
  await expect(quiet).toHaveCount(0);
});
