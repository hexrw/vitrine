// Improvements against the e2e server and the seed's five suggestions (four new: two from the
// cart session, the checkout session's duplicate of its first and Vitrine's own; one withdrawn):
// the column's entry opens the page, the tabs count them, a filter and the search narrow the
// list, a row's details open by keyboard, Withdraw moves it to the Withdrawn tab, and the cart
// session's page shows its Suggestions block with the states. It leaves the cart's skill
// suggestion withdrawn.
import { expect, type Page, test } from '@playwright/test';
import { SESSIONS, SUGGESTIONS } from './fixture.ts';

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

const column = (page: Page) => page.getByRole('navigation', { name: 'Vitrine', exact: true });
const rows = (page: Page) => page.getByRole('main').locator('li[data-suggestion]');
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

test('Improvements: the entry, the tabs’ counts, a filter and the search, details by keyboard, Withdraw, the session’s block', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await column(page).getByRole('link', { name: 'Improvements', exact: true }).click();
  await expect(page).toHaveURL(/\/improvements$/);
  await expect(page.getByRole('heading', { name: 'Improvements', level: 1 })).toBeVisible();

  // The tabs: New (the tab in view), Withdrawn, All; each with its count.
  await expect(tab(page, 'New 4')).toHaveAttribute('data-state', 'active');
  await expect(tab(page, 'Withdrawn 1')).toBeVisible();
  await expect(tab(page, 'All 5')).toBeVisible();
  await expect(rows(page)).toHaveCount(4);
  // The checkout session's repeat links to the first; Vitrine's own names no session.
  await expect(row(page, SESSIONS.checkout.name)).toContainText('Same as an earlier suggestion');
  await expect(row(page, SUGGESTIONS.vitrine.text)).toContainText('Vitrine, from a repeat');

  // A filter: Vitrine's own only, then every source again.
  await page.getByRole('combobox', { name: 'Source' }).click();
  await page.getByRole('option', { name: 'Vitrine', exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText(SUGGESTIONS.vitrine.text);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(rows(page)).toHaveCount(4);

  // The search: every word must be found.
  const search = page.getByRole('searchbox', { name: 'Search suggestions' });
  await search.fill('rule goes');
  await expect(rows(page)).toHaveCount(1);
  const skill = row(page, SUGGESTIONS.skill.text);
  await expect(skill).toContainText('Skill: review');

  // Its details by keyboard: Enter on the row opens them.
  const button = skill.locator('[data-suggestion-row]');
  await button.focus();
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(skill).toContainText(SUGGESTIONS.skill.what);
  await expect(skill).toContainText(SUGGESTIONS.skill.why);
  await expect(skill.locator('dl').getByRole('link', { name: SESSIONS.cart.name })).toBeVisible();

  // Withdraw, the details' button: it leaves New for Withdrawn.
  await skill.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(page.getByText('Withdrawn', { exact: true }).first()).toBeVisible();
  await expect(tab(page, 'New 3')).toBeVisible();
  await expect(tab(page, 'Withdrawn 2')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await search.fill('');
  await tab(page, 'Withdrawn 2').click();
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, SUGGESTIONS.skill.text)).toContainText('Withdrawn');
  // A withdrawn one's menu offers Withdraw no more.
  await row(page, SUGGESTIONS.skill.text)
    .getByRole('button', { name: /: more$/ })
    .click();
  await expect(page.getByRole('menuitem', { name: /Copy the change/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Withdraw/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The cart session's page: its Suggestions block, closed to its counts, open to its two.
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await showEntry(page, 'Suggestions');
  const block = page.getByRole('region', { name: 'Suggestions', exact: true });
  await expect(block).toContainText('1 new, 1 withdrawn');
  await block.getByRole('button', { name: /^Suggestions/ }).click();
  await expect(block.locator('li[data-suggestion]')).toHaveCount(2);
  await expect(block.locator('li[data-suggestion]').first()).toContainText(SUGGESTIONS.skill.text);
  await expect(
    block.locator('li[data-suggestion]').filter({ hasText: SUGGESTIONS.tests.text }),
  ).toContainText('New');
  // A session with none has no block.
  await page.goto(`/s/${SESSIONS.search.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Suggestions', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
