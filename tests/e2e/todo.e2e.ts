// The To do page against the seeded store (seed.ts, fixture.ts): action items from two
// sessions, a draft copied exactly as written, an item's history, marking one done (the
// sidebar's count and the session follow), and the closed view with an expired item. It runs
// after app.e2e.ts (files run in name order) because it changes what the board shows.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { HostedSessionResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { ACTIONS, OPEN_QUESTION, SESSIONS } from './fixture.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';
import { openLine, openTodo, todoDetail, todoLine } from './todo-frame.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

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

/** Undo by its key, which holds while a notice offers it: the line goes a moment before that. */
async function undoByKey(page: Page): Promise<void> {
  const offered = page.locator('[data-sonner-toast]').getByRole('button', { name: 'Undo' });
  await expect(offered.first()).toBeVisible();
  await page.keyboard.press('z');
}

test('the list starts in the first 80 px, a line is 56 px, the first one is current beside its detail', async ({
  page,
}) => {
  const first = page.getByRole('main').locator('[data-todo-line]').first();
  const current = page.getByRole('main').locator('[data-todo-open][aria-current="true"]');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/todo');
  await expect(first).toBeVisible();
  const heading = await page
    .getByRole('main')
    .locator('[data-todo-section] h2')
    .first()
    .boundingBox();
  // Under the bar (40 px) and the views (36), which show while something is closed.
  expect(heading?.y ?? 900).toBeLessThanOrEqual(82);
  expect((await first.boundingBox())?.height).toBe(56);
  // Whose it is leads the line, how it is stands at its right: as on a session's card.
  const [mark, words, facts] = await Promise.all(
    ['[data-session-icon]', '[data-line-words]', '[data-line-facts]'].map((part) =>
      first.locator(part).boundingBox(),
    ),
  );
  expect(Math.round(mark?.width ?? 0)).toBe(18);
  expect((mark?.x ?? 0) + (mark?.width ?? 0)).toBeLessThan(words?.x ?? 0);
  expect((words?.x ?? 0) + (words?.width ?? 0)).toBeLessThan((facts?.x ?? 0) + 1);
  await expect(current).toHaveCount(1);
  await expect(first.locator('[aria-current="true"]')).toHaveCount(1);
  // The list's own width, its detail in the rest; one detail, whatever is listed.
  const list = page.locator('[data-list-detail="beside"]');
  await expect(list).toBeVisible();
  await expect(todoDetail(page)).toHaveCount(1);
  // j moves the current line and its detail at once.
  const before = await todoDetail(page).getAttribute('data-todo-detail');
  await page.keyboard.press('j');
  await expect(todoDetail(page)).not.toHaveAttribute('data-todo-detail', before ?? '');
  await page.keyboard.press('k');
  await expect(todoDetail(page)).toHaveAttribute('data-todo-detail', before ?? '');

  // In a narrow pane the detail opens under its line.
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(page.locator('[data-list-detail="under"]')).toBeVisible();
  await expect(
    page.locator('[data-todo-line]:has([aria-current="true"]) [data-todo-detail]'),
  ).toHaveCount(1);
  // The line says the title whole, so the detail has it for a screen reader alone; what the session
  // does meanwhile stands in the detail, and the line says what it is.
  const asked = todoLine(page, OPEN_QUESTION);
  const under = await openLine(page, asked);
  const title = under.getByRole('heading', { name: OPEN_QUESTION });
  expect((await title.boundingBox())?.width).toBe(1);
  await expect(asked.locator('[data-line-words]')).toHaveCSS('white-space', 'normal');
  await expect(asked.locator('[data-line-second]')).toContainText('Question');
  await expect(asked.locator('[data-line-second]')).not.toContainText('Keep it for one release');
  await expect(under).toContainText('Keep it for one release');

  // On a phone's width the first line is in the first screen too.
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/todo');
  await expect(first).toBeVisible();
  expect((await first.boundingBox())?.y ?? 852).toBeLessThan(200);

  // The kind and the grouping are behind Filters, which counts them.
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByRole('menuitemradio', { name: /^Questions/ }).click();
  await expect(page).toHaveURL(/kind=question/);
  await expect(page.getByRole('menuitemradio', { name: 'By session' })).toBeChecked();
  await page.getByRole('menuitemradio', { name: 'By project' }).click();
  await expect(page).toHaveURL(/group=project/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Filters, 2 on' })).toBeVisible();
});

test('answers waiting for the next prompt are one line a session, under the items', async ({
  page,
}) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const asked: string[] = [];
  /** A question on a session nobody runs, answered for its next prompt. */
  const answer = async (text: string) => {
    const res = await page.request.post(`/api/sessions/${SESSIONS.checkout.id}/records`, {
      data: { kind: 'question', text },
    });
    expect(res.status()).toBe(201);
    const id = ((await res.json()) as { record: { id: string } }).record.id;
    asked.push(id);
    const kept = await page.request.post('/api/hosted-sessions/answers', {
      headers,
      data: { question: id, text: 'Yes', via: 'next' },
    });
    expect(kept.ok()).toBe(true);
  };
  const main = page.getByRole('main');
  const line = main.locator('[data-todo-answers]');
  try {
    await answer('Keep the cart for a week?');
    await answer('Show the total twice?');
    await answer('Send the receipt at once?');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/todo');
    await expect(main.getByRole('region', { name: '3 answers waiting' })).toBeVisible();
    await expect(line).toHaveCount(1);
    // What waits on the owner stands above it.
    const first = await main.locator('li[data-todo]').first().boundingBox();
    expect((await line.boundingBox())?.y ?? 0).toBeGreaterThan(first?.y ?? 900);

    // Its detail holds each answer, with its own way back.
    const rows = (await openLine(page, line)).locator('[data-waiting-answer]');
    await expect(rows).toHaveCount(3);
    await expect(rows.getByRole('button', { name: 'Withdraw' })).toHaveCount(3);
  } finally {
    for (const id of asked)
      await page.request.delete(`/api/hosted-sessions/answers/${id}`, { headers });
    if (asked.length > 0) {
      await page.request.post('/api/todo/close', { data: { ids: asked, state: 'dropped' } });
    }
  }
});

test('what Claude Code asks comes first, in the first screen', async ({ page }) => {
  const main = page.getByRole('main');
  const asks = main.getByRole('region', { name: 'Claude Code asks', exact: true });
  for (const size of [
    { width: 1440, height: 900 },
    { width: 393, height: 852 },
  ]) {
    await page.setViewportSize(size);
    await page.goto('/todo');
    await expect(asks).toBeVisible();
    await expect(main.getByRole('region').first()).toHaveAccessibleName('Claude Code asks');
    const dialog = await asks.locator('li[data-native-dialog]').first().boundingBox();
    expect(dialog?.y ?? size.height).toBeLessThan(size.height * 0.6);
    // The checks stand under it, not over it.
    const checks = await main.getByRole('region', { name: 'Waiting for your check' }).boundingBox();
    expect(checks?.y ?? 0).toBeGreaterThan(dialog?.y ?? size.height);
  }
});

test('before a first item the page says how it fills, and offers nothing to answer', async ({
  page,
}) => {
  const none = { items: [], dialogs: [], waiting: [], waitingGone: [] };
  const empty = { ...none, automation: [], reminders: [], improvements: [] };
  await page.route(/\/api\/todo\?/, async (route) => {
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), ...empty } });
  });
  await page.route('**/api/sessions', async (route) => {
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), sessions: [] } });
  });
  await page.goto('/todo');
  const main = page.getByRole('main');
  await expect(main.getByText('Nothing waits on you yet.')).toBeVisible();
  await expect(main.getByRole('button', { name: 'Remind me…' }).last()).toBeVisible();
  await page.getByRole('button', { name: 'More for To do' }).click();
  await expect(page.getByRole('menuitem', { name: 'Answer one by one' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/todo$/);
});

/** While a session waits in a folder Claude Code has not been told to trust. */
async function whileAskingTrust(page: Page, look: (id: string) => Promise<void>) {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const folder = join(dirname(shop), 'labels');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, '.untrusted'), '');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: folder, title: 'Print the labels', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  try {
    await look(session.id);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
    rmSync(folder, { recursive: true, force: true });
  }
}

test('a session that asks to trust its folder: counted and listed, with Open to where it is answered', async ({
  page,
}) => {
  await page.goto('/todo');
  const main = page.getByRole('main');
  const asks = main.getByRole('region', { name: 'Claude Code asks', exact: true });
  await expect(asks).toBeVisible();
  await whileAskingTrust(page, async (id) => {
    const row = asks.locator(`li[data-screen-ask="${id}"]`);
    await expect(row).toContainText('Asks to trust this folder', { timeout: 15_000 });
    await expect(row).toContainText('Print the labels');
    const detail = await openLine(page, row);
    await detail.getByRole('link', { name: 'Open: Print the labels' }).click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${id}$`));
  });
});

test('the needs-you panel has it too, with Open and no answer', async ({ page }) => {
  await page.goto('/panel');
  const panel = page.locator('[data-panel]');
  await whileAskingTrust(page, async (id) => {
    const labels = panel.locator('[data-panel-session]').filter({ hasText: 'Print the labels' });
    // Those the panel answers itself come first.
    await expect(async () => {
      if (!(await labels.isVisible())) await page.keyboard.press('s');
      await expect(labels).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    const card = panel.locator('[data-panel-card]');
    await expect(card).toContainText('Asks to trust this folder');
    await expect(card.getByRole('button')).toHaveCount(0);
    await expect(panel.getByRole('link', { name: 'Open', exact: true })).toHaveAttribute(
      'href',
      `/sessions/${id}`,
    );
  });
});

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
  // Two open action items, the open question, the dialog checkout waits on, the invoices waiting for
  // a check, a routine proposed and one that paused itself, and a batch of improvements: eight, on
  // the page as in the sidebar.
  await expect(badge(page)).toHaveText('Needs you: 8');
  await expect(page.locator('[data-todo-count]')).toHaveText('8');
  await expect(page.getByRole('main').locator('[data-todo-line]')).toHaveCount(8);
  await expect(page.locator('[data-check-session]')).toHaveCount(1);
  const reply = todoLine(page, ACTIONS.cart.title);
  const message = todoLine(page, ACTIONS.checkout.title);
  // Each item stands under its session's title, said once and a link to its page.
  const under = (name: string) =>
    page.getByRole('main').getByRole('region', { name: new RegExp(literal(name)) });
  for (const [name, one] of [
    [SESSIONS.cart.name, ACTIONS.cart.title],
    [SESSIONS.checkout.name, ACTIONS.checkout.title],
  ] as const) {
    await expect(under(name).locator('li[data-todo]').filter({ hasText: one })).toBeVisible();
    await expect(under(name).getByRole('link', { name: new RegExp(literal(name)) })).toHaveCount(1);
  }
  await expect(message).toContainText(`to ${ACTIONS.checkout.to}`);
  // The arrows go by a session's heading too.
  const first = page.getByRole('main').locator('li[data-todo]').first().locator('[data-todo-open]');
  await first.focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('[data-todo-session]').first().getByRole('link').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(first).toBeFocused();
  await expect(todoLine(page, OPEN_QUESTION)).toBeVisible();

  // The draft, exactly as written: leading spaces, the blank line and the last newline.
  const detail = await openTodo(page, ACTIONS.cart.title);
  await detail.getByRole('button', { name: 'Copy the draft' }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(ACTIONS.cart.draft);

  // Its history: two versions, the newest first, with the draft that changed.
  await detail.getByRole('button', { name: /^History, 2 versions/ }).click();
  const versions = detail.getByRole('list', { name: 'Versions' }).getByRole('listitem');
  await expect(versions).toHaveCount(2);
  await expect(versions.first()).toContainText('Version 2');
  await expect(versions.first()).toContainText('the old endpoint stays for one release');
  await expect(versions.last()).toContainText('Version 1');

  // Done: it leaves the list; the count and the session follow.
  await detail.getByRole('button', { name: 'Mark done' }).click();
  await expect(reply).toHaveCount(0);
  // The next line is current, its detail shows.
  await expect(todoDetail(page)).toHaveCount(1);
  await expect(badge(page)).toHaveText('Needs you: 7');

  // The closed view: the item just done, and the one nobody touched, expired.
  await page.getByRole('radio', { name: 'Closed' }).click();
  await expect(page).toHaveURL(/view=closed/);
  await expect(todoLine(page, ACTIONS.cart.title)).toContainText('Done in Vitrine');
  const expired = todoLine(page, ACTIONS.expired.title);
  await expect(expired).toContainText('Expired');
  expect((await expired.boundingBox())?.height).toBe(56);
  const gone = await openTodo(page, ACTIONS.expired.title);
  await expect(gone.getByRole('button', { name: 'Reopen' })).toBeVisible();
  await expect(gone.getByRole('button', { name: /^History/ })).toBeVisible();

  await page.goto(`/s/${SESSIONS.cart.id}`);
  await showEntry(page, 'Work');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SESSIONS.cart.name);
  const row = page.getByRole('main').getByRole('region', { name: 'Action items', exact: true });
  await expect(row).toContainText('All closed');
  await expect(page.getByRole('list', { name: 'Open action items' })).toHaveCount(0);

  expect(errors, 'console errors').toEqual([]);
});

test('by keys alone: found, an option chosen, three items closed, a permission answered by none', async ({
  page,
}) => {
  const add = async (data: Record<string, unknown>) => {
    const res = await page.request.post(`/api/sessions/${SESSIONS.checkout.id}/records`, { data });
    expect(res.status()).toBe(201);
    return ((await res.json()) as { record: { id: string } }).record.id;
  };
  const ids = [
    await add({ kind: 'action', actionKind: 'manual', text: 'Keyboard: order the bags' }),
    await add({ kind: 'action', actionKind: 'manual', text: 'Keyboard: water the plants' }),
    await add({
      kind: 'question',
      text: 'Keyboard: which bags?',
      options: ['Paper', 'Cotton'],
    }),
  ];
  const lines = page.getByRole('main').locator('li[data-todo]').filter({ hasText: 'Keyboard:' });
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET') sent.push(new URL(r.url()).pathname);
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/todo');
    await expect(lines).toHaveCount(3);

    // On what Claude Code asks no letter and no digit answers.
    const dialog = page
      .getByRole('main')
      .locator('li[data-native-dialog] [data-todo-open]')
      .first();
    await dialog.focus();
    for (const key of ['e', 'd', '1']) await page.keyboard.press(key);
    expect(sent).toEqual([]);

    await page.keyboard.press('/');
    await page.keyboard.type('keyboard');
    await expect(page.getByRole('main').locator('[data-todo-line]')).toHaveCount(3);
    await page.keyboard.press('Enter');
    // The question first: its option goes into the field, nothing is sent; Escape gives the line back.
    await expect(
      todoDetail(page).getByRole('heading', { name: 'Keyboard: which bags?' }),
    ).toBeVisible();
    await page.keyboard.press('2');
    const field = todoDetail(page).getByRole('textbox');
    await expect(field).toHaveValue('Cotton');
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    expect(sent).toEqual([]);

    // The words stay while another line shows.
    await page.keyboard.press('j');
    await expect(todoDetail(page).getByRole('heading', { name: /bags$|plants$/ })).toBeVisible();
    await page.keyboard.press('k');
    await expect(field).toHaveValue('Cotton');

    for (const [key, left] of [
      ['e', 2],
      ['e', 1],
      ['d', 0],
    ] as const) {
      await page.keyboard.press(key);
      await expect(lines).toHaveCount(left);
      // The next line has the focus, so the next key acts on it.
      if (left > 0) await expect(page.locator('[data-todo-open]:focus')).toHaveCount(1);
    }
    // z takes back what the toast offers to, and the item is current again.
    await undoByKey(page);
    await expect(lines).toHaveCount(1);
    await expect(lines.locator('[data-todo-open]')).toBeFocused();
    await page.keyboard.press('e');
    await expect(lines).toHaveCount(0);
  } finally {
    await page.request.post('/api/todo/close', { data: { ids, state: 'dropped' } });
  }
});

test('routines and held wake-ups wait on To do: a proposal shown whole before Accept, a missed run left', async ({
  page,
}) => {
  const at = Date.now() - 3_600_000;
  const PROMPT = 'Read the open pull requests.\nSay which one waits longest, and on whom.';
  let automation = [
    {
      key: 'proposed:r1',
      kind: 'proposed',
      title: 'Morning brief',
      why: 'A session proposed it. Every weekday at 09:00, in /srv/shop.',
      at,
      routineId: 'r1',
    },
    {
      key: 'missed:run1',
      kind: 'missed',
      title: 'Nightly check',
      why: 'The computer was asleep.',
      at,
      routineId: 'r2',
      runId: 'run1',
    },
  ];
  const calls: string[] = [];
  await page.route(/\/api\/todo\?/, async (route) => {
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), automation } });
  });
  // The whole of the proposal comes late: until then Accept is off.
  let read = () => {};
  const asked = new Promise<void>((done) => {
    read = done;
  });
  await page.route('**/api/routines/r1', async (route) => {
    await asked;
    await route.fulfill({
      json: {
        routine: {
          id: 'r1',
          name: 'Morning brief',
          prompt: PROMPT,
          command: null,
          cwd: '/srv/shop',
          whenText: 'Every weekday at 09:00',
        },
        runs: [],
      },
    });
  });
  await page.route('**/api/routines/r1/accept', async (route) => {
    calls.push('accept');
    automation = automation.filter((a) => a.routineId !== 'r1');
    await route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/todo/leave', async (route) => {
    calls.push(`leave ${(route.request().postDataJSON() as { key: string }).key}`);
    automation = [];
    await route.fulfill({ json: { ok: true } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/todo');
  const section = page.getByRole('main').getByRole('region', { name: 'Routines and wake-ups' });
  const line = (name: string) => section.getByRole('listitem').filter({ hasText: name });
  await expect(section.getByRole('listitem')).toHaveCount(2);

  const proposal = await openLine(page, line('Morning brief'));
  const accept = proposal.getByRole('button', { name: 'Accept' });
  await expect(accept).toBeDisabled();
  read();
  await expect(proposal.locator('[data-automation-whole]')).toHaveText(PROMPT);
  await expect(proposal).toContainText('/srv/shop');
  await accept.click();
  await expect(line('Morning brief')).toHaveCount(0);

  const missed = await openLine(page, line('Nightly check'));
  await expect(missed.getByRole('button', { name: 'Run now' })).toBeVisible();
  await missed.getByRole('button', { name: 'Leave it' }).click();
  await expect(section).toHaveCount(0);
  expect(calls).toEqual(['accept', 'leave missed:run1']);
});

test('Later: put off by its key, counted no more, in a view of its own, back by Undo and by Bring back', async ({
  page,
}) => {
  const text = 'Later: call the printer';
  const res = await page.request.post(`/api/sessions/${SESSIONS.checkout.id}/records`, {
    data: { kind: 'action', actionKind: 'manual', text },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { record: { id: string } }).record.id;
  const line = todoLine(page, text);
  const count = page.locator('[data-todo-count]');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/todo');
    await openTodo(page, text);
    const before = Number(await count.textContent());
    const choose = async () => {
      await page.keyboard.press('l');
      const first = page.getByRole('menuitem', { name: '1 hour' });
      await expect(first).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(line).toHaveCount(0);
    };
    await choose();
    await expect(count).toHaveText(String(before - 1));
    await expect(badge(page)).toHaveText(`Needs you: ${before - 1}`);

    // Undo, by its key: on the list again, and current.
    await undoByKey(page);
    await expect(line).toBeVisible();
    await expect(line.locator('[data-todo-open]')).toHaveAttribute('aria-current', 'true');

    await choose();
    await page.getByRole('radio', { name: /^Later/ }).click();
    await expect(page).toHaveURL(/view=later/);
    const away = await openTodo(page, text);
    await expect(away).toContainText(/Back .*\d/);
    await away.getByRole('button', { name: 'Bring back' }).click();
    await expect(line).toHaveCount(0);
    await page.getByRole('radio', { name: 'Open' }).click();
    await expect(line).toBeVisible();
    await expect(count).toHaveText(String(before));
  } finally {
    await page.request.post('/api/todo/close', { data: { ids: [id], state: 'dropped' } });
  }
});

test('Go with its default: one by its key, taken back; two selected after their list', async ({
  page,
}) => {
  const ask = async (text: string, defaultAction: string | null) => {
    const res = await page.request.post(`/api/sessions/${SESSIONS.checkout.id}/records`, {
      data: { kind: 'question', text, ...(defaultAction ? { defaultAction } : {}) },
    });
    expect(res.status()).toBe(201);
    return ((await res.json()) as { record: { id: string } }).record.id;
  };
  const KEEP = 'Default: keep the old endpoint?';
  const ids = [
    await ask(KEEP, 'keep it for one release'),
    await ask('Default: show the total twice?', 'show it once'),
    await ask('Default: which colour?', null),
  ];
  const headers = await hostedHeaders(page);
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/hosted-sessions/answers')) {
      sent.push((r.postDataJSON() as { text: string }).text);
    }
  });
  const lines = page.getByRole('main').locator('li[data-todo]').filter({ hasText: 'Default:' });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/todo');
    await expect(lines).toHaveCount(3);
    const detail = await openTodo(page, KEEP);
    await expect(detail).toContainText('Meanwhile: keep it for one release');
    await expect(detail.getByRole('button', { name: 'Go with its default' })).toBeVisible();
    await page.keyboard.press('y');
    await expect(lines).toHaveCount(2);
    expect(sent).toEqual(['Yes, go with your default: keep it for one release']);
    // The session is not one Vitrine runs, so the answer waits for its prompt: z takes it back.
    await undoByKey(page);
    await expect(lines).toHaveCount(3);

    // Three selected, two with a default: they are listed first, and one press agrees.
    for (const line of await lines.all()) {
      await line.hover();
      await line.getByRole('checkbox').click();
    }
    await page.getByRole('button', { name: 'Go with their defaults (2)' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await expect(dialog).toContainText('show it once');
    await dialog.getByRole('button', { name: 'Go with all 2' }).click();
    await expect(lines).toHaveCount(1);
    expect(sent).toHaveLength(3);
  } finally {
    for (const id of ids)
      await page.request.delete(`/api/hosted-sessions/answers/${id}`, { headers });
    await page.request.post('/api/todo/close', { data: { ids, state: 'dropped' } });
  }
});
