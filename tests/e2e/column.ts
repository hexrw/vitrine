// The app's one column for the specs that go through it: its landmark, and a page chosen from its
// row or from the More menu that takes what the row has no room for.
import { expect, type Locator, type Page } from '@playwright/test';

export const column = (page: Page) =>
  page.getByRole('navigation', { name: 'Vitrine', exact: true });

/**
 * Clicks a page's link in the column: in its row, or in the More menu that takes the pages its
 * row has no room for (every page but Sessions, To do, Inbox and Search at 1440 px). Resolves to what marks the page as the one
 * shown: its icon in the row, or the More button that holds it.
 */
export async function choosePage(page: Page, name: string): Promise<Locator> {
  // The row is drawn once Search, which always stays in it, shows.
  await expect(
    column(page).getByRole('link', { name: 'Search everything', exact: true }),
  ).toBeVisible();
  // Its icon there, not a link of the same name in the words of the list under it.
  const inRow = column(page)
    .getByRole('link', { name, exact: true })
    .and(page.locator('[data-column-icon]'));
  if ((await inRow.count()) > 0) {
    await inRow.click();
    return inRow;
  }
  const mores = column(page).getByRole('button', { name: 'More pages', exact: true });
  for (let i = 0; i < (await mores.count()); i++) {
    const more = mores.nth(i);
    await more.click();
    const link = page
      .getByRole('list', { name: 'More pages' })
      .getByRole('link', { name: new RegExp(`^${name}`) });
    await expect(page.getByRole('list', { name: 'More pages' })).toBeVisible();
    if ((await link.count()) > 0) {
      await link.click();
      return more;
    }
    await page.keyboard.press('Escape');
    await expect(page.getByRole('list', { name: 'More pages' })).toHaveCount(0);
  }
  throw new Error(`${name} is neither in the column's row nor in its More menus`);
}
