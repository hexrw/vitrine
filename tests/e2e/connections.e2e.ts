// Settings' Connections and a project's Ticket sources, against the e2e server's fake Jira and
// GitHub stub: a login from secrets.env listed with where it comes from; removing the Jira site
// names the project that used it; a failing test keeps nothing and says why; on the project's
// page Connect a Jira site opens the form in a dialog, typed by keys, and saving comes back with
// the site and the suggested key set, ready to Save; the line under Jira then says what it
// searches and as whom; New session's Ticket field finds a Jira ticket; the same at 390 px.
// The spec ends with the fake Jira connected again, as the store starts.
import { expect, type Page, test } from '@playwright/test';
import type { ProjectsResponse } from '../../src/shared/types.ts';
import { TICKET_SEARCH } from './fixture.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const { email, token, account } = TICKET_SEARCH.jira;

const noSideways = async (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);

test('connections: where each login comes from; a Jira site connected from a project page, searched and removed', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop');
  if (!shop) throw new Error('no project shop');

  // The palette's Add a connection: Settings searched to Connections, the focus on its first Add.
  await page.goto('/todo');
  await expect(page.getByRole('heading', { name: 'To do', level: 1 })).toBeVisible();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  const palette = page.getByRole('dialog');
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.type('Add a connection');
  await expect(palette.getByRole('option', { name: 'Add a connection' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(
    page.locator('#connections').getByRole('button', { name: 'Add GitHub' }),
  ).toBeFocused();
  await expect(page).toHaveURL(/\/settings\?q=Connections$/);

  // Settings lists the GitLab login of secrets.env by its lines, and the Jira site added here.
  await page.goto('/settings#settings-providers');
  const connections = page.locator('#connections');
  const gitlab = connections.getByRole('listitem', { name: 'GitLab gitlab.example.com' });
  await expect(gitlab).toContainText('secrets.env: VITRINE_GITLAB_URL and VITRINE_GITLAB_TOKEN');
  await expect(gitlab).toContainText('Not tested yet');
  await expect(gitlab.getByRole('button', { name: 'Move into Vitrine' })).toBeVisible();
  const jira = connections.getByRole('listitem', { name: /^Jira 127\.0\.0\.1:\d+$/ });
  await expect(jira).toContainText('Added here');
  await expect(jira).toContainText(/Used by .*shop/);
  const host = ((await jira.getAttribute('aria-label')) ?? '').replace(/^Jira /, '');

  // Remove says which projects stop searching it.
  await jira.getByRole('button', { name: 'Remove' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Remove' });
  await expect(ask).toContainText(
    new RegExp(`Remove ${host.replace(/\./g, '\\.')}\\? .*\\bshop\\b.* will stop searching it\\.`),
  );
  await ask.getByRole('button', { name: 'Remove' }).click();
  await expect(jira).toHaveCount(0);

  // A token the site refuses: said in Jira's words, and nothing is kept.
  await connections.getByRole('button', { name: 'Add a Jira site' }).click();
  const form = connections.getByRole('form', { name: 'Add a Jira site' });
  await form.getByLabel('Site address').focus();
  await page.keyboard.type(`http://${host}`);
  await page.keyboard.press('Tab');
  await page.keyboard.type(email);
  await page.keyboard.press('Tab');
  await page.keyboard.type('ATATT3xWrongToken0123456789');
  await page.keyboard.press('Enter');
  await expect(form.getByRole('alert')).toContainText(
    'Jira did not accept this API token for this email.',
  );
  await expect(jira).toHaveCount(0);
  await form.getByRole('button', { name: 'Cancel' }).click();

  // The project's page: Jira cannot search, and says why; Connect a Jira site finishes it there.
  await page.goto(`/p/${shop.id}#ticket-sources`);
  const section = page.getByRole('region', { name: 'Ticket sources' });
  const jiraLine = section.getByTestId('ticket-source-line-jira');
  await expect(jiraLine).toHaveText(
    'Automatic: not searching Jira, because no Jira site is connected',
  );
  await expect(section.getByTestId('ticket-source-line-github')).toHaveText(
    /^Automatic: searching example\/shop on GitHub/,
  );
  await section.getByRole('button', { name: 'How this works' }).click();
  await expect(section).toContainText('A Jira site is connected once');
  await section.getByRole('button', { name: 'Connect a Jira site' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect a Jira site' });
  const site = dialog.getByLabel('Site address');
  await site.fill('');
  await site.focus();
  await page.keyboard.type(`http://${host}`);
  await page.keyboard.press('Tab');
  await page.keyboard.type(email);
  await page.keyboard.press('Tab');
  await page.keyboard.type(token);
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  // Back on the project: the site chosen, with its account, and the suggested key filled in.
  await expect(section.getByRole('combobox', { name: 'Site' })).toHaveText(`${host} (${account})`);
  await expect(section.getByLabel('Project key')).toHaveValue('SHOP');
  // The line says so before it is saved; leaving before the server answered would take it back.
  const kept = page.waitForResponse((r) => r.request().method() === 'PUT');
  await section.getByRole('button', { name: 'Save' }).click();
  expect((await kept).ok()).toBe(true);
  await expect(jiraLine).toHaveText(`Automatic: searching SHOP on ${host} as ${account}`);

  // New session's Ticket field finds the Jira ticket.
  await page.goto(`/sessions?new&project=${shop.id}`);
  const newSession = page.getByRole('dialog', { name: 'New session' });
  await newSession.getByTestId('start-options').click();
  await newSession.getByRole('combobox', { name: 'Ticket' }).click();
  await page.getByPlaceholder('Search GitHub and Jira, or type a key').fill('gift cards');
  await expect(page.getByRole('option', { name: /SHOP-77.*Gift cards at checkout/ })).toBeVisible();
  await page.keyboard.press('Escape');

  // 390 px: the project's Ticket sources and Settings' Connections fit, nothing sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/p/${shop.id}#ticket-sources`);
  await expect(jiraLine).toBeVisible();
  await noSideways(page);
  await page.goto('/settings#settings-providers');
  await expect(connections.getByRole('listitem', { name: `Jira ${host}` })).toContainText(
    `As ${account}`,
  );
  await noSideways(page);

  expect(await page.content()).not.toContain(token);
  expect(problems).toEqual([]);
});
