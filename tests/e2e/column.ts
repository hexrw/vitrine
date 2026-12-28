// The app's column for the specs that go through it: its landmark, a page chosen from the rail or
// from its More menu, which takes the pages the rail has no room for, and More's other entries.
import { expect, type Locator, type Page } from '@playwright/test';

export const column = (page: Page) =>
  page.getByRole('navigation', { name: 'Vitrine', exact: true });

/** More, opened: its list. */
async function openMore(page: Page): Promise<Locator> {
  await column(page).getByRole('button', { name: 'More pages', exact: true }).click();
  const list = page.getByRole('list', { name: 'More pages' });
  await expect(list).toBeVisible();
  return list;
}

/** An entry of More that is no page: the shortcuts, the heavy slot, the Advanced mode switch. */
export const moreEntry = async (page: Page, id: 'shortcuts' | 'slot' | 'mode'): Promise<Locator> =>
  (await openMore(page)).locator(`[data-more="${id}"]`);

/**
 * Clicks a page's link in the column: on the rail, or in the More menu that takes the system pages
 * and those the rail has no room for. Resolves to what marks the page as the one shown: its icon on
 * the rail, or the More button that holds it.
 */
export async function choosePage(page: Page, name: string): Promise<Locator> {
  // The rail is drawn once Search, which always stays on it, shows.
  await expect(
    column(page).getByRole('link', { name: 'Search everything', exact: true }),
  ).toBeVisible();
  // Its icon there, not a link of the same name in the words of the list beside it.
  const onRail = column(page)
    .getByRole('link', { name, exact: true })
    .and(page.locator('[data-column-icon]'));
  if ((await onRail.count()) > 0) {
    await onRail.click();
    return onRail;
  }
  await (await openMore(page)).getByRole('link', { name: new RegExp(`^${name}`) }).click();
  return column(page).getByRole('button', { name: 'More pages', exact: true });
}
