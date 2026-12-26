// Project sections (docs/project-sections.md) against the e2e server: two sections defined on a
// project's page, one by mouse and one by keys; a session of the project shows them empty once it
// was told, then filled with a text and an item after `vitrine section` and `vitrine add
// --section` ran, then one as not applicable with its reason; a removed section's content stays,
// marked. It works in a project and a session of its own (a new folder beside the seeded ones),
// so no other spec sees its sections.
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type { ProjectsResponse } from '../../src/shared/types.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

const SESSION = 'e2e00000-0000-4000-8000-0000005ec710';
const PROJECT = 'launch-notes';
const NOTES = 'Release notes';
const PROOF = 'Proof';
const NOTES_TEXT =
  'Two or three lines for the release notes: what changes for the people using it.';
const SUMMARY = 'Coupons can now be **removed** from the cart, and the total follows at once.';

/** `vitrine <args>` as a session of the project runs it, on the e2e store. */
async function vitrine(page: Page) {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  const folder = join(root, 'work', PROJECT);
  mkdirSync(folder, { recursive: true });
  return {
    folder,
    run: (args: string[]) =>
      promisify(execFile)(
        join(process.cwd(), 'scripts', 'pinned-bun'),
        [join(process.cwd(), 'src', 'cli', 'main.ts'), ...args],
        {
          cwd: folder,
          env: {
            PATH: process.env.PATH ?? '',
            ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
            HOME: root,
            VITRINE_HOME: join(root, 'vitrine'),
            CLAUDE_CONFIG_DIR: join(root, 'claude'),
            CLAUDE_CODE_SESSION_ID: SESSION,
            VITRINE_PROVIDER_SYNC: 'off',
            VITRINE_CLASSIFIER_MODEL: 'off',
          },
        },
      ),
  };
}

const part = (page: Page) => page.getByRole('region', { name: 'Sections' });
const block = (page: Page, title: string) =>
  page.getByRole('region', { name: `${title}, project section` });

test('project sections: defined on the project page by mouse and by keys, shown and filled on a session’s page, removed with its content kept', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  const cli = await vitrine(page);
  await cli.run(['set', '--name', 'Write the launch notes']);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const project = projects.find((p) => p.name === PROJECT);
  if (!project) throw new Error('the project was not made');

  // By mouse: a section asking for a summary of 20 to 300 characters.
  await page.goto(`/p/${project.id}`);
  const sections = part(page);
  await expect(sections).toContainText('No sections yet.');
  await sections.getByRole('button', { name: 'Add section' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a section' });
  await dialog.getByLabel('Title', { exact: true }).fill(NOTES);
  await dialog.getByRole('textbox', { name: 'Instructions' }).fill(NOTES_TEXT);
  await expect(dialog.getByText(`${NOTES_TEXT.length} / 6,000`)).toBeVisible();
  await expect(
    dialog.getByText(
      /tokens, told to each of this project's sessions at its start and after each compaction$/,
    ),
  ).toBeVisible();
  await dialog.getByRole('tab', { name: 'Preview' }).click();
  await expect(dialog.getByRole('tabpanel')).toContainText('Two or three lines');
  await dialog.getByRole('tab', { name: 'Write' }).click();
  await dialog.getByRole('switch', { name: 'Ask for a summary' }).click();
  await dialog.getByLabel('From', { exact: true }).fill('20');
  await dialog.getByLabel('To', { exact: true }).fill('300');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  const notesRow = sections.getByRole('listitem').filter({ hasText: NOTES });
  await expect(notesRow).toContainText(
    'Expected of every session · a summary of 20 to 300 characters',
  );
  await expect(sections).toContainText(`projects/${PROJECT}`);

  // By keys: a section expected when the work is done, asking for an item.
  await sections.getByRole('button', { name: 'Add section' }).focus();
  await page.keyboard.press('Enter');
  const keys = page.getByRole('dialog', { name: 'Add a section' });
  await expect(keys.getByLabel('Title', { exact: true })).toBeFocused();
  await page.keyboard.type(PROOF);
  const instructions = keys.getByRole('textbox', { name: 'Instructions' });
  for (
    let i = 0;
    i < 4 && !(await instructions.evaluate((el) => el === document.activeElement));
    i++
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(instructions).toBeFocused();
  await page.keyboard.type('A screenshot or a file that shows it works.');
  await page.keyboard.press('Tab');
  const always = keys.getByRole('radio', { name: 'Always' });
  await expect(always).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const done = keys.getByRole('radio', { name: 'When the work is done' });
  await expect(done).toBeFocused();
  await page.keyboard.press('Space');
  await expect(done).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Tab');
  await expect(keys.getByRole('switch', { name: 'Ask for a summary' })).toBeFocused();
  await page.keyboard.press('Tab');
  const item = keys.getByRole('switch', { name: 'Ask for at least one item' });
  await expect(item).toBeFocused();
  await page.keyboard.press('Space');
  await expect(item).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(keys.getByRole('button', { name: 'Save' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(keys).toBeHidden();
  const proofRow = sections.getByRole('listitem').filter({ hasText: PROOF });
  await expect(proofRow).toContainText('Expected once the work is done · at least one item');

  // Told about them (as at its start), the session's page shows both, empty.
  await cli.run(['section']);
  await page.goto(`/s/${SESSION}`);
  const notes = block(page, NOTES);
  const proof = block(page, PROOF);
  await showEntry(page, NOTES);
  await expect(notes.getByRole('button', { name: new RegExp(`^${NOTES}`) })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(notes).toContainText('Empty');
  await showEntry(page, PROOF);
  await expect(proof).toContainText('Empty · expected once the work is done');

  // Filled from the session: a text, and an item put in a section.
  const refused = cli.run(['section', NOTES, '--summary', 'Too short.']);
  await expect(refused).rejects.toThrow(
    /the summary has 10 characters; it takes 20 to 300 characters/,
  );
  await cli.run(['section', NOTES, '--summary', SUMMARY]);
  const file = join(cli.folder, 'cart-total.txt');
  writeFileSync(file, 'SELECT total FROM carts WHERE id = 42;\n35.70\n');
  await cli.run([
    'add',
    file,
    '-t',
    'Cart total after the fix',
    '-c',
    'The query and its result.',
    '--section',
    'proof',
  ]);
  await showEntry(page, NOTES);
  await expect(notes).toContainText('Filled');
  await notes.getByRole('button', { name: new RegExp(`^${NOTES}`) }).click();
  await expect(notes.getByText('removed', { exact: true })).toBeVisible();
  await expect(notes).toContainText('Filled by the session');
  await expect(notes.getByRole('link', { name: 'Edit in the project' })).toHaveAttribute(
    'href',
    new RegExp(`/p/${project.id}#section-`),
  );
  await showEntry(page, PROOF);
  await expect(proof).toContainText('Filled');
  await proof.getByRole('button', { name: new RegExp(`^${PROOF}`) }).press('Enter');
  await expect(proof.getByText('Cart total after the fix')).toBeVisible();
  await showEntry(page, 'Evidence');
  // Its item is in the section, not among the evidence.
  await expect(
    page.getByText('Everything this session showed is in its sections above.'),
  ).toBeVisible();

  // Does not apply, with why.
  await cli.run(['section', PROOF, '--na', 'Nothing a person sees changed']);
  await showEntry(page, PROOF);
  await expect(proof).toContainText('Does not apply: Nothing a person sees changed');

  // Removed on the project page: what the session filled stays, marked.
  await page.goto(`/p/${project.id}`);
  await part(page)
    .getByRole('button', { name: `More for ${NOTES}` })
    .click();
  await page.getByRole('menuitem', { name: 'Remove…' }).click();
  const confirm = page.getByRole('alertdialog', { name: `Remove ${NOTES}?` });
  await expect(confirm).toContainText('What the 1 session filled stays on its page');
  // The list is out of reach while the dialog closes, so it says nothing yet; leaving before the
  // server answered would take the removal back.
  const removed = page.waitForResponse((r) => r.request().method() === 'DELETE');
  await confirm.getByRole('button', { name: 'Remove' }).click();
  expect((await removed).ok()).toBe(true);
  await expect(part(page).getByRole('listitem').filter({ hasText: NOTES })).toHaveCount(0);
  await page.goto(`/s/${SESSION}`);
  await showEntry(page, NOTES);
  await expect(block(page, NOTES)).toContainText('From a removed section');
  await expect(block(page, NOTES)).toContainText('Filled');

  // Leave the project with no live section.
  await page.goto(`/p/${project.id}`);
  await part(page)
    .getByRole('button', { name: `More for ${PROOF}` })
    .click();
  await page.getByRole('menuitem', { name: 'Remove…' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(part(page)).toContainText('No sections yet.');
  expect(errors).toEqual([]);
});
