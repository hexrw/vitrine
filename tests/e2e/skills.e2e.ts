// The Skills page against the seeded store (seed.ts, fixture.ts): the skills of the seeded Claude
// folder, the shop and a plugin under their sources; a search that finds a word only in a skill's
// instructions; a skill with its description, a supporting file and the session that used it,
// whose page the usage links to; a linked skill's real folder; and the page at 390 px wide, list
// then skill, with nothing wider than the screen. Then the changes, each undone or restored so the
// seeded skills end as they began: a skill turned off from its page and from its row, and back with
// Undo; moved into the shop after a confirm, and back with Undo; copied, the copy deleted and
// emptied from the Trash for good; deleted and restored from the Trash; and the same at 390 px.
import { expect, type Page, test } from '@playwright/test';
import { choosePage } from './column.ts';
import { PROJECTS, SESSIONS, SKILLS_SEED } from './fixture.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const { notes, csv, linked, scratch, review, plugin } = SKILLS_SEED;

const list = (page: Page) => page.getByRole('navigation', { name: 'Skills found' });
const row = (page: Page, name: string) =>
  list(page).getByRole('link', { name: new RegExp(`^${name}`) });
/** The open skill, beside the list. */
const skill = (page: Page, name: string) =>
  page.getByRole('region', { name: `Skill ${name}`, exact: true });

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('skills: grouped by source, searched, one open with its file and the session that used it', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/everything');
  await choosePage(page, 'Skills');
  await expect(page).toHaveURL(/\/skills$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Skills' })).toBeAttached();

  // Under their sources: personal, the shop, the plugin.
  for (const [source, names] of [
    ['Personal', [notes.name, csv.name, linked.name, scratch.name]],
    [PROJECTS.shop, [review.name]],
    [plugin.name, [plugin.skill]],
  ] as const) {
    const group = list(page).getByRole('region', { name: source, exact: true });
    for (const name of names)
      await expect(group.getByRole('link', { name: new RegExp(name) })).toBeVisible();
  }
  // The summary: how many, and the hints (the one without a description, the unused ones).
  const summary = page.getByRole('region', { name: 'Skills on this machine' });
  await expect(summary).toContainText('6 skills');
  await expect(summary).toContainText('In every session:');
  await expect(summary.getByRole('button', { name: /\d+ hints?/ })).toBeVisible();

  // A word only in a skill's instructions: found once the server has looked.
  const filter = page.getByRole('searchbox', { name: 'Filter the skills' });
  await filter.fill(notes.bodyWord);
  await expect(row(page, notes.name)).toBeVisible();
  await expect(row(page, csv.name)).toHaveCount(0);
  await filter.fill('nothing like this');
  await expect(list(page)).toContainText('No skill matches these filters.');
  await list(page).getByRole('button', { name: 'Clear filters' }).click();
  await expect(row(page, csv.name)).toBeVisible();

  // The shop's review skill: its description first, its file, and the session that used it.
  await row(page, review.name).click();
  await expect(page).toHaveURL(/\/skills\/[0-9a-f]{16}$/);
  const open = skill(page, review.name);
  await expect(open.getByRole('heading', { level: 2, name: review.name })).toBeVisible();
  await expect(open).toContainText(review.description);
  await expect(open).toContainText('1 use in 1 session');
  await open.getByRole('button', { name: `Show ${review.file}` }).click();
  await expect(open.locator(`[data-skill-file="${review.file}"]`)).toContainText(review.fileText);
  // Its instructions, rendered.
  await expect(open.getByRole('heading', { level: 1, name: 'Review' })).toBeVisible();
  await expect(open).toContainText('Go through the checklist for every change.');

  // A linked skill says where it really lives.
  await row(page, linked.name).click();
  const kept = skill(page, linked.name);
  await expect(kept).toContainText('Lives in');
  await expect(kept).toContainText(`kept-skills/${linked.name}`);

  // j and k move through the list, from the row in focus.
  await row(page, csv.name).focus();
  await page.keyboard.press('j');
  await expect(row(page, notes.name)).toBeFocused();
  await expect(skill(page, notes.name)).toBeVisible();
  await page.keyboard.press('k');
  await expect(row(page, csv.name)).toBeFocused();

  // From the usage to the session's page.
  await row(page, review.name).click();
  await skill(page, review.name).getByRole('link', { name: SESSIONS.shipping.name }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${SESSIONS.shipping.id}$`));

  expect(errors, 'console errors').toEqual([]);
});

test('skills on a phone: the list, then one skill, never wider than the screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/skills');
  await expect(row(page, notes.name)).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await row(page, notes.name).click();
  const open = skill(page, notes.name);
  await expect(open.getByRole('heading', { level: 2, name: notes.name })).toBeVisible();
  await expect(list(page)).toBeHidden();
  await expect(open).toContainText(notes.description);
  await open.getByRole('button', { name: `Show ${notes.file}` }).click();
  await expect(open.locator(`[data-skill-file="${notes.file}"]`)).toContainText(notes.fileText);
  await open.getByRole('button', { name: 'Show the file as written' }).click();
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await open.getByRole('button', { name: 'Back to the skills' }).click();
  await expect(list(page)).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

/** The toast that says `text`. */
const toastOf = (page: Page, text: string) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });
/** Chooses where a copy or a move goes, in its dialog. */
async function chooseDestination(page: Page, dialog: ReturnType<Page['getByRole']>, name: string) {
  await dialog.getByRole('combobox', { name: 'To' }).click();
  await page.getByRole('option', { name, exact: true }).click();
}
/** The Trash button over the list (the overview beside it has one too). */
const trashButton = (page: Page, name: string) =>
  page
    .getByRole('region', { name: 'Skills on this machine' })
    .getByRole('button', { name, exact: true });
const group = (page: Page, name: string) => list(page).getByRole('region', { name, exact: true });

test('skills: turned off and on, moved and back, copied, deleted and restored from the Trash', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  // Which request a "Failed to load resource" is about.
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  await page.goto('/skills');

  // Off from its page: the switch, the Off mark in its row, and where it was written; then Undo.
  await row(page, csv.name).click();
  const open = skill(page, csv.name);
  const toggle = open.getByRole('switch', { name: `${csv.name} turned on` });
  await expect(toggle).toBeChecked();
  await toggle.click();
  const offToast = toastOf(page, `${csv.name} turned off`);
  await expect(offToast).toContainText('settings.json');
  await expect(row(page, csv.name)).toContainText('Off');
  await expect(toggle).not.toBeChecked();
  await expect(open).toContainText('Turned off: Claude does not see it');
  await offToast.getByRole('button', { name: 'Undo' }).click();
  await expect(toggle).toBeChecked();
  await expect(row(page, csv.name)).not.toContainText('Off');
  // The notice that held the focus gives it back to the switch as it goes.
  await expect(offToast).toHaveCount(0);

  // Off from its row's own button, by keyboard, and on again.
  await row(page, notes.name).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: `Turn ${notes.name} off` })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(page, notes.name)).toContainText('Off');
  // The notice, which names the whole path written to, stands over the list's filters here, and
  // stays while the pointer is on it.
  await page.mouse.move(0, 0);
  await expect(toastOf(page, `${notes.name} turned off`)).toBeVisible();
  await expect(toastOf(page, `${notes.name} turned off`)).toHaveCount(0, { timeout: 15_000 });
  // Found by the filter for skills turned off: the list's own Filters, not the session list's
  // beside it, which shows once any session runs.
  await list(page)
    .getByRole('button', { name: /^Filters/ })
    .click();
  await page.getByRole('menuitemcheckbox', { name: /Turned off only/ }).click();
  await page.keyboard.press('Escape');
  await expect(row(page, notes.name)).toBeVisible();
  await expect(row(page, csv.name)).toHaveCount(0);
  await list(page).getByRole('button', { name: 'Clear filters' }).first().click();
  await page.getByRole('button', { name: `Turn ${notes.name} on` }).click();
  await expect(row(page, notes.name)).not.toContainText('Off');

  // Moved into the shop after a confirm that names both paths, then back with Undo.
  await row(page, csv.name).click();
  await skill(page, csv.name)
    .getByRole('button', { name: `Actions for ${csv.name}` })
    .click();
  await page.getByRole('menuitem', { name: /Move to/ }).click();
  const move = page.getByRole('alertdialog', { name: `Move ${csv.name}` });
  await chooseDestination(page, move, PROJECTS.shop);
  await expect(move).toContainText(`/claude/skills/${csv.name}`);
  await expect(move).toContainText(`/shop/.claude/skills/${csv.name}`);
  await expect(move).toContainText('uncommitted change');
  await move.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(
    group(page, PROJECTS.shop).getByRole('link', { name: new RegExp(csv.name) }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/skills\/[0-9a-f]{16}$/);
  await toastOf(page, `Moved ${csv.name}`).getByRole('button', { name: 'Undo' }).click();
  await expect(
    group(page, 'Personal').getByRole('link', { name: new RegExp(csv.name) }),
  ).toBeVisible();
  await expect(
    group(page, PROJECTS.shop).getByRole('link', { name: new RegExp(csv.name) }),
  ).toHaveCount(0);

  // Copied into the shop; the copy deleted, then emptied from the Trash for good.
  await skill(page, csv.name)
    .getByRole('button', { name: `Actions for ${csv.name}` })
    .click();
  await page.getByRole('menuitem', { name: /Copy to/ }).click();
  const copy = page.getByRole('alertdialog', { name: `Copy ${csv.name}` });
  await chooseDestination(page, copy, PROJECTS.shop);
  await expect(copy).toContainText(`/shop/.claude/skills/${csv.name}`);
  await copy.getByRole('button', { name: 'Copy', exact: true }).click();
  const copied = group(page, PROJECTS.shop).getByRole('link', { name: new RegExp(csv.name) });
  await expect(copied).toBeVisible();
  await expect(
    group(page, 'Personal').getByRole('link', { name: new RegExp(csv.name) }),
  ).toBeVisible();
  await copied.click();
  const shopCopy = page.getByRole('region', { name: `Skill ${csv.name}`, exact: true });
  await shopCopy.getByRole('button', { name: `Actions for ${csv.name}` }).click();
  await page.getByRole('menuitem', { name: /Delete/ }).click();
  const confirm = page.getByRole('alertdialog', { name: `Delete ${csv.name}?` });
  await expect(confirm).toContainText('skills trash');
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(copied).toHaveCount(0);
  await trashButton(page, 'Trash, 1').click();
  const trash = page.getByRole('region', { name: 'Skills trash' });
  await expect(trash).toContainText(`/shop/.claude/skills/${csv.name}`);
  await expect(trash).toContainText('goes for good in 30 days');
  await trash.getByRole('button', { name: `Delete ${csv.name} for good` }).click();
  await page
    .getByRole('alertdialog', { name: `Delete ${csv.name} for good?` })
    .getByRole('button', { name: 'Delete for good' })
    .click();
  await expect(trash).toContainText('Nothing deleted.');

  // Deleted and restored from the Trash, back where it was.
  await row(page, scratch.name).click();
  await skill(page, scratch.name)
    .getByRole('button', { name: `Actions for ${scratch.name}` })
    .click();
  await page.getByRole('menuitem', { name: /Delete/ }).click();
  await page
    .getByRole('alertdialog', { name: `Delete ${scratch.name}?` })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(row(page, scratch.name)).toHaveCount(0);
  await trashButton(page, 'Trash, 1').click();
  await trash.getByRole('button', { name: `Restore ${scratch.name}` }).click();
  await expect(trash).toContainText('Nothing deleted.');
  await expect(
    group(page, 'Personal').getByRole('link', { name: new RegExp(scratch.name) }),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  // From a row's menu: a plugin's skill is copied out, never moved or deleted, and says why.
  await row(page, `${plugin.name}:${plugin.skill}`).click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: /Copy to/ })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: /Move to/ })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: /Move to/ })).toContainText(
    'goes with its plugin',
  );
  await expect(menu.getByRole('menuitem', { name: /Delete/ })).toBeDisabled();
  await menu.getByRole('menuitem', { name: /Copy to/ }).click();
  const copyOut = page.getByRole('alertdialog', { name: `Copy ${plugin.skill}` });
  await expect(copyOut).toBeVisible();
  await copyOut.getByRole('button', { name: 'Cancel' }).click();
  // A personal skill deleted from its row: confirmed, the focus on another row, Undo restores it.
  await row(page, scratch.name).click({ button: 'right' });
  await menu.getByRole('menuitem', { name: /Delete/ }).click();
  await page
    .getByRole('alertdialog', { name: `Delete ${scratch.name}?` })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(row(page, scratch.name)).toHaveCount(0);
  await expect(list(page).locator('[data-skill-link]:focus')).toHaveCount(1);
  // The newest toast: the delete from its page earlier said the same.
  await page
    .locator('[data-sonner-toast][data-front="true"]')
    .filter({ hasText: `${scratch.name} is in the trash` })
    .getByRole('button', { name: 'Undo' })
    .click();
  await expect(row(page, scratch.name)).toBeVisible();

  expect(errors, 'console errors').toEqual([]);
});

test('skills changes on a phone: the switch, the move dialog and the Trash fit the screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/skills');
  await row(page, csv.name).click();
  const open = skill(page, csv.name);
  const toggle = open.getByRole('switch', { name: `${csv.name} turned on` });
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await toastOf(page, `${csv.name} turned off`).getByRole('button', { name: 'Undo' }).click();
  await expect(toggle).toBeChecked();

  await open.getByRole('button', { name: `Actions for ${csv.name}` }).click();
  await page.getByRole('menuitem', { name: /Move to/ }).click();
  const move = page.getByRole('alertdialog', { name: `Move ${csv.name}` });
  await chooseDestination(page, move, PROJECTS.shop);
  await expect(move).toContainText(`/shop/.claude/skills/${csv.name}`);
  const box = await move.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await move.getByRole('button', { name: 'Cancel' }).click();
  await expect(move).toBeHidden();

  await open.getByRole('button', { name: 'Back to the skills' }).click();
  await trashButton(page, 'Trash').click();
  await expect(page.getByRole('region', { name: 'Skills trash' })).toContainText(
    'Nothing deleted.',
  );
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});
