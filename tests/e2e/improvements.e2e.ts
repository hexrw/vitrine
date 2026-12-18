// Improvements against the e2e server and the seed's suggestions (four new: two from the cart
// session, the checkout session's duplicate of its first and Vitrine's own; one withdrawn; and a
// reviewer's batch of three proposed changes): the column's entry opens the page, the tabs count
// them, a filter and the search narrow the list, a row's details open by keyboard, Withdraw moves
// it to the Withdrawn tab, and the cart session's page shows its Suggestions block with the
// states. Then the batch, from To do's entry: three cards, Approve by key, Edit and save, Reject
// with a quick choice, the entry gone, the approved text copied. It leaves the cart's skill
// suggestion withdrawn and the batch decided.
import { expect, type Page, test } from '@playwright/test';
import { BATCH, BATCH_EDITED, BATCH_TODO, SESSIONS, SUGGESTIONS } from './fixture.ts';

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
  await page.goto('/everything');
  await column(page).getByRole('link', { name: 'Improvements', exact: true }).click();
  await expect(page).toHaveURL(/\/improvements$/);
  await expect(page.getByRole('heading', { name: 'Improvements', level: 1 })).toBeVisible();

  // The tabs: New (the tab in view), Proposed (the batch's), Withdrawn, All; each with its count.
  await expect(tab(page, 'New 4')).toHaveAttribute('data-state', 'active');
  await expect(tab(page, 'Withdrawn 1')).toBeVisible();
  await expect(tab(page, 'Proposed 3')).toBeVisible();
  await expect(tab(page, 'All 8')).toBeVisible();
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

test('Improvements: a reviewer’s batch from To do, Approve by key, Edit, Reject with a quick choice, Copy', async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });

  // To do: one entry for the batch, naming its count; it opens the batch.
  await page.goto('/todo');
  const entry = page.locator('[data-todo-improvements]');
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(BATCH_TODO);
  await entry.getByRole('link', { name: 'Decide' }).click();
  await expect(page).toHaveURL(/\/improvements\?.*view=batches/);
  await expect(page.getByRole('tab', { name: 'Batches', exact: true })).toHaveAttribute(
    'data-state',
    'active',
  );

  // The batch: its count by target, then three cards, each by its heading.
  const cards = page.getByRole('main').locator('li[data-change]');
  await expect(cards).toHaveCount(3);
  await expect(page.locator('[data-batch-head]').first()).toContainText(
    '3 changes to decide: 2 Global instructions, 1 Project instructions',
  );
  const card = (heading: string) => cards.filter({ hasText: `under “${heading}”` });
  const plain = card(BATCH.plain.heading);
  const weak = card(BATCH.weakens.heading);
  const vitrine = card(BATCH.vitrine.heading);
  await expect(weak.locator('[data-line="removed"]')).toContainText(BATCH.weakens.replaces);
  await expect(weak.locator('[data-line="added"]')).toContainText(BATCH.weakens.draft);
  await expect(weak.locator('[data-flag="weakens"]')).toBeVisible();
  await expect(weak.locator('[data-flag="replaces"]')).toBeVisible();
  await expect(vitrine.locator('[data-flag="vitrine"]')).toBeVisible();
  await expect(plain).toContainText('Reviewer: Accepted.');
  await expect(plain.getByRole('link', { name: SESSIONS.checkout.name })).toBeVisible();

  // Approve by key: a on the card in focus.
  await vitrine.locator('[data-change-focus]').focus();
  await page.keyboard.press('a');
  await expect(vitrine).toHaveAttribute('data-change-state', 'approved');
  await expect(vitrine.locator('[data-approved-text]')).toContainText(BATCH.vitrine.draft);

  // Edit: the drafted text in a field; saving approves the owner's words.
  await plain.getByRole('button', { name: 'Edit', exact: true }).click();
  const field = plain.getByRole('textbox', { name: 'The text to approve' });
  await expect(field).toHaveValue(BATCH.plain.draft);
  await field.fill(BATCH_EDITED);
  await plain.getByRole('button', { name: 'Save and approve' }).click();
  await expect(plain).toHaveAttribute('data-change-state', 'approved');
  await expect(plain.locator('[data-approved-text]')).toContainText(BATCH_EDITED);
  await expect(plain).toContainText('Applying comes later; copy the text to use it now.');

  // Reject with a quick choice.
  await weak.getByRole('button', { name: 'Reject', exact: true }).click();
  await weak.locator('[data-quick="too-specific"]').click();
  await weak.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(weak).toHaveAttribute('data-change-state', 'rejected');
  await expect(weak.locator('[data-decision]')).toContainText('Rejected: Too specific');
  await expect(page.locator('[data-batch-head]').first()).toContainText('Every change decided');

  // The approved text, copied.
  await plain.getByRole('button', { name: 'Copy the text' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(BATCH_EDITED);

  // To do's entry is gone once every change is decided.
  await page.goto('/todo');
  await expect(page.getByRole('heading', { name: 'To do', level: 1 })).toBeVisible();
  await expect(page.locator('[data-todo-improvements]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
