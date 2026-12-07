// The Skills page against the seeded store (seed.ts, fixture.ts): the skills of the seeded Claude
// folder, the shop and a plugin under their sources; a search that finds a word only in a skill's
// instructions; a skill with its description, a supporting file and the session that used it,
// whose page the usage links to; a linked skill's real folder; and the page at 390 px wide, list
// then skill, with nothing wider than the screen. Read-only: it changes nothing later specs see.
import { expect, type Page, test } from '@playwright/test';
import { PROJECTS, SESSIONS, SKILLS_SEED } from './fixture.ts';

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

  await page.goto('/');
  await page.getByRole('link', { name: 'Skills', exact: true }).click();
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
