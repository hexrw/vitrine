// To do's frame, for the specs that act there: a line of its list, and the detail beside it, which
// holds the current line's words, form and buttons.
import { expect, type Locator, type Page } from '@playwright/test';

/** An item's line, by its title (not a dialog of Claude Code's that asks the same). */
export const todoLine = (page: Page, title: string): Locator =>
  page.getByRole('main').locator('li[data-todo]').filter({ hasText: title });

/** The detail that shows. */
export const todoDetail = (page: Page): Locator =>
  page.getByRole('main').locator('[data-todo-detail]');

/** Presses a line (`li`) and waits for its detail. */
export async function openLine(page: Page, line: Locator): Promise<Locator> {
  const button = line.locator('[data-todo-open]');
  const key = await button.getAttribute('data-todo-open');
  await button.click();
  const detail = page.getByRole('main').locator(`[data-todo-detail="${key}"]`);
  await expect(detail).toBeVisible();
  return detail;
}

/** An item's detail, once its line is pressed. */
export const openTodo = (page: Page, title: string): Promise<Locator> =>
  openLine(page, todoLine(page, title));
