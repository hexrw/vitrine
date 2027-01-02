// The app's column for the specs that go through it: its landmark, a page chosen from the rail or
// from its More menu, which takes the pages the rail has no room for, More's other entries, the
// switch between the simple view and Advanced mode, Search, which opens the palette, and the
// Sessions list's View menu.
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

/** Search, last of the rail's main places: it opens the palette, and its name says the key. */
export const paletteButton = (page: Page): Locator =>
  column(page).getByRole('button', { name: /^Search and commands \((⌘K|Ctrl K)\)$/ });

/** The switch between the simple view and Advanced mode, on the rail under its pages. */
export const modeSwitch = (page: Page): Locator =>
  column(page).getByRole('button', { name: 'Advanced mode', exact: true });

/**
 * An entry of More that is no page: the shortcuts, the heavy slot and, only while the rail is too
 * short for them, the Advanced mode switch and Search.
 */
export const moreEntry = async (
  page: Page,
  id: 'shortcuts' | 'slot' | 'mode' | 'palette',
): Promise<Locator> => (await openMore(page)).locator(`[data-more="${id}"]`);

/**
 * Clicks a page's link in the column: on the rail, or in the More menu that takes the system pages
 * and those the rail has no room for. Resolves to what marks the page as the one shown: its icon on
 * the rail, or the More button that holds it.
 */
export async function choosePage(page: Page, name: string): Promise<Locator> {
  // The rail is drawn once Search, which always stays on it, shows.
  await expect(paletteButton(page)).toBeVisible();
  // Its icon there, not a link of the same name in the words of the list beside it.
  const onRail = column(page)
    .getByRole('link', { name, exact: true })
    .and(page.locator('[data-column-icon]'));
  if ((await onRail.count()) > 0) {
    try {
      await onRail.click({ timeout: 2000 });
      return onRail;
    } catch (error) {
      // The rail's foot (the slot, the load) comes a moment after its icons and may take the room
      // of the last ones, which are in More then. An icon that stands and takes no click is a fault.
      if ((await onRail.count()) > 0) throw error;
    }
  }
  await (await openMore(page)).getByRole('link', { name: new RegExp(`^${name}`) }).click();
  return column(page).getByRole('button', { name: 'More pages', exact: true });
}

/** The Sessions list's View menu, opened: what it shows, its filters, groups, order and density. */
export async function openListView(page: Page): Promise<Locator> {
  await page.locator('[data-list-view]').first().click();
  const menu = page.getByRole('menu').first();
  await expect(menu).toBeVisible();
  return menu;
}

/** Chooses what the list shows, from its View menu, and closes it. */
export async function showInList(
  page: Page,
  what: 'all' | 'running' | 'needs' | 'archived',
): Promise<void> {
  const menu = await openListView(page);
  await menu.locator(`[data-quick="${what}"]`).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
}

/** The filters of the View menu, opened: states, the cache, the kind, projects. Not Clear filters. */
export async function openListFilters(page: Page): Promise<void> {
  await (await openListView(page)).getByRole('menuitem', { name: /^Filters/ }).click();
  await expect(page.getByRole('menuitemcheckbox').first()).toBeVisible();
}
