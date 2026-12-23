// How sessions confirmed their work, against the seeded store (seed.ts, fixture.ts): the
// cart's Verified block, collapsed to one line and open to each check (how it was confirmed,
// its command seen running, its steps, a line for the owner that copies), what was not checked;
// the owner's "Not right" with a note; the board's check state and its "Waiting for your
// check" filter; the same group on the To do page. Runs after todo.e2e.ts (files run in name
// order) because it changes what the board shows.
import { expect, type Page, test } from '@playwright/test';
import { CHECKS, SESSIONS } from './fixture.ts';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const having = (text: string) => new RegExp(literal(text));

/** The Verified block of the session page that is open. */
const block = (page: Page) =>
  page.getByRole('main').getByRole('region', { name: 'Verified', exact: true });

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

test('verified: the block, a line to copy, Not right with a note, the board and To do', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`/s/${SESSIONS.cart.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SESSIONS.cart.name);
  await showEntry(page, 'Verified');
  const verified = block(page);
  const toggle = verified.getByRole('button', { name: /^Verified/ });
  // Collapsed, with its state in one line: the test ran (once, though run twice), the browser
  // check was seen, one thing was not checked.
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toContainText('1 ran, 1 seen · 1 not checked');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  const testCheck = verified.getByRole('listitem').filter({ hasText: CHECKS.command });
  await expect(testCheck).toHaveCount(1);
  await expect(testCheck).toContainText('Ran');
  await expect(testCheck).toContainText('Failed first');
  await expect(testCheck).toContainText('Seen in this session');

  const browser = verified.getByRole('listitem').filter({ hasText: CHECKS.browser });
  await expect(browser).toContainText('Seen');
  await expect(browser.getByRole('link', { name: CHECKS.at })).toHaveAttribute('href', CHECKS.at);
  const steps = browser.getByRole('list', { name: 'Steps to reproduce' }).getByRole('listitem');
  await expect(steps).toHaveText([...CHECKS.steps]);
  await expect(browser).toContainText(`Expected: ${CHECKS.expect}`);
  const yourself = browser.getByRole('figure', { name: 'Check it yourself' });
  await expect(yourself).toContainText(CHECKS.yourself);
  await yourself.getByRole('button', { name: 'Copy how to check it' }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(CHECKS.yourself);

  const notChecked = verified.getByRole('region', { name: 'Not checked' });
  await expect(notChecked).toContainText(CHECKS.notChecked);
  await expect(notChecked).toContainText(CHECKS.why);

  // The owner says it is not right, with a note: shown on the block and its line.
  await verified.getByRole('button', { name: 'Not right' }).click();
  await verified.getByLabel('What is not right (optional)').fill(CHECKS.note);
  await verified.getByRole('button', { name: 'Send' }).click();
  await expect(verified).toContainText('You said it is not right');
  await expect(verified).toContainText(CHECKS.note);
  await expect(toggle).toContainText('Not right');

  // Everything: the cart's card says so; the filter keeps the session that waits for a check.
  await page.goto('/everything');
  await expect(page.getByRole('heading', { level: 1, name: 'Everything' })).toBeVisible();
  const main = page.getByRole('main');
  const cart = main.getByRole('link', { name: having(SESSIONS.cart.name) }).first();
  await expect(cart).toContainText('Not right');
  // The mark comes before everything that may drop into the card's "+N", so it always shows.
  const mark = cart.locator('p > [data-check-state]:first-child');
  await expect(mark).toHaveText('Not right');
  await page.setViewportSize({ width: 800, height: 900 });
  await mark.scrollIntoViewIfNeeded();
  await expect(mark).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 720 });
  const filter = page.getByRole('button', { name: /^Waiting for your check/ });
  await expect(filter).toContainText('1');
  await filter.click();
  await expect(page).toHaveURL(/check=true/);
  const invoices = main.getByRole('link', { name: having(SESSIONS.invoices.name) }).first();
  await expect(invoices).toContainText('Verified');
  await expect(main.getByRole('link', { name: having(SESSIONS.cart.name) })).toHaveCount(0);

  // To do: the same session, in its own group; it opens the checks, ready to answer.
  await page.goto('/todo');
  const group = page.getByRole('main').getByRole('region', { name: 'Waiting for your check' });
  await expect(group.getByRole('listitem')).toHaveCount(1);
  await expect(group).toContainText(SESSIONS.invoices.name);
  const badge = page.locator('[data-sidebar="menu-badge"]', { hasText: 'Open in To do' });
  await expect(badge).toHaveText(/^Open in To do: \d+$/);
  const open = Number(((await badge.textContent()) ?? '').replace(/\D/g, ''));
  await group.getByRole('link', { name: 'Look at the checks' }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${SESSIONS.invoices.id}#verified$`));
  const theirs = block(page);
  await expect(theirs.getByRole('button', { name: /^Verified/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(theirs).toContainText(CHECKS.invoices);
  await expect(theirs.getByRole('figure', { name: 'Check it yourself' })).toContainText(
    CHECKS.invoicesYourself,
  );
  await theirs.getByRole('button', { name: 'Looks right' }).click();
  await expect(theirs).toContainText('You checked it: looks right');
  // It no longer waits, so the sidebar's count is one lower.
  if (open > 1) await expect(badge).toHaveText(`Open in To do: ${open - 1}`);
  else await expect(badge).toHaveCount(0);

  expect(errors, 'console errors').toEqual([]);
});
