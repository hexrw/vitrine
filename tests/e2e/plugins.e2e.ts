// The Skills page's Plugins view against the seeded Claude folder (seed.ts, fixture.ts): one local
// marketplace offering lint-kit, installed at an older version, and tide-watch, not installed.
// The view from the Skills page's tab (with its count of updates), grouped by marketplace,
// filtered by state and by words, reached by keyboard; the marketplace refreshed; tide-watch open
// with its hook and MCP server called out apart; installed after a confirm that repeats them (the
// fake `claude` of tests/sessions-env.ts does what Claude Code does), its skill then on the Skills
// page; and uninstalled after a confirm, so the seeded folder ends as it began. Then the same at
// 390 px wide, list then plugin then the dialog, with nothing wider than the screen.
import { expect, type Page, test } from '@playwright/test';
import { PLUGINS_SEED } from './fixture.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const { market, marketDescription, installed, offer } = PLUGINS_SEED;

const list = (page: Page) => page.getByRole('navigation', { name: 'Plugins offered' });
const row = (page: Page, name: string) =>
  list(page).getByRole('link', { name: new RegExp(`^${name}`) });
/** The open plugin, beside the list. */
const pane = (page: Page, name: string) =>
  page.getByRole('region', { name: `Plugin ${name}`, exact: true });
const runsCode = 'Runs code in every session';
const toastOf = (page: Page, text: string) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('plugins: browse, see what a plugin runs, install it after a confirm, uninstall it', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/skills');
  const tabs = page.getByRole('navigation', { name: 'Skills and plugins' });
  const pluginsTab = tabs.getByRole('link', { name: 'Plugins, 1 update available' });
  await expect(pluginsTab).toBeVisible();
  await pluginsTab.click();
  await expect(page).toHaveURL(/\/skills\/plugins$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Plugins' })).toBeAttached();

  // Under their marketplace: lint-kit installed and behind its catalogue, tide-watch not installed.
  const group = list(page).getByRole('region', { name: market, exact: true });
  await expect(group.getByRole('link', { name: new RegExp(`^${installed.name}`) })).toContainText(
    `InstalledUpdate${installed.version}`,
  );
  await expect(group.getByRole('link', { name: new RegExp(`^${offer.name}`) })).toBeVisible();
  const summary = page.getByRole('region', { name: 'Plugins on this machine' });
  await expect(summary).toContainText('2 plugins in 1 marketplace, 1 installed');
  // Only the ones with an update, and back.
  await summary.getByRole('button', { name: '1 update' }).click();
  await expect(row(page, offer.name)).toHaveCount(0);
  await summary.getByRole('button', { name: '1 update' }).click();
  await expect(row(page, offer.name)).toBeVisible();

  // The marketplaces beside the list, each refreshed through Claude Code's command.
  const overview = page.getByRole('region', { name: 'All marketplaces at a glance' });
  await expect(overview).toContainText(marketDescription);
  await overview.getByRole('button', { name: `Refresh ${market}` }).click();
  await expect(toastOf(page, `${market} refreshed`)).toBeVisible();

  // By keyboard: / to the filter, words from the author, Enter opens the first one.
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('/');
  const filter = page.getByRole('searchbox', { name: 'Filter the plugins' });
  await expect(filter).toBeFocused();
  await page.keyboard.type(offer.author);
  await expect(row(page, installed.name)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/skills/plugins/${offer.name}(@|%40)${market}$`));
  await expect(row(page, offer.name)).toBeFocused();
  await filter.fill('');

  // What it brings, with what runs code set apart.
  const open = pane(page, offer.name);
  await expect(open.getByRole('heading', { level: 2, name: offer.name })).toBeVisible();
  const runs = open.getByRole('region', { name: runsCode });
  await expect(runs).toContainText(offer.hookEvent);
  await expect(runs).toContainText(offer.hookCommand);
  await expect(runs).toContainText(offer.server);
  await expect(runs).toContainText(offer.serverCommand);
  await expect(open).toContainText(offer.skillDescription);
  await expect(open).toContainText('Not installed.');

  // Install, after a confirm that repeats what it runs and names the command.
  await open.getByRole('button', { name: 'Install…' }).click();
  const confirm = page.getByRole('alertdialog', { name: `Install ${offer.name}?` });
  await expect(confirm.getByRole('region', { name: runsCode })).toContainText(offer.hookCommand);
  await expect(confirm).toContainText(`claude plugin install ${offer.name}@${market} --scope user`);
  await confirm.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(toastOf(page, `Installed ${offer.name}`)).toContainText('/reload-plugins');
  await expect(open).toContainText('Every project, 0.4.0, On');
  await expect(row(page, offer.name)).toContainText('Installed');

  // Its skill is on the Skills page now, linked from here.
  await open.getByRole('link', { name: `${offer.name}:${offer.skill}` }).click();
  await expect(page).toHaveURL(/\/skills\/[0-9a-f]{16}$/);
  await expect(
    page.getByRole('region', { name: `Skill ${offer.skill}`, exact: true }),
  ).toContainText(offer.skillDescription);
  await page.goBack();

  // Uninstall, after a confirm.
  await open.getByRole('button', { name: `Actions for ${offer.name}` }).click();
  await page.getByRole('menuitem', { name: /^Uninstall…/ }).click();
  const remove = page.getByRole('alertdialog', { name: `Uninstall ${offer.name}?` });
  await expect(remove).toContainText(
    `claude plugin uninstall ${offer.name}@${market} --scope user`,
  );
  await remove.getByRole('button', { name: 'Uninstall', exact: true }).click();
  await expect(toastOf(page, `Uninstalled ${offer.name}`)).toBeVisible();
  await expect(open).toContainText('Not installed.');
  await expect(row(page, offer.name)).not.toContainText('Installed');

  expect(errors).toEqual([]);
});

test('plugins at 390 px: the list, then a plugin and its install dialog, nothing wider than the screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/skills/plugins');
  await expect(row(page, offer.name)).toBeVisible();
  expect(await overflow(page)).toBe(0);

  await row(page, offer.name).click();
  const open = pane(page, offer.name);
  await expect(open.getByRole('region', { name: runsCode })).toBeVisible();
  await expect(list(page)).toBeHidden();
  expect(await overflow(page)).toBe(0);

  await open.getByRole('button', { name: 'Install…' }).click();
  const confirm = page.getByRole('alertdialog', { name: `Install ${offer.name}?` });
  await expect(confirm.getByRole('region', { name: runsCode })).toBeVisible();
  const box = await confirm.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  expect(await overflow(page)).toBe(0);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);

  await open.getByRole('button', { name: 'Back to the plugins' }).click();
  await expect(row(page, offer.name)).toBeVisible();
});
