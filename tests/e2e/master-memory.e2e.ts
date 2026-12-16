// The master's memory against the e2e server, its model a few rules (tests/e2e/master-sdk.ts): a
// memory kept in the chat shows "Remembered" with Undo; a rule waits for Keep, pressed by the
// keys; the Memory page from the Master page's menu lists them; Edit by the mouse, Pin and Delete
// by the keys; a new conversation's first answer uses the pinned memory; 390 px, light and dark.
import { expect, type Locator, type Page, test } from '@playwright/test';

const box = (page: Page) => page.getByRole('textbox', { name: 'Message the master' });
const card = (page: Page, text: string) =>
  page.locator('[data-master-card="remember"]').filter({ hasText: text });

async function ask(page: Page, words: string) {
  await box(page).fill(words);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(box(page)).toHaveValue('');
}

/** Arrow keys down an open menu until `item` has the focus. */
async function downTo(page: Page, item: Locator): Promise<void> {
  for (let i = 0; i < 10 && !(await item.evaluate((el) => el === document.activeElement)); i++) {
    const before = await page.evaluateHandle(() => document.activeElement);
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction((was) => document.activeElement !== was, before);
    await before.dispose();
  }
  await expect(item).toBeFocused();
}

async function newConversation(page: Page) {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  const item = page.getByRole('menuitem', { name: 'New conversation' });
  if (await item.isDisabled()) await page.keyboard.press('Escape');
  else await item.click();
}

test('the memory: Remembered with Undo, a rule kept by Keep, the Memory page by mouse and keys, recall in a new conversation', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('/master');
  await expect(page.getByRole('heading', { level: 1, name: 'Master' })).toBeVisible();
  await newConversation(page);

  // Kept at once, with Undo; Undo forgets it.
  await ask(page, 'remember that answers should be short');
  const short = card(page, 'Remembered: answers should be short');
  await expect(short).toBeVisible();
  await short.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'Forgotten: answers should be short')).toBeVisible();
  await ask(page, 'remember that answers should be short and plain');
  await expect(card(page, 'Remembered: answers should be short and plain')).toBeVisible();

  // A rule waits for Keep; Enter on Keep keeps it.
  await ask(page, 'as a rule ask me before compacting a session');
  const rule = card(page, 'Keep this rule? ask me before compacting a session');
  await expect(rule).toBeVisible();
  await rule.getByRole('button', { name: 'Keep' }).focus();
  await page.keyboard.press('Enter');
  await expect(card(page, 'Remembered: ask me before compacting a session')).toBeVisible();

  // The Memory page, from the Master page's menu.
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Memory' }).click();
  await expect(page).toHaveURL(/\/master\/memory$/);
  // The app hands the focus to a new page's heading, once more after 350 ms (src/routes/root.tsx):
  // a menu opened before then would lose it and close.
  await expect(page.getByRole('heading', { level: 1, name: 'Memory' })).toBeFocused();
  await page.waitForTimeout(400);
  const everywhere = page.getByRole('region', { name: 'Everywhere' });
  await expect(everywhere.getByText('answers should be short and plain')).toBeVisible();
  await expect(everywhere.getByText('Rule · From the chat · Never used')).toBeVisible();
  await expect(everywhere.getByText('answers should be short', { exact: true })).toHaveCount(0);

  // Edit by the mouse: the earlier text is kept as a version.
  await page.getByRole('button', { name: 'answers should be short and plain: more' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit memory' });
  await dialog.getByLabel('Text').fill('answers should be short, plain and kind');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  const kept = page.locator('li[data-memory]').filter({ hasText: 'short, plain and kind' });
  await expect(kept.getByText(/1 earlier version/)).toBeVisible();

  // Pin by the keys: Enter on its "more" button, down to Pin, Enter.
  await page.getByRole('button', { name: 'answers should be short, plain and kind: more' }).focus();
  await page.keyboard.press('Enter');
  await downTo(page, page.getByRole('menuitem', { name: 'Pin' }));
  await page.keyboard.press('Enter');
  await expect(kept.getByText('pinned', { exact: true })).toBeVisible();

  // Delete by the keys: Shift+F10 on the rule, down to Delete, then the dialog's Delete.
  await page.getByRole('button', { name: 'ask me before compacting a session: more' }).focus();
  await page.keyboard.press('Shift+F10');
  await downTo(page, page.getByRole('menuitem', { name: 'Delete' }));
  await page.keyboard.press('Enter');
  const confirm = page.getByRole('alertdialog', { name: 'Delete this memory?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Delete' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('ask me before compacting a session')).toHaveCount(0);

  // A new conversation's first answer reads the pinned memory.
  await page.goto('/master');
  await newConversation(page);
  await ask(page, 'how should you answer?');
  await expect(
    page.getByText('As you asked: answers should be short, plain and kind'),
  ).toBeVisible();

  // At 390 px, dark: nothing wider than the window.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/master/memory');
  await expect(page.getByText('answers should be short, plain and kind')).toBeVisible();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(390);
  expect(problems).toEqual([]);
});
