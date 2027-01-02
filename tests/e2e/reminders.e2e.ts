// Reminders and events (docs/scheduling.md, "Reminders and events") against the e2e server, whose
// scheduler ticks every 500 ms and whose clock moves by what the spec writes to `clock-skew`
// (VITRINE_TEST_CLOCK), so a reminder comes due without waiting.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  ProjectsResponse,
  RemindersResponse,
} from '../../src/shared/types.ts';
import { resetState } from './reset.ts';
import { openLine } from './todo-frame.ts';

test.beforeAll(resetState);

// What a test made on the server goes here and not in its `finally`: once the time limit is up, a
// request there fails at once, and its error stands in the report in place of the step that hung.
const cleanUp: (() => Promise<unknown>)[] = [];
test.afterEach(async () => {
  for (const undo of cleanUp.splice(0)) await undo();
});

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

const HOUR = 3_600_000;
const mac = process.platform === 'darwin';

async function folders(page: Page) {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  return { shop, skew: join(dirname(dirname(shop)), 'clock-skew') };
}

const agenda = async (page: Page) =>
  ((await (await page.request.get('/api/reminders')).json()) as RemindersResponse).items;

test('one that comes due after To do was read and before the page listens shows', async ({
  page,
}) => {
  const { skew } = await folders(page);
  writeFileSync(skew, '0');
  const made = await page.request.post('/api/reminders', {
    data: { kind: 'reminder', title: 'Call the bank', at: Date.now() + 2 * HOUR },
  });
  expect(made.status()).toBe(200);
  const id = ((await made.json()) as { reminder: { reminderId: string } }).reminder.reminderId;
  cleanUp.push(() => page.request.post(`/api/reminders/${id}/done`));
  try {
    // The page's stream of changes opens once the reminder came due, as on a slow machine.
    let open = () => {};
    const dueNow = new Promise<void>((resolve) => {
      open = resolve;
    });
    await page.route('**/api/events', async (route) => {
      await dueNow;
      await route.continue();
    });
    const read = page.waitForResponse('**/api/todo*');
    await page.goto('/todo');
    await read;
    writeFileSync(skew, String(2 * HOUR + 60_000));
    await expect
      .poll(async () => (await agenda(page)).find((i) => i.reminderId === id)?.state)
      .toBe('due');
    open();
    await expect(
      page.getByRole('region', { name: 'Reminders' }).locator(`[data-reminder="${id}"]`),
    ).toBeVisible();
  } finally {
    writeFileSync(skew, '0');
  }
});

test('quick entry by keys, the agenda, due in To do, Snooze then Done, an event in the Inbox, Remind me on a session, at 390 px', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { shop, skew } = await folders(page);
  writeFileSync(skew, '0');
  try {
    // Quick entry by keys: the palette's Remind me…, one line, Enter.
    await page.goto('/todo');
    await expect(page.getByRole('heading', { name: 'To do', level: 1 })).toBeVisible();
    await page.keyboard.press(mac ? 'Meta+k' : 'Control+k');
    const palette = page.getByRole('dialog');
    await expect(palette.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('Remind me');
    await expect(palette.getByRole('option', { name: 'Remind me…' }).first()).toBeVisible();
    await page.keyboard.press('Enter');
    const dialog = page.locator('[data-remind-dialog]');
    await expect(dialog.getByLabel('What and when')).toBeFocused();
    await page.keyboard.type('in 2h Check the deploy');
    await expect(dialog.locator('[data-remind-understood]')).toContainText('Check the deploy');
    // It goes with the page's own zone, which a repeat then follows.
    const sent = page.waitForRequest(
      (r) => r.method() === 'POST' && r.url().endsWith('/api/reminders'),
    );
    await page.keyboard.press('Enter');
    const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect((await sent).postDataJSON()).toMatchObject({ tz: zone });
    await expect(dialog).toHaveCount(0);
    const [made] = await agenda(page);
    expect(made).toMatchObject({ title: 'Check the deploy', state: 'upcoming' });

    // It shows on the agenda.
    await page.goto('/agenda');
    const row = page.locator(`[data-reminder="${made?.reminderId}"]`);
    await expect(row).toContainText('Check the deploy');

    // The clock moves past its time: it is in To do.
    writeFileSync(skew, String(2 * HOUR + 60_000));
    await page.goto('/todo');
    const due = page
      .getByRole('region', { name: 'Reminders' })
      .locator(`[data-reminder="${made?.reminderId}"]`);
    await expect(due).toBeVisible({ timeout: 15_000 });

    // Snooze 10 minutes: it leaves To do; the clock moves on: it is back; Done.
    await (await openLine(page, due)).getByRole('button', { name: 'Snooze' }).click();
    // The line is out of reach while the menu closes, so it says nothing yet: the clock moves once
    // the server has snoozed it.
    const snoozed = page.waitForResponse(
      (r) => r.request().method() !== 'GET' && r.url().includes('/api/reminders/'),
    );
    await page.getByRole('menuitem', { name: '10 minutes' }).click();
    expect((await snoozed).ok()).toBe(true);
    await expect(due).toHaveCount(0);
    writeFileSync(skew, String(2 * HOUR + 12 * 60_000));
    await expect(due).toBeVisible({ timeout: 15_000 });
    await (await openLine(page, due)).getByRole('button', { name: 'Done' }).click();
    await expect(due).toHaveCount(0);

    // An event raises an Inbox notification at its start.
    const ev = await page.request.post('/api/reminders', {
      data: { kind: 'event', title: 'Release window', at: Date.now() + 3 * HOUR },
    });
    expect(ev.status()).toBe(200);
    writeFileSync(skew, String(3 * HOUR + 60_000));
    await page.goto('/inbox');
    await expect(
      page.locator('li[data-notification]').filter({ hasText: 'Release window starts now' }),
    ).toBeVisible({ timeout: 15_000 });

    // Remind me from a session's row menu links that session.
    const token = (
      (await (await page.request.get('/api/hosted-sessions/token')).json()) as { token: string }
    ).token;
    const started = await page.request.post('/api/hosted-sessions', {
      headers: { 'X-Vitrine-Token': token },
      data: { cwd: shop, title: 'Fix the cart', cols: 100, rows: 30 },
    });
    expect(started.status()).toBe(201);
    const session = ((await started.json()) as HostedSessionResponse).session;
    // It goes at the end: later specs count the sessions they start.
    cleanUp.push(() =>
      page.request.delete(`/api/hosted-sessions/${session.id}`, {
        headers: { 'X-Vitrine-Token': token },
      }),
    );
    await page.goto('/sessions');
    // Its row in the list: the home pane beside it names another session, "Fix the cart total…",
    // and may be drawn before the list is.
    const inList = page
      .getByRole('navigation', { name: 'Sessions running in Vitrine' })
      .locator(`[data-session-link][href$="/${session.id}"]`);
    await inList.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Remind me…' }).click();
    await expect(dialog).toContainText('Linked to session Fix the cart');
    await page.keyboard.type('in 5h Answer the review');
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    const linked = (await agenda(page)).find((i) => i.title === 'Answer the review');
    expect(linked?.links.hostedId).toBe(session.id);

    // At 390 px the agenda fits: no sideways scroll, its rows' buttons reachable.
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/agenda');
    await expect(page.getByText('Answer the review')).toBeVisible();
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(390);
    const coming = page.locator(`[data-reminder="${linked?.reminderId}"]`);
    await expect(coming.getByRole('button', { name: 'Snooze' })).toBeVisible();
    // Done weighs on a row only once it is due; before that it is in the row's menu with the rest.
    await expect(coming.getByRole('button', { name: 'Done' })).toHaveCount(0);
    await coming.getByRole('button', { name: /: more$/ }).click();
    for (const name of [/^Done/, /^Open/, /^Edit/, /^Cancel the reminder/]) {
      await expect(page.getByRole('menuitem', { name })).toBeVisible();
    }
  } finally {
    writeFileSync(skew, '0');
  }
  expect(problems).toEqual([]);
});
