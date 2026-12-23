// The To do page against the seeded store (seed.ts, fixture.ts): action items from two
// sessions, a draft copied exactly as written, an item's history, marking one done (the
// sidebar's count and the session follow), and the closed view with an expired item. It runs
// after app.e2e.ts (files run in name order) because it changes what the board shows.
import { expect, type Locator, type Page, test } from '@playwright/test';
import { ACTIONS, OPEN_QUESTION, SESSIONS } from './fixture.ts';

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The count beside To do in the sidebar. */
const badge = (page: Page) => page.locator('[data-sidebar="menu-badge"]', { hasText: 'Needs you' });

/** An item of the list, by its title (not a dialog of Claude Code's that asks the same). */
const item = (page: Page, title: string): Locator =>
  page.getByRole('main').locator('li[data-todo]').filter({ hasText: title });

test('to do: items from two sessions, a draft copied, its history, done, and the closed view', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/todo');
  await expect(page.getByRole('heading', { level: 1, name: 'To do' })).toBeVisible();
  // Two open action items, the open question, the dialog checkout waits on and the invoices waiting
  // for a check: five.
  await expect(badge(page)).toHaveText('Needs you: 5');
  await expect(page.locator('[data-check-session]')).toHaveCount(1);
  const reply = item(page, ACTIONS.cart.title);
  const message = item(page, ACTIONS.checkout.title);
  await expect(
    reply.getByRole('link', { name: new RegExp(literal(SESSIONS.cart.name)) }),
  ).toBeVisible();
  await expect(
    message.getByRole('link', { name: new RegExp(literal(SESSIONS.checkout.name)) }),
  ).toBeVisible();
  await expect(message).toContainText(`to ${ACTIONS.checkout.to}`);
  await expect(item(page, OPEN_QUESTION)).toBeVisible();

  // The draft, exactly as written: leading spaces, the blank line and the last newline.
  await reply.getByRole('button', { name: 'Copy the draft' }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(ACTIONS.cart.draft);

  // Its history: two versions, the newest first, with the draft that changed.
  await reply.getByRole('button', { name: /^History, 2 versions/ }).click();
  const versions = reply.getByRole('list', { name: 'Versions' }).getByRole('listitem');
  await expect(versions).toHaveCount(2);
  await expect(versions.first()).toContainText('Version 2');
  await expect(versions.first()).toContainText('the old endpoint stays for one release');
  await expect(versions.last()).toContainText('Version 1');

  // Done: it leaves the list; the count and the session follow.
  await reply.getByRole('button', { name: 'Mark done' }).click();
  await expect(reply).toHaveCount(0);
  await expect(badge(page)).toHaveText('Needs you: 4');

  // The closed view: the item just done, and the one nobody touched, expired.
  await page.getByRole('tab', { name: 'Closed' }).click();
  await expect(page).toHaveURL(/view=closed/);
  await expect(item(page, ACTIONS.cart.title)).toContainText(/Done in Vitrine /);
  await expect(item(page, ACTIONS.expired.title)).toContainText('Expired');
  await expect(
    item(page, ACTIONS.expired.title).getByRole('button', { name: 'Reopen' }),
  ).toBeVisible();

  await page.goto(`/s/${SESSIONS.cart.id}`);
  await showEntry(page, 'Work');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SESSIONS.cart.name);
  const row = page.getByRole('main').getByRole('region', { name: 'Action items', exact: true });
  await expect(row).toContainText('All closed');
  await expect(page.getByRole('list', { name: 'Open action items' })).toHaveCount(0);

  expect(errors, 'console errors').toEqual([]);
});
