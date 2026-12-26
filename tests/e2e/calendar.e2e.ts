// The Calendar (docs/scheduling.md, "The calendar") against the e2e server: a reminder, an event
// with a span and a session's wake-up in the agenda, month, week and day; Today, previous and next;
// a click on an empty slot makes an entry at its time; the layers' toggles, remembered; the date
// picker by mouse and by keys; the arrow keys and Enter; a phone's width.
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  RemindersResponse,
  RoutineCalendarItem,
  RoutinesResponse,
  WakeUpView,
} from '../../src/shared/types.ts';
import { ROUTINES_SEED } from './fixture';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

const two = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const dayAt = (base: Date, days: number, h = 0, m = 0) =>
  new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, h, m);

const reminders = async (page: Page) =>
  ((await (await page.request.get('/api/reminders')).json()) as RemindersResponse).items;

test('the four views, Today and the period, a new entry from a slot, layers, the date picker, keys, 390 px', async ({
  page,
}) => {
  // Seven steps across four views and a phone's width.
  test.setTimeout(180_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const now = new Date();
  const tomorrow = dayAt(now, 1);
  const key = keyOf(tomorrow);

  // A reminder at 10:00 and an event from 14:00 to 16:00 tomorrow.
  for (const body of [
    { kind: 'reminder', title: 'Review the release notes', at: dayAt(now, 1, 10).getTime() },
    {
      kind: 'event',
      title: 'Release window',
      at: dayAt(now, 1, 14).getTime(),
      end: dayAt(now, 1, 16).getTime(),
    },
  ]) {
    expect((await page.request.post('/api/reminders', { data: body })).ok()).toBe(true);
  }
  const made = await reminders(page);
  const note = made.find((i) => i.title === 'Review the release notes');
  const event = made.find((i) => i.title === 'Release window');
  if (!note || !event) throw new Error('the seeded entries are missing');

  // A hosted session whose list entry carries a pending wake-up tomorrow at 11:00.
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const started = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Deploy watch', cols: 100, rows: 30 },
  });
  expect(started.status()).toBe(201);
  const session = ((await started.json()) as HostedSessionResponse).session;
  const wake: WakeUpView = {
    id: 'w-0e2e0001',
    at: dayAt(now, 1, 11).getTime(),
    note: 'Check the deploy',
    as: 'same',
    by: 'session',
    state: 'active',
    why: null,
    chain: 1,
    setAt: Date.now(),
    setBy: 'session',
    sleeps: false,
  };
  await page.route(/\/api\/hosted-sessions(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await wholeAnswer(route);
    const body = (await res.json()) as HostedSessionsResponse;
    for (const s of body.sessions) if (s.id === session.id) s.wakeUps = [wake];
    await route.fulfill({ response: res, json: body });
  });

  // The seeded routines' runs stay off the Calendar until the layers step, which shows one run
  // tomorrow at 20:00 of the seeded Daily review.
  const listed = (await (
    await page.request.get('/api/routines', { headers })
  ).json()) as RoutinesResponse;
  const review = listed.routines.find((r) => r.name === ROUTINES_SEED.review.name);
  if (!review) throw new Error('the seeded routine is missing');
  const run: RoutineCalendarItem = {
    id: 'run-0e2e0001',
    routineId: review.id,
    name: review.name,
    action: 'start',
    start: dayAt(now, 1, 20).getTime(),
    end: dayAt(now, 1, 20, 40).getTime(),
    outcome: 'failed',
    projected: false,
    hostedId: null,
    sessionId: null,
  };
  let routineRuns: RoutineCalendarItem[] = [];
  await page.route(/\/api\/routines\/calendar\?/, (route) =>
    route.fulfill({ json: { items: routineRuns } }),
  );

  const entry = (id: string) => page.locator(`[data-calendar-entry="${id}"]`);
  const dialog = page.locator('[data-remind-dialog]');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });

    // The agenda: /agenda opens the Calendar's agenda view.
    await page.goto('/agenda');
    await expect(page).toHaveURL(/\/calendar\?view=agenda/);
    await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
    await expect(page.locator(`[data-reminder="${note.reminderId}"]`)).toBeVisible();
    await expect(page.locator(`[data-reminder="${event.reminderId}"]`)).toBeVisible();

    // The month by its key: the three entries as lines on tomorrow.
    await page.goto(`/calendar?view=agenda&date=${key}`);
    await expect(page.locator(`[data-reminder="${note.reminderId}"]`)).toBeVisible();
    await page.keyboard.press('m');
    await expect(page.locator('[data-calendar-month]')).toBeVisible();
    // In dark a muted fill on a card is not the card's own colour, so a day of another month shows.
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    const greys = await page.locator('[data-calendar-month]').evaluate((card) => {
      const of = (name: string) => getComputedStyle(card).getPropertyValue(name).trim();
      return { muted: of('--muted'), card: of('--card') };
    });
    expect(greys.muted).not.toBe(greys.card);
    await page.emulateMedia({ colorScheme: null });
    const day = page.locator(`[data-calendar-month] [data-day="${key}"]`);
    await expect(day.locator(`[data-calendar-entry="${note.id}"]`)).toBeVisible();
    await expect(day.locator(`[data-calendar-entry="${event.id}"]`)).toBeVisible();
    await expect(day.locator(`[data-calendar-entry="${wake.id}"]`)).toContainText('Deploy watch');

    // The week: blocks placed by length; the event's two hours are taller than a moment.
    await page.keyboard.press('w');
    await expect(page.locator('[data-calendar-grid="week"]')).toBeVisible();
    for (const id of [note.id, event.id, wake.id]) await expect(entry(id)).toBeVisible();
    const tall = (await entry(event.id).boundingBox())?.height ?? 0;
    const short = (await entry(note.id).boundingBox())?.height ?? 0;
    expect(tall).toBeGreaterThan(short * 3);

    // Next, previous and Today move the period.
    const title = page.locator('[data-calendar-title]');
    const weekTitle = await title.textContent();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(title).not.toHaveText(weekTitle ?? '');
    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await expect(title).toHaveText(weekTitle ?? '');
    await page.keyboard.press('t');
    await expect(page).toHaveURL(new RegExp(`date=${keyOf(now)}`));

    // The day: a click on an empty slot opens the form at its time and makes an entry there.
    await page.goto(`/calendar?view=day&date=${key}`);
    await expect(page.locator('[data-calendar-grid="day"]')).toBeVisible();
    for (const id of [note.id, event.id, wake.id]) await expect(entry(id)).toBeVisible();
    await page.locator('[data-calendar-grid="day"] [data-slot="32"]').click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#remind-time')).toHaveValue('16:00');
    await expect(dialog.locator('#remind-date')).toHaveAttribute('data-date-picker', key);
    await page.keyboard.type('Standup notes');
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    const standup = (await reminders(page)).find((i) => i.title === 'Standup notes');
    expect(standup?.at).toBe(dayAt(now, 1, 16).getTime());
    await expect(entry(standup?.id ?? '')).toBeVisible();

    // The layers: Wake-ups off hides its entry, and stays off after a reload.
    await page.getByRole('button', { name: 'Layers' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Wake-ups' }).click();
    await page.keyboard.press('Escape');
    await expect(entry(wake.id)).toHaveCount(0);
    await page.reload();
    await expect(entry(note.id)).toBeVisible();
    await expect(entry(wake.id)).toHaveCount(0);
    await page.getByRole('button', { name: 'Layers' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Wake-ups' }).click();
    await page.keyboard.press('Escape');
    await expect(entry(wake.id)).toBeVisible();

    // Routine runs: a run on its day, hidden by its own switch, opening its routine's runs.
    routineRuns = [run];
    await page.reload();
    const ran = entry(`routine:${run.id}`);
    await expect(ran).toHaveAttribute('data-layer', 'routineRuns');
    await expect(ran).toContainText(review.name);
    await expect(ran).toHaveAttribute('aria-label', /^Routine Daily review, .*Failed$/);
    await page.getByRole('button', { name: 'Layers' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Routine runs' }).click();
    await page.keyboard.press('Escape');
    await expect(ran).toHaveCount(0);
    await page.getByRole('button', { name: 'Layers' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Routine runs' }).click();
    await page.keyboard.press('Escape');
    await ran.click();
    await expect(page).toHaveURL(new RegExp(`/routines\\?runs=${review.id}`));
    await expect(
      page.locator('[data-routine-runs]').getByRole('heading', { name: `${review.name}: runs` }),
    ).toBeVisible();
    routineRuns = [];
    await page.goBack();
    await expect(page.locator('[data-calendar-grid="day"]')).toBeVisible();

    // The date picker: a day by the mouse, then the next one by the keys.
    await page.keyboard.press('c');
    await expect(dialog).toBeVisible();
    const picker = dialog.locator('#remind-date');
    await picker.click();
    const month = tomorrow.toLocaleString('en-US', { month: 'long' });
    await page
      .getByRole('button', { name: new RegExp(`${month} 10th, ${tomorrow.getFullYear()}`) })
      .click();
    const tenth = `${keyOf(tomorrow).slice(0, 8)}10`;
    await expect(picker).toHaveAttribute('data-date-picker', tenth);
    await picker.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('button', { name: new RegExp(`${month} 10th, ${tomorrow.getFullYear()}`) }),
    ).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(picker).toHaveAttribute('data-date-picker', `${keyOf(tomorrow).slice(0, 8)}11`);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // The arrow keys move the month's day in focus; Enter makes a new entry on it.
    await page.goto(`/calendar?view=month&date=${key}`);
    const focused = page.locator('[data-calendar-month] [data-focus="true"]');
    await focused.focus();
    await page.keyboard.press('ArrowRight');
    const after = keyOf(dayAt(now, 2));
    await expect(page).toHaveURL(new RegExp(`date=${after}`));
    await expect(page.locator(`[data-day="${after}"] [data-focus="true"]`)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog.locator('#remind-date')).toHaveAttribute('data-date-picker', after);
    await expect(dialog.locator('#remind-time')).toHaveValue('09:00');
    await page.keyboard.press('Escape');

    // At 390 px: the month shows dots, the week three days, nothing scrolls sideways.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/calendar?view=month&date=${key}`);
    await expect(page.locator('[data-calendar-month]')).toBeVisible();
    await expect(page.locator('[data-calendar-month] [data-calendar-entry]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.goto(`/calendar?view=week&date=${key}`);
    await expect(page.getByRole('radio', { name: '3 days' })).toBeVisible();
    await expect(page.locator('[data-calendar-grid="week"] section')).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.goto(`/calendar?view=day&date=${key}`);
    await expect(entry(event.id)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    for (const i of await reminders(page)) {
      if (['Review the release notes', 'Release window', 'Standup notes'].includes(i.title)) {
        await page.request.post(`/api/reminders/${encodeURIComponent(i.reminderId)}/cancel`);
      }
    }
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
  expect(problems).toEqual([]);
});

test('on a phone an agenda row gives its text the width, its actions under it', async ({
  page,
}) => {
  const title = 'Ask the print shop for a second proof of the autumn catalogue cover';
  const made = await page.request.post('/api/reminders', {
    data: { kind: 'reminder', title, at: dayAt(new Date(), 1, 10).getTime() },
  });
  expect(made.ok()).toBe(true);
  const id = (await reminders(page)).find((i) => i.title === title)?.reminderId ?? '';
  try {
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('/calendar?view=agenda');
    const row = page.locator(`[data-reminder="${id}"]`);
    await expect(row).toBeVisible();
    const text = await row.locator('[data-reminder-text]').boundingBox();
    const button = await row.getByRole('button', { name: 'Snooze' }).boundingBox();
    // The page's own actions are quiet: the one filled button in view is New session's.
    await expect(page.locator('[data-app-header] [data-variant="default"]')).toHaveCount(0);
    expect(text?.width ?? 0).toBeGreaterThanOrEqual(200);
    expect(button?.y ?? 0).toBeGreaterThanOrEqual((text?.y ?? 0) + (text?.height ?? 0));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      393,
    );
  } finally {
    await page.request.post(`/api/reminders/${encodeURIComponent(id)}/cancel`);
  }
});
