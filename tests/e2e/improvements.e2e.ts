// Improvements against the e2e server and the seed's suggestions (four new: two from the cart
// session, the checkout session's duplicate of its first and Vitrine's own; one withdrawn; and a
// reviewer's batch of three proposed changes): the column's entry opens the page, the tabs count
// them, a filter and the search narrow the list, a row's details open by keyboard, Withdraw moves
// it to the Withdrawn tab, and the cart session's page shows its Suggestions block with the
// states. Then the batch, from To do's entry: three cards, Approve by key, Edit and save, Reject
// with a quick choice, the entry gone, the approved text copied. It leaves the cart's skill
// suggestion withdrawn and the batch decided. Last, with improveApply on: Apply on the edited
// change, into the e2e server's own Claude Code folder, and Undo. Then the Rules view: the global
// file against its budget with the 90% warning, and Prune now refused while pruning is off. And
// the Reviewer view's prompt audit (faked, tests/e2e/audit-sdk.ts): Audit now from the palette, the
// status line with what it found and cost, and the finding among the new suggestions.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { ImproveBatchesResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { choosePage } from './column.ts';
import {
  AUDIT_FINDING,
  BATCH,
  BATCH_EDITED,
  BATCH_TODO,
  SESSIONS,
  SUGGESTIONS,
} from './fixture.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';
import { openLine } from './todo-frame.ts';

test.beforeAll(resetState);

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

const rows = (page: Page) => page.getByRole('main').locator('li[data-suggestion]');
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });
/** Chooses a value of one of the page's filters, then closes the menu. */
const filterBy = async (page: Page, group: string, value: string | RegExp) => {
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page
    .getByRole('group', { name: group, exact: true })
    .getByRole('menuitemradio', { name: value, exact: typeof value === 'string' })
    .click();
  await page.keyboard.press('Escape');
};
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

test('Improvements: the entry, the tabs’ counts, a filter and the search, details by keyboard, Withdraw, the session’s block', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/everything');
  await choosePage(page, 'Improvements');
  await expect(page).toHaveURL(/\/improvements$/);
  await expect(page.getByRole('heading', { name: 'Improvements', level: 1 })).toBeVisible();

  // One row of tabs: New (in view) and Proposed (the batch's) with their counts, then the views.
  await expect(tab(page, 'New 4')).toHaveAttribute('data-state', 'active');
  await expect(tab(page, 'Proposed 3')).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCount(1);
  await expect(page.getByRole('tab')).toHaveCount(5);
  await expect(rows(page)).toHaveCount(4);
  // The checkout session's repeat links to the first; Vitrine's own names no session.
  await expect(row(page, SESSIONS.checkout.name)).toContainText('Same as an earlier suggestion');
  await expect(row(page, SUGGESTIONS.vitrine.text)).toContainText('Vitrine, from a repeat');

  // A filter: Vitrine's own only, then every source again.
  await filterBy(page, 'Source', 'Vitrine');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText(SUGGESTIONS.vitrine.text);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(rows(page)).toHaveCount(4);

  // The search: every word must be found.
  const search = page.getByRole('searchbox', { name: 'Search suggestions' });
  await search.fill('rule goes');
  await expect(rows(page)).toHaveCount(1);
  const skill = row(page, SUGGESTIONS.skill.text);
  await expect(skill).toContainText('Skill: review');

  // The only line is the current one, and its detail stands beside the list without a press.
  const button = skill.locator('[data-suggestion-row]');
  await expect(button).toHaveAttribute('aria-current', 'true');
  const detail = page.locator('[data-suggestion-detail]');
  await expect(detail).toContainText(SUGGESTIONS.skill.what);
  await expect(detail).toContainText(SUGGESTIONS.skill.why);
  await expect(detail.locator('dl').getByRole('link', { name: SESSIONS.cart.name })).toBeVisible();
  // Two lines, 46 px. The keys j and k change the detail at once.
  expect(Math.round((await button.boundingBox())?.height ?? 0)).toBe(46);
  await search.fill('');
  await rows(page).first().locator('[data-suggestion-row]').focus();
  const at = await detail.getAttribute('data-suggestion-detail');
  await page.keyboard.press('j');
  await expect(detail).not.toHaveAttribute('data-suggestion-detail', at ?? '');
  await search.fill('rule goes');
  await expect(rows(page)).toHaveCount(1);

  // Withdraw, the details' button: it leaves New for Withdrawn.
  await detail.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(page.getByText('Withdrawn', { exact: true }).first()).toBeVisible();
  await expect(tab(page, 'New 3')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await search.fill('');
  // The other states are in the filters; the one chosen has a tab while it is in view.
  await filterBy(page, 'State', /^Withdrawn/);
  await expect(tab(page, 'Withdrawn 2')).toHaveAttribute('data-state', 'active');
  await expect(rows(page)).toHaveCount(2);
  await row(page, SUGGESTIONS.skill.text).locator('[data-suggestion-row]').click();
  await expect(detail).toContainText('Withdrawn by you');
  // A withdrawn one's menu offers Withdraw no more.
  await row(page, SUGGESTIONS.skill.text)
    .getByRole('button', { name: /: more$/ })
    .click();
  await expect(page.getByRole('menuitem', { name: /Copy the change/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Withdraw/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The cart session's page: its Suggestions block, its counts in its line and open to its two.
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await showEntry(page, 'Suggestions');
  const block = page.getByRole('region', { name: 'Suggestions', exact: true });
  await expect(block).toContainText('1 new, 1 withdrawn');
  await expect(block.locator('li[data-suggestion]')).toHaveCount(2);
  await expect(block.locator('li[data-suggestion]').first()).toContainText(SUGGESTIONS.skill.text);
  await expect(
    block.locator('li[data-suggestion]').filter({ hasText: SUGGESTIONS.tests.text }),
  ).toContainText('New');
  // A session with none has no block.
  await page.goto(`/s/${SESSIONS.search.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Suggestions', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Improvements: a reviewer’s batch from To do, Approve by key, Edit, Reject with a quick choice, Copy', async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });

  // To do: one entry for the batch, naming its count; it opens the batch.
  await page.goto('/todo');
  const entry = page.locator('[data-todo-improvements]');
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(BATCH_TODO);
  await (await openLine(page, entry)).getByRole('link', { name: 'Decide' }).click();
  await expect(page).toHaveURL(/\/improvements\?.*view=batches/);
  await expect(page.getByRole('tab', { name: 'Batches', exact: true })).toHaveAttribute(
    'data-state',
    'active',
  );

  // The batch: its count by target, then three lines, each by its heading; a press shows its change.
  const lines = page.getByRole('main').locator('li[data-change-line]');
  await expect(lines).toHaveCount(3);
  await expect(page.locator('[data-batch-head]').first()).toContainText(
    '3 changes to decide: 2 Global instructions, 1 Project instructions',
  );
  const line = (heading: string) => lines.filter({ hasText: `under “${heading}”` });
  const card = (heading: string) =>
    page.locator('article[data-change]').filter({ hasText: `under “${heading}”` });
  const show = (heading: string) => line(heading).locator('[data-change-focus]').click();
  const plain = card(BATCH.plain.heading);
  const weak = card(BATCH.weakens.heading);
  const vitrine = card(BATCH.vitrine.heading);
  await expect(page.locator('article[data-change]')).toHaveCount(1);
  await show(BATCH.weakens.heading);
  await expect(weak.locator('[data-line="removed"]')).toContainText(BATCH.weakens.replaces);
  await expect(weak.locator('[data-line="added"]')).toContainText(BATCH.weakens.draft);
  await expect(weak.locator('[data-flag="weakens"]')).toBeVisible();
  await expect(weak.locator('[data-flag="replaces"]')).toBeVisible();
  await show(BATCH.vitrine.heading);
  await expect(vitrine.locator('[data-flag="vitrine"]')).toBeVisible();
  await show(BATCH.plain.heading);
  await expect(plain).toContainText('Reviewer: Accepted.');
  await expect(plain.getByRole('link', { name: SESSIONS.checkout.name })).toBeVisible();

  // Approve by key: a on the line in focus. The next one that waits takes its place.
  await line(BATCH.vitrine.heading).locator('[data-change-focus]').focus();
  await page.keyboard.press('a');
  await expect(line(BATCH.vitrine.heading)).toHaveAttribute('data-change-state', 'approved');
  await expect(vitrine).toHaveCount(0);
  await show(BATCH.vitrine.heading);
  await expect(vitrine.locator('[data-approved-text]')).toContainText(BATCH.vitrine.draft);

  // Edit: the drafted text in a field; saving approves the owner's words.
  await show(BATCH.plain.heading);
  await plain.getByRole('button', { name: 'Edit', exact: true }).click();
  const field = plain.getByRole('textbox', { name: 'The text to approve' });
  await expect(field).toHaveValue(BATCH.plain.draft);
  await field.fill(BATCH_EDITED);
  await plain.getByRole('button', { name: 'Save and approve' }).click();
  await expect(line(BATCH.plain.heading)).toHaveAttribute('data-change-state', 'approved');
  await show(BATCH.plain.heading);
  await expect(plain.locator('[data-approved-text]')).toContainText(BATCH_EDITED);
  await expect(plain).toContainText('Applying comes later; copy the text to use it now.');

  // Reject with a quick choice.
  await show(BATCH.weakens.heading);
  await weak.getByRole('button', { name: 'Reject', exact: true }).click();
  await weak.locator('[data-quick="too-specific"]').click();
  await weak.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(weak).toHaveAttribute('data-change-state', 'rejected');
  await expect(weak.locator('[data-decision]')).toContainText('Rejected: Too specific');
  await expect(page.locator('[data-batch-head]').first()).toContainText('Every change decided');

  // The approved text, copied.
  await show(BATCH.plain.heading);
  await plain.getByRole('button', { name: 'Copy the text' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(BATCH_EDITED);

  // To do's entry is gone once every change is decided.
  await page.goto('/todo');
  await expect(page.getByRole('heading', { name: 'To do', level: 1 })).toBeVisible();
  await expect(page.locator('[data-todo-improvements]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Improvements: with improveApply on, Apply names the file and writes the approved text, Undo puts it back', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  // The global instructions: the e2e server's stand-in for Claude Code's folder (<root>/claude),
  // never a real home file. The change the test above approved and edited goes under "Checks"; when
  // this test runs from the seed (a retry, or alone) it is approved here.
  const headers = { ...(await hostedHeaders(page)), 'sec-fetch-site': 'same-origin' };
  const { batches } = (await (
    await page.request.get('/api/improve/batches', { headers })
  ).json()) as ImproveBatchesResponse;
  const change = batches
    .flatMap((b) => b.changes)
    .find((c) => c.suggestion.text === BATCH.plain.text)?.suggestion;
  if (change?.state === 'proposed') {
    const approved = await page.request.post(`/api/improve/changes/${change.id}`, {
      headers,
      data: { decision: 'approve', text: BATCH_EDITED },
    });
    expect(approved.status()).toBe(200);
  }
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const file = join(dirname(dirname(shop)), 'claude', 'CLAUDE.md');
  const before = `# Global\n\n## ${BATCH.plain.heading}\n\n- Check the page in a browser.\n\n## Subagents\n\n- Keep briefs short.\n`;
  writeFileSync(file, before);
  const on = await page.request.patch('/api/settings', { data: { improveApply: true } });
  expect(on.ok()).toBe(true);

  await page.goto('/improvements?view=batches');
  const under = { hasText: `under “${BATCH.plain.heading}”` };
  await page.locator('li[data-change-line]').filter(under).locator('[data-change-focus]').click();
  const plain = page.locator('article[data-change]').filter(under);
  await expect(plain).toHaveAttribute('data-change-state', 'approved');
  await expect(plain.locator('[data-apply-state="ready"]')).toContainText('claude/CLAUDE.md');

  // Apply: the confirmation names the file; the card says it was applied.
  await plain.getByRole('button', { name: 'Apply', exact: true }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('Write 1 approved change to your files?');
  await expect(confirm.locator('[data-apply-files]')).toContainText('claude/CLAUDE.md');
  await confirm.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(plain).toHaveAttribute('data-change-state', 'applied');
  await expect(plain.locator('[data-apply-result]')).toHaveText('Applied');
  await expect(plain.locator('[data-apply-state="applied"]')).toContainText('Written to');
  // The file holds the approved text, at the end of its section.
  const line = '- Check the page in a browser.\n';
  expect(readFileSync(file, 'utf8')).toBe(before.replace(line, `${line}${BATCH_EDITED}\n`));

  // Undo: the file as it was, the change approved again.
  await plain.getByRole('button', { name: 'Undo the apply' }).click();
  await expect(plain).toHaveAttribute('data-change-state', 'approved');
  await expect(plain.locator('[data-apply-state="undone"]')).toContainText('Undone');
  // The Apply's result is over once it is undone: the card says Undone, not Applied as well.
  await expect(plain.locator('[data-apply-result]')).toHaveCount(0);
  expect(readFileSync(file, 'utf8')).toBe(before);

  expect((await page.request.patch('/api/settings', { data: { improveApply: false } })).ok()).toBe(
    true,
  );
  expect(errors).toEqual([]);
});

test('Improvements: the Rules view shows each file against its budget, and Prune now refuses while pruning is off', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The e2e server's stand-in for Claude Code's folder, at 142 of its 150 lines' budget.
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  writeFileSync(
    join(dirname(dirname(shop)), 'claude', 'CLAUDE.md'),
    `# Global\n\n${'- A rule.\n'.repeat(140)}`,
  );

  await page.goto('/improvements?view=rules');
  const main = page.getByRole('main');
  const budget = main.locator('[data-budget="The global instructions"]');
  await expect(budget).toContainText('142 of 150 lines');
  await expect(budget).toHaveAttribute('data-warn', 'true');
  await expect(budget.getByRole('progressbar')).toBeVisible();
  await expect(budget.locator('[data-budget-warn]')).toBeVisible();
  await expect(main.locator('[data-prune-now]')).toBeDisabled();
  await expect(main.locator('[data-prune-blocked]')).toContainText('Pruning is off');
  await expect(main).toContainText('The loop has not added a rule yet.');
  expect(errors).toEqual([]);
});

test('Improvements: Audit now from the palette, the last audit’s line, and its finding as a new suggestion', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  writeFileSync(
    join(dirname(dirname(shop)), 'claude', 'CLAUDE.md'),
    '# Global\n\n- Indent with tabs.\n- Indent with spaces.\n',
  );

  await page.goto('/improvements?view=reviewer');
  const audit = page.locator('[data-prompt-audit]');
  await expect(audit).toContainText('No audit yet.');
  await expect(audit.getByRole('button', { name: 'Audit now' })).toBeEnabled();

  // The palette's entry opens the same confirm, which names the most it may spend.
  await page.goto('/everything');
  // The page listens for the key once it is drawn.
  await expect(page.getByRole('link', { name: 'Search everything', exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog');
  await palette.getByRole('combobox').fill('audit now');
  await palette.getByRole('option', { name: 'Audit now' }).click();
  await expect(page).toHaveURL(/\/improvements\?.*view=reviewer/);
  const ask = page.getByRole('alertdialog', { name: 'Start a prompt audit now?' });
  await expect(ask).toContainText('$5.00 at most');
  await ask.getByRole('button', { name: 'Audit now' }).click();
  await expect(ask).toBeHidden();
  await expect(audit.locator('[data-audit-last]')).toContainText('1 new finding, cost $');
  await expect(audit).toContainText('Your own instructions: 1 finding');

  // The finding is a new suggestion like any other, with where it is and what is wrong there.
  await page.getByRole('tab', { name: /^New \d+$/ }).click();
  const found = row(page, AUDIT_FINDING.change);
  await expect(found).toContainText('Prompt audit');
  await found.locator('[data-suggestion-row]').click();
  const detail = page.locator('[data-suggestion-detail]');
  await expect(detail).toContainText(AUDIT_FINDING.problem);
  await expect(detail).toContainText('claude/CLAUDE.md, lines 3-4');
  await page.goto('/inbox');
  await expect(page.getByRole('main')).toContainText('Prompt audit: 1 finding');
  expect(errors).toEqual([]);
});
