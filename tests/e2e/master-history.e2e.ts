// The master's earlier conversations against the e2e server, its model a few rules
// (tests/e2e/master-sdk.ts): New conversation empties the page and leads to the one before; the
// list with its first words and its day; one read with nothing to press in it, and continued; the
// other one found again from the palette; Delete now with Undo; 393 px.
import { expect, type Page, test } from '@playwright/test';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const FIRST = 'Which sessions wait on me?';
const SECOND = 'Plan the release with me';

const box = (page: Page) => page.getByRole('textbox', { name: 'Message the master' });
const chat = (page: Page) => page.getByRole('list', { name: 'Master', exact: true });
const earlier = (page: Page) => page.getByRole('list', { name: 'Earlier conversations' });
const line = (page: Page, words: string) => earlier(page).getByRole('link', { name: words });

async function ask(page: Page, words: string) {
  await box(page).fill(words);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(box(page)).toHaveValue('');
  // The answer has ended once New conversation can be chosen again.
  await expect(chat(page).locator('[aria-busy="true"]')).toHaveCount(0);
}

async function fromMenu(page: Page, name: string) {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

test('New conversation keeps the one before: found, read, continued, deleted with Undo, on a phone too', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/master');
  await ask(page, FIRST);
  await expect(chat(page)).toContainText(FIRST);

  // The page is empty after it, and says where the one before is.
  await fromMenu(page, 'New conversation');
  await expect(page.getByText(FIRST)).toHaveCount(0);
  await page.getByRole('link', { name: 'Earlier conversations' }).click();
  await expect(line(page, FIRST)).toContainText('Deleted in 7 days');
  await expect(page.getByText('Kept for 7 days without use, then deleted.')).toBeVisible();

  // Read: the words are there, no box to write in, one action.
  await line(page, FIRST).click();
  await expect(page.getByRole('list', { name: FIRST })).toContainText(FIRST);
  await expect(box(page)).toHaveCount(0);

  // Something said in the new one first, so that it is kept when the first is continued.
  await page.goto('/master');
  await ask(page, SECOND);
  await fromMenu(page, 'Earlier conversations');
  await line(page, FIRST).click();
  await page.getByRole('button', { name: 'Continue this conversation' }).click();
  await expect(page).toHaveURL(/\/master$/);
  await expect(chat(page)).toContainText(FIRST);
  await expect(chat(page)).not.toContainText(SECOND);
  await expect(chat(page)).not.toContainText('starts fresh');
  await ask(page, 'And what else?');
  await expect(chat(page)).toContainText(FIRST);

  // The other one is an earlier one now; from the palette.
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox').fill('Earlier master');
  await page.getByRole('option', { name: 'Earlier master conversations' }).click();
  await expect(line(page, SECOND)).toBeVisible();
  await expect(line(page, FIRST)).toHaveCount(0);

  // Delete now, from the line's menu, and Undo.
  await page.getByRole('button', { name: new RegExp(SECOND) }).click();
  await page.getByRole('menuitem', { name: 'Delete now' }).click();
  await expect(page.getByText('No earlier conversations.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(line(page, SECOND)).toBeVisible();

  // A phone: the line and its button under a thumb, nothing wider than the screen.
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/master/earlier');
  await expect(line(page, SECOND)).toBeVisible();
  expect((await line(page, SECOND).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await line(page, SECOND).click();
  const go = page.getByRole('button', { name: 'Continue this conversation' });
  await expect(go).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(problems).toEqual([]);
});
