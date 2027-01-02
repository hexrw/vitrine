// A project's tickets by the Status of a GitHub Project (docs/tickets-board.md) against the e2e server
// and its fake GitHub: the one linked gives the columns; what is missing when the login may not read
// Projects, in one line with the command; which one, when several are linked, chosen in Ticket
// sources or given by its address; and all of it on a phone.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type { ProjectsResponse } from '../../src/shared/types.ts';
import type { StubProject } from '../github-projects.ts';
import { SESSIONS, WORK_ITEMS } from './fixture.ts';
import { setGitHubProjects } from './github-projects.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const DELIVERY: StubProject = {
  owner: 'example',
  number: 4,
  title: 'Delivery',
  statuses: ['Backlog', 'Building', 'In review', 'Shipped'],
  items: [
    { title: 'Receipts as PDF', number: 31, status: 'Backlog', labels: ['receipts'] },
    { title: WORK_ITEMS.invoices.title, number: 12, status: 'Building' },
    { title: 'Old prices in the footer', number: 24, state: 'CLOSED', status: 'Building' },
    { title: 'Round the totals once', number: 40, pull: true, status: 'In review' },
    { title: 'Ask for the new logo' },
    { title: 'Shelf labels', number: 7, repo: 'example/warehouse', status: 'Building' },
  ],
};
const PLATFORM: StubProject = {
  owner: 'example',
  number: 7,
  title: 'Platform',
  statuses: ['Ideas', 'Now'],
  items: [{ title: 'Receipts as PDF', number: 31, status: 'Now' }],
};

const RECEIPTS = 'github.com/example/shop#31';
const INVOICES = 'github.com/example/shop#12';
const CLOSED = 'github.com/example/shop#24';
const PULL = 'github.com/example/shop#40';
const COMMAND = 'gh auth refresh -s read:project';

const board = (page: Page) => page.locator('[data-ticket-view]');
const need = (page: Page) => page.locator('[data-ticket-need]');
const column = (page: Page, id: string) => page.locator(`[data-column="${id}"]`);
const ticket = (page: Page, ref: string) => page.locator(`[data-ticket="${ref}"]`);

async function shop(page: Page): Promise<string> {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const found = projects.find((p) => p.name === 'shop');
  if (!found) throw new Error('no project shop');
  return found.id;
}

/** The board, read until it shows what the fake GitHub says now: what was asked a moment ago is not asked again. */
async function boardWith(page: Page, shown: Locator): Promise<string> {
  const id = await shop(page);
  await page.goto(`/p/${id}/tickets`);
  await expect(page.getByRole('heading', { name: 'Tickets', level: 1 })).toBeVisible();
  await expect(async () => {
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(shown).toBeVisible({ timeout: 1000 });
  }).toPass();
  return id;
}

/** How far the page reaches past the window's width, its scrolling region on a phone included. */
const sideways = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      document.documentElement.scrollWidth - window.innerWidth,
      ...Array.from(
        document.querySelectorAll('[data-page-scroll]'),
        (el) => el.scrollWidth - el.clientWidth,
      ),
    ),
  );

test('a login that may not read Projects: one line with the command, and the issues as before', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await setGitHubProjects({ right: false });
  const id = await boardWith(page, need(page));
  await expect(need(page)).toHaveText(
    `The GitHub login cannot read Projects yet. For their columns here, run ${COMMAND} in a terminal, then Refresh. Or set GitHub Project to “Issues only” in Ticket sources.`,
  );
  // It is no failure: the columns are worked out, and nothing says that the reading failed.
  await expect(page.getByText('Columns worked out from sessions and pull requests')).toBeVisible();
  await expect(ticket(page, RECEIPTS)).toBeVisible();
  await expect(page.getByText(/^The last reading failed/)).toHaveCount(0);
  await need(page).getByRole('button', { name: 'Copy the command' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(COMMAND);

  // Issues only: nothing is missing any more, and the line goes.
  await need(page).getByRole('link', { name: 'Ticket sources' }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}#ticket-sources$`));
  await chooseProject(page, 'Issues only');
  await page.goto(`/p/${id}/tickets`);
  await expect(ticket(page, RECEIPTS)).toBeVisible();
  await expect(page.getByText('Columns worked out from sessions and pull requests')).toBeVisible();
  await expect(need(page)).toHaveCount(0);
  await page.goto(`/p/${id}#ticket-sources`);
  await chooseProject(page, 'Automatic');
});

/** Chosen in Ticket sources' GitHub Project, and saved. */
async function chooseProject(page: Page, name: string, address?: string): Promise<void> {
  const section = page.getByRole('region', { name: 'Ticket sources' });
  await section.getByRole('combobox', { name: 'GitHub Project' }).click();
  await page.getByRole('option', { name, exact: true }).click();
  if (address) {
    // Nothing is given yet: that is no choice, and must not be saved as Automatic.
    const field = section.getByLabel('Address of the GitHub Project');
    await expect(field).toBeFocused();
    await expect(section.getByRole('button', { name: 'Save' })).toBeDisabled();
    await field.fill(address);
  }
  const kept = page.waitForResponse((r) => r.request().method() === 'PUT');
  await section.getByRole('button', { name: 'Save' }).click();
  expect((await kept).ok()).toBe(true);
  await expect(section.getByRole('button', { name: 'Save' })).toBeDisabled();
}

test('the one GitHub Project linked gives the columns, in its own order', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setGitHubProjects({ open: 3, linked: [DELIVERY] });
  await boardWith(page, column(page, 'own:Backlog'));
  await expect(board(page)).toHaveAttribute('data-ticket-view', 'columns');
  expect(
    await board(page)
      .locator('[data-column], [data-rail]')
      .evaluateAll((all) =>
        all.map((el) => el.getAttribute('data-column') ?? el.getAttribute('data-rail')),
      ),
  ).toEqual(['own:', 'own:Backlog', 'own:Building', 'own:In review', 'own:Shipped']);

  // Which Project, and what is not here of it and of the repository.
  await expect(page.getByText('Columns worked out from sessions and pull requests')).toHaveCount(0);
  const link = page.getByRole('link', { name: /^Delivery \(opens GitHub in a new tab\)$/ });
  await expect(link).toHaveAttribute('href', 'https://github.com/orgs/example/projects/4');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(page.getByText('1 item of another repository is not shown')).toBeVisible();
  await expect(page.getByText('1 open issue is not in the Project')).toBeVisible();
  await expect(page.getByText('Shelf labels')).toHaveCount(0);

  // Its Status, whatever the sessions say; what does not fit is a mark.
  const building = column(page, 'own:Building');
  await expect(building.locator(`[data-ticket="${INVOICES}"]`)).toContainText(
    SESSIONS.invoices.name,
  );
  await expect(building.locator(`[data-ticket="${CLOSED}"]`)).toContainText(
    'Closed, status not done',
  );
  await expect(column(page, 'own:In review').locator(`[data-ticket="${PULL}"]`)).toContainText(
    'Pull request',
  );

  // A draft has no Status here, no number, and nothing starts from it: it opens the Project.
  const none = column(page, 'own:');
  await expect(none.getByRole('heading')).toHaveText(/^No status\s*1$/);
  const draft = none.locator('[data-ticket]');
  await expect(draft).toContainText('Ask for the new logo');
  await expect(draft).toContainText('Not an issue yet');
  await expect(draft.locator('[data-row-focus]')).toHaveAttribute(
    'href',
    'https://github.com/orgs/example/projects/4',
  );
  await draft.hover();
  await expect(draft.getByRole('button', { name: /^Start/ })).toHaveCount(0);
  await draft.getByRole('button', { name: /Ask for the new logo/ }).click();
  await expect(page.getByRole('menuitem')).toHaveText([/^Open in GitHub/]);
  await page.keyboard.press('Escape');
  // Nor by its key.
  await draft.locator('[data-row-focus]').focus();
  await page.keyboard.press('s');
  await expect(page.getByRole('dialog', { name: 'New session' })).toHaveCount(0);
});

test('several are linked: one is chosen in Ticket sources, or given by its address', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setGitHubProjects({ open: 2, linked: [DELIVERY, PLATFORM] });
  const id = await boardWith(page, need(page));
  await expect(need(page)).toHaveText(
    '2 GitHub Projects are linked to the repository. To see the columns of one, set it as GitHub Project in Ticket sources.',
  );
  await need(page).getByRole('link', { name: 'Ticket sources' }).click();
  await chooseProject(page, 'Platform (example/7)');
  await page.goto(`/p/${id}/tickets`);
  await expect(column(page, 'own:Now').locator(`[data-ticket="${RECEIPTS}"]`)).toBeVisible();
  await expect(need(page)).toHaveCount(0);

  // By its address, which the server takes apart; what is no address is refused with what one is.
  await page.goto(`/p/${id}#ticket-sources`);
  const section = page.getByRole('region', { name: 'Ticket sources' });
  const which = section.getByRole('combobox', { name: 'GitHub Project' });
  await expect(which).toHaveText('Platform (example/7)');
  await chooseProject(
    page,
    'Another, by its address',
    'https://github.com/orgs/example/projects/4/views/2',
  );
  await expect(which).toHaveText('Delivery (example/4)');
  await page.goto(`/p/${id}/tickets`);
  await expect(column(page, 'own:Building').locator(`[data-ticket="${INVOICES}"]`)).toBeVisible();

  await page.goto(`/p/${id}#ticket-sources`);
  await chooseProject(page, 'Automatic (none of 2)');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('nothing scrolls sideways: the line with the command, the Project, its choice', async ({
    page,
  }) => {
    await setGitHubProjects({ right: false });
    const id = await boardWith(page, need(page));
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await page.goto(`/p/${id}#ticket-sources`);
    const which = page.getByRole('combobox', { name: 'GitHub Project' });
    await which.scrollIntoViewIfNeeded();
    await which.tap();
    await page.getByRole('option', { name: 'Another, by its address' }).tap();
    await expect(page.getByLabel('Address of the GitHub Project')).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    await setGitHubProjects({
      open: 3,
      linked: [{ ...DELIVERY, title: 'Delivery of the shop and everything that belongs to it' }],
    });
    await boardWith(page, page.getByRole('heading', { name: /^Building/ }));
    await expect(board(page)).toHaveAttribute('data-ticket-view', 'list');
    await expect(ticket(page, CLOSED)).toContainText('Closed, status not done');
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});
