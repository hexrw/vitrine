// The Inbox against the e2e server: the seed's heavy-use notification, then notifications sent
// through its API (from this machine, as a script in a session would), the sidebar's count after each action, a line chosen (its text beside the list, read), one
// dismissed, every read one dismissed, all marked read under a filter and by its key, a kind muted, the keyboard alone down to an empty Inbox; a
// new warning raised while a page is open shows once as a toast, on its session's card and as the
// strip on its page, and an info never toasts; 390 px. It leaves the Inbox empty and every
// setting at its default.
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionsResponse,
  InboxResponse,
  InboxSend,
} from '../../src/shared/types.ts';
import { SESSIONS } from './fixture.ts';
import { keysReady } from './keys.ts';
import { resetState } from './reset.ts';
import { changeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

const send = async (request: APIRequestContext, body: InboxSend) => {
  const res = await request.post('/api/inbox', { data: body });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
};

/** Everything read and dismissed: the Inbox as later specs expect it. */
async function empty(request: APIRequestContext) {
  const list = (await (await request.get('/api/inbox')).json()) as InboxResponse;
  const ids = list.notifications.map((n) => n.id);
  if (ids.length > 0) await request.post('/api/inbox/read', { data: { ids, read: true } });
  await request.post('/api/inbox/dismiss', { data: { read: true } });
  await request.post('/api/settings/reset', {
    data: { keys: ['inboxMuted', 'inboxQuiet', 'inboxMutedSessions', 'inboxToasts'] },
  });
}

/** The count beside Inbox in the sidebar. */
const badge = (page: Page) =>
  page.locator('[data-sidebar="menu-badge"]', { hasText: 'Unread in Inbox' });

const row = (page: Page, title: string) =>
  page.getByRole('main').locator('li[data-notification]').filter({ hasText: title });

/** What the current line leads to, beside the list. */
const detail = (page: Page) => page.getByRole('main').locator('[data-inbox-detail]');

test.afterAll(async ({ request }) => {
  await empty(request);
});

test('the Inbox: the count, open to read, dismiss, dismiss every read one, mute a kind, keys to empty', async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  // The seed's flagged session raised a heavy-use notification (usage.e2e.ts checks its mark and
  // notice); it is in the Inbox until this spec empties it.
  await page.goto('/inbox');
  await expect(row(page, 'Used 4x what your sessions usually do')).toBeVisible();
  await empty(request);
  await send(request, {
    title: 'Deployed the shop to staging',
    kind: 'done',
    key: 'deploy',
    session: SESSIONS.checkout.id,
  });
  await send(request, {
    title: 'Deployed the shop to staging',
    kind: 'done',
    key: 'deploy',
    session: SESSIONS.checkout.id,
  });
  await send(request, {
    title: 'CI is red on main',
    kind: 'problem',
    body: 'The cart test fails.',
    session: SESSIONS.cart.id,
  });
  await send(request, { title: 'Nightly backup finished', kind: 'done' });
  await send(request, { title: 'A note about the search', session: SESSIONS.search.id });

  await page.goto('/inbox');
  await expect(page.getByRole('heading', { level: 1, name: /^Inbox/ })).toBeVisible();
  await expect(badge(page)).toHaveText('Unread in Inbox: 4');
  await expect(row(page, 'Deployed the shop to staging')).toContainText('×2');
  await expect(row(page, 'CI is red on main')).toContainText(SESSIONS.cart.name);

  // The first line under the bar, two lines of words in 56 px, the list 440 px wide; the newest is
  // current on arrival, its text beside the list, and stays unread until the person comes to it.
  const first = await page.locator('[data-inbox-row]').first().boundingBox();
  expect(first?.y ?? 999).toBeLessThanOrEqual(80);
  expect(Math.round(first?.height ?? 0)).toBe(56);
  const list = await page
    .locator('[data-list-detail="beside"] [data-slot="list-panel"]')
    .boundingBox();
  expect(Math.round(list?.width ?? 0)).toBe(440);
  await expect(detail(page)).toContainText('A note about the search');
  // Kind and severity are behind Filters.
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Warnings', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Filters, 1 on' })).toBeVisible();
  await expect(page).toHaveURL(/severity=warning/);
  await expect(row(page, 'Deployed the shop to staging')).toHaveCount(0);
  await page.goto('/inbox');
  await expect(row(page, 'Deployed the shop to staging')).toHaveCount(1);

  // Chosen, it shows its text, the way to what it is about, and is read.
  await row(page, 'CI is red on main').locator('[data-inbox-row]').click();
  await expect(detail(page)).toContainText('The cart test fails.');
  await expect(
    detail(page).getByRole('link', { name: `SHOP-42 ${SESSIONS.cart.name}` }),
  ).toBeVisible();
  await expect(detail(page).getByRole('button', { name: 'Open the session' })).toBeVisible();
  await expect(badge(page)).toHaveText('Unread in Inbox: 3');

  // Dismissed, it leaves; Undo in the toast brings it back as it was, then it goes again.
  await page.getByRole('button', { name: 'Dismiss: Nightly backup finished' }).click();
  await expect(row(page, 'Nightly backup finished')).toHaveCount(0);
  await expect(badge(page)).toHaveText('Unread in Inbox: 2');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'Nightly backup finished')).toHaveCount(1);
  await expect(badge(page)).toHaveText('Unread in Inbox: 3');
  await page.getByRole('button', { name: 'Dismiss: Nightly backup finished' }).click();
  await expect(row(page, 'Nightly backup finished')).toHaveCount(0);
  await expect(badge(page)).toHaveText('Unread in Inbox: 2');

  // Every read one: the one opened.
  await page.getByRole('button', { name: 'Dismiss read' }).click();
  await expect(row(page, 'CI is red on main')).toHaveCount(0);
  await expect(badge(page)).toHaveText('Unread in Inbox: 2');

  // A kind muted: a note sent now is not kept.
  await row(page, 'A note about the search')
    .getByRole('button', { name: /: more$/ })
    .click();
  await page.getByRole('menuitem', { name: 'Mute “Note”' }).click();
  await expect(page.getByText('Muted “Note”')).toBeVisible();
  const muted = await send(request, { title: 'Not kept', session: SESSIONS.search.id });
  expect(muted.outcome).toBe('muted');
  await request.post('/api/settings/reset', { data: { keys: ['inboxMuted'] } });

  // The keys alone, down to an empty Inbox. The first line is current: Enter reads it.
  await page.getByRole('heading', { level: 1 }).focus();
  const lines = page.locator('[data-inbox-row]');
  await expect(lines).toHaveCount(2);
  await page.keyboard.press('Enter');
  await expect(badge(page)).toHaveText('Unread in Inbox: 1');
  await page.keyboard.press('r');
  await expect(badge(page)).toHaveText('Unread in Inbox: 2');
  // J changes the detail at once, and what it shows is read a moment later.
  await page.keyboard.press('j');
  await expect(lines.nth(1)).toBeFocused();
  await expect(detail(page)).toContainText('Deployed the shop to staging');
  await expect(badge(page)).toHaveText('Unread in Inbox: 1');
  await page.keyboard.press('k');
  await expect(lines.first()).toBeFocused();
  // E dismisses and the next one is current; Z takes it back while the toast says so.
  await page.keyboard.press('e');
  await expect(lines).toHaveCount(1);
  await expect(detail(page)).toContainText('Deployed the shop to staging');
  await expect(page.locator('[data-sonner-toast]', { hasText: 'Dismissed' })).toBeVisible();
  await page.keyboard.press('z');
  await expect(lines).toHaveCount(2);
  await expect(detail(page)).toContainText('A note about the search');
  for (let left = 2; left > 0; left--) {
    await expect(lines).toHaveCount(left);
    await page.keyboard.press('e');
  }
  await expect(lines).toHaveCount(0);
  await expect(page.getByText('Nothing new')).toBeVisible();
  await expect(badge(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an Inbox nothing ever came to says what comes; a tidied one that nothing is new', async ({
  page,
}) => {
  let first = true;
  await page.route(/\/api\/inbox$/, (route) =>
    route.fulfill({
      json: {
        notifications: [],
        unread: 0,
        now: Date.now(),
        ...(first ? { nothingYet: true } : {}),
      } satisfies InboxResponse,
    }),
  );
  await page.goto('/inbox');
  const line = page.getByRole('main').locator('[data-empty-line]');
  await expect(line).toHaveText(
    'Finished work, problems and limits show here as sessions report them.',
  );
  first = false;
  await page.reload();
  await expect(line).toHaveText('Nothing new.');
});

test('Mark all read takes what the filters list, with Undo; its key is a letter in a field', async ({
  page,
  request,
}) => {
  await empty(request);
  await send(request, { title: 'The lint job failed', kind: 'problem', severity: 'warning' });
  await send(request, { title: 'Shipped the search', kind: 'done' });
  await send(request, { title: 'Shipped the cart', kind: 'done', key: 'cart' });

  // Under a filter: the warning alone; the two not listed stay unread.
  await page.goto('/inbox?severity=warning');
  const all = page.getByRole('button', { name: 'Mark all read', exact: true });
  await expect(row(page, 'The lint job failed')).toBeVisible();
  await expect(badge(page)).toHaveText('Unread in Inbox: 3');
  await all.click();
  await expect(page.getByText('Marked 1 notification read')).toBeVisible();
  await expect(badge(page)).toHaveText('Unread in Inbox: 2');
  // Nothing unread is listed: no button. It stays listed, read, and Undo makes it unread again.
  await expect(all).toHaveCount(0);
  await expect(row(page, 'The lint job failed')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(badge(page)).toHaveText('Unread in Inbox: 3');

  // A letter typed in a field marks nothing; pressed on the page, every notice listed.
  await page.goto('/inbox');
  await expect(all).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const field = page.getByRole('dialog').getByRole('combobox');
  await expect(field).toBeFocused();
  await page.keyboard.press('a');
  await expect(field).toHaveValue('a');
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(badge(page)).toHaveText('Unread in Inbox: 3');
  await page.keyboard.press('a');
  await expect(page.getByText('Marked 3 notifications read')).toBeVisible();
  await expect(badge(page)).toHaveCount(0);
  await expect(page.locator('li[data-notification]')).toHaveCount(3);
  await empty(request);
});

test('a new warning: once as a toast, on its session’s card and page; info never toasts; 390 px', async ({
  page,
  request,
}) => {
  await empty(request);
  await page.goto('/everything');
  await expect(page.getByRole('heading', { level: 1, name: /Everything/ })).toBeVisible();
  // The toaster loads once the page is idle.
  await page.waitForTimeout(1500);
  await send(request, { title: 'A quiet note', session: SESSIONS.cart.id });
  await send(request, {
    title: 'The staging disk is almost full',
    kind: 'problem',
    session: SESSIONS.cart.id,
  });
  const toast = page.locator('[data-sonner-toast]', { hasText: 'The staging disk is almost full' });
  await expect(toast).toBeVisible();
  await expect(page.locator('[data-sonner-toast]', { hasText: 'A quiet note' })).toHaveCount(0);
  await expect(badge(page)).toHaveText('Unread in Inbox: 2');
  await expect(
    page.getByRole('img', { name: '2 unread in Inbox, a warning among them' }).first(),
  ).toBeVisible();

  // Its session's page: the strip, with Dismiss.
  await page.goto(`/s/${SESSIONS.cart.id}`);
  const strip = page.getByRole('region', { name: 'Warnings about this session' });
  await expect(strip).toContainText('The staging disk is almost full');
  // Once: the page that opened later does not toast it again.
  await page.waitForTimeout(1500);
  await expect(toast).toHaveCount(0);
  // Refused, it comes back and the page says so.
  await page.route('**/api/inbox/dismiss', (route) =>
    route.fulfill({ status: 403, json: { error: 'not from here' } }),
  );
  await strip.getByRole('button', { name: 'Dismiss: The staging disk is almost full' }).click();
  await expect(
    page.locator('[data-sonner-toast]', { hasText: 'Could not change it' }),
  ).toBeVisible();
  await expect(strip).toContainText('The staging disk is almost full');
  await page.unroute('**/api/inbox/dismiss');
  await strip.getByRole('button', { name: 'Dismiss: The staging disk is almost full' }).click();
  await expect(strip).toHaveCount(0);
  // The note about the session needs no reading either, now that the session was opened.
  await expect(badge(page)).toHaveCount(0);

  // 390 px: nothing wider than the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await send(request, {
    title: 'A note with a long title that wraps at the width of a phone and never runs off it',
    body: 'Two lines\nof plain text.',
    session: SESSIONS.invoices.id,
  });
  await page.goto('/inbox');
  await expect(row(page, 'A quiet note')).toBeVisible();
  await page.locator('[data-inbox-row]').first().click();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});

test('several folded into one: opened, each it names is a link to its own page', async ({
  page,
}) => {
  // Notices fold together only as the server starts: the page's answer is the test's own.
  const now = Date.now();
  const folded: InboxResponse['notifications'][number] = {
    id: 'folded-one',
    kind: 'wake-held',
    title: '10 wake-ups held',
    body: 'Held: the cart\nHeld: nothing to open\nand 8 more',
    severity: 'notice',
    about: null,
    sessionId: null,
    from: 'vitrine',
    fromSession: null,
    count: 10,
    createdAt: now,
    latestAt: now,
    readAt: now,
    members: [
      { title: 'Held: the cart', path: `/s/${SESSIONS.cart.id}` },
      { title: 'Held: nothing to open', path: null },
    ],
  };
  await page.route('**/api/inbox', (route) =>
    route.fulfill({ json: { notifications: [folded], unread: 0, now } satisfies InboxResponse }),
  );
  await page.goto('/inbox');
  await row(page, '10 wake-ups held').locator('[data-inbox-row]').click();
  const named = detail(page).locator('[data-inbox-members]');
  await expect(named.getByRole('listitem')).toHaveCount(2);
  await expect(named.getByRole('link')).toHaveCount(1);
  await expect(detail(page)).toContainText('and 8 more');
  // One that came several times says when it last did.
  await expect(detail(page)).toContainText(/Last .*, first .*, 10 times/);
  await named.getByRole('link', { name: 'Held: the cart' }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${SESSIONS.cart.id}$`));
});

test('in a narrow pane an open notice stands under its line and says nothing the line says', async ({
  page,
  request,
}) => {
  await empty(request);
  // Longer than the line is wide, and as long as a notice's title may be.
  const title =
    'The checkout tests have failed on every branch since the coupon was changed, the release branch and the docs among them';
  await send(request, {
    title,
    kind: 'problem',
    body: 'What is left:\n- the coupon\n- the total',
    session: SESSIONS.checkout.id,
  });
  await page.setViewportSize({ width: 720, height: 900 });
  await page.goto('/inbox');
  const line = row(page, title);
  await expect(page.locator('[data-list-detail="under"]')).toBeVisible();
  await expect(detail(page)).toHaveCount(0);
  await line.locator('[data-inbox-row]').click();
  const open = line.locator('[data-inbox-detail]');
  await expect(open).toBeVisible();
  // The line's title is whole now, so the detail's is for a screen reader alone.
  const words = line.locator('[data-line-words]');
  expect((await words.boundingBox())?.height ?? 0).toBeGreaterThan(30);
  expect((await open.getByRole('heading', { name: title }).boundingBox())?.width ?? 0).toBe(1);
  // Whose it is stands on the line: the detail has the button, and no second link.
  await expect(line.locator('[data-inbox-second]')).toContainText(SESSIONS.checkout.name);
  await expect(open.getByRole('link')).toHaveCount(0);
  await expect(open.getByRole('button', { name: 'Open the session' })).toBeVisible();
  // Its points are a list; it came once, so its time stands alone.
  await expect(open.getByRole('listitem')).toHaveText(['the coupon', 'the total']);
  await expect(open).not.toContainText('Last');
  // Dismiss is the detail's while it is open, and the line's again once it is closed.
  const quick = line.getByRole('button', { name: `Dismiss: ${title}` });
  await expect(quick).toHaveCount(0);
  await line.locator('[data-inbox-row]').click();
  await expect(open).toHaveCount(0);
  await expect(quick).toHaveCount(1);
  await empty(request);
});

test('a day’s quiet notices are one line with a count, the last; opened, every notice in it', async ({
  page,
}) => {
  // Vitrine's own notices come from its sweeps: the page's answer is the test's own.
  const now = Date.now();
  const notice = (
    id: string,
    fields: Partial<InboxResponse['notifications'][number]>,
  ): InboxResponse['notifications'][number] => ({
    id,
    kind: 'archived',
    title: id,
    body: null,
    severity: 'info',
    about: null,
    sessionId: null,
    from: 'vitrine',
    fromSession: null,
    count: 1,
    createdAt: now,
    latestAt: now,
    readAt: now,
    ...fields,
  });
  await page.route('**/api/inbox', (route) =>
    route.fulfill({
      json: {
        notifications: [
          notice('Archived the cart', { about: null }),
          notice('Archived two others', { count: 2, latestAt: now - 1 }),
          notice('Example tools 1.2', { kind: 'plugin-update', latestAt: now - 1 }),
          notice('Nightly backup', { kind: 'done', latestAt: now - 2 }),
        ],
        unread: 0,
        now,
      } satisfies InboxResponse,
    }),
  );
  await page.goto('/inbox');
  const main = page.getByRole('main');
  const fold = main.locator('button[data-inbox-row^="fold:"]');
  await expect(fold).toContainText('3 quiet');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(main.locator('li[data-notification]')).toHaveCount(1);
  await expect(main.locator('[data-inbox-row]').last()).toHaveAttribute('data-inbox-row', /^fold:/);
  await fold.click();
  await expect(main.locator('li[data-notification]')).toHaveCount(4);
  await expect(row(page, 'Archived two others')).toBeVisible();
  // The arrows go from the row into what it holds.
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'Archived the cart').locator('[data-inbox-row]')).toBeFocused();
  // That kind alone, chosen in Filters: none folded.
  await page.goto('/inbox?kind=archived');
  await expect(main.locator('li[data-notification]')).toHaveCount(2);
  await expect(main.locator('[data-inbox-fold]')).toHaveCount(0);
});

test('one session typed into another: one notice with a count and the way to both', async ({
  page,
}) => {
  // The real path is chat.e2e.ts's; here the notice as the page draws it.
  const now = Date.now();
  const typed: InboxResponse['notifications'][number] = {
    id: 'typed-into',
    kind: 'session-sent',
    title: '“Fix the checkout” typed into “Fix the cart”',
    body: 'By a command. The latest: a prompt.',
    severity: 'notice',
    about: {
      type: 'session',
      id: SESSIONS.cart.id,
      label: 'Fix the cart',
      path: `/s/${SESSIONS.cart.id}`,
    },
    sessionId: SESSIONS.cart.id,
    from: 'session',
    fromSession: { id: SESSIONS.checkout.id, label: 'Fix the checkout' },
    count: 10,
    createdAt: now,
    latestAt: now,
    readAt: now,
  };
  // One that archived it is a notice of its own.
  const archived: InboxResponse['notifications'][number] = {
    ...typed,
    id: 'archived-by',
    title: '“Fix the checkout” archived “Fix the cart”',
    body: 'By a command. Nothing is deleted: Bring back returns it to the list.',
    count: 1,
  };
  await page.route('**/api/inbox', (route) =>
    route.fulfill({
      json: { notifications: [typed, archived], unread: 0, now } satisfies InboxResponse,
    }),
  );
  await page.goto('/inbox?kind=session-sent');
  await expect(row(page, '” archived “')).toContainText('Session to session');
  const one = row(page, 'typed into');
  await expect(one).toContainText('×10');
  await expect(one).toContainText('Session to session');
  await one.locator('[data-inbox-row]').click();
  await expect(detail(page).getByRole('link', { name: 'Fix the cart' })).toHaveAttribute(
    'href',
    `/s/${SESSIONS.cart.id}`,
  );
  await detail(page).getByRole('link', { name: 'Sent by Fix the checkout' }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${SESSIONS.checkout.id}$`));
});

test('acting in place: Y runs a missed routine and the notice is read and settled; a proposal is read before it is accepted', async ({
  page,
}) => {
  // The acts come from the matter's state, which the server's own tests check: the page's answers
  // are the test's own.
  const now = Date.now();
  let ran = false;
  const about = (id: string, label: string) => ({
    type: 'routine' as const,
    id,
    label,
    path: `/routines?runs=${id}`,
  });
  const notices = (): InboxResponse['notifications'] => {
    const base = {
      body: null,
      severity: 'notice' as const,
      sessionId: null,
      from: 'vitrine' as const,
      fromSession: null,
      count: 1,
      createdAt: now,
    };
    return [
      {
        ...base,
        id: 'missed-one',
        kind: 'routine-missed',
        title: 'Daily review missed its time',
        about: about('r-1', 'Daily review'),
        latestAt: now,
        readAt: ran ? now : null,
        acts: ran ? [] : [{ act: 'run', id: 'r-1' }],
      },
      {
        ...base,
        id: 'proposed-one',
        kind: 'routine-proposed',
        title: 'A session proposed Weekly report',
        about: about('r-2', 'Weekly report'),
        latestAt: now - 1,
        readAt: now,
        acts: [
          { act: 'accept', id: 'r-2' },
          { act: 'decline', id: 'r-2' },
        ],
      },
    ];
  };
  const calls: string[] = [];
  await page.route(/\/api\/inbox$/, (route) =>
    route.fulfill({
      json: { notifications: notices(), unread: ran ? 0 : 1, now } satisfies InboxResponse,
    }),
  );
  await page.route('**/api/inbox/read', (route) => route.fulfill({ json: { changed: 1 } }));
  await page.route(/\/api\/routines\/r-[12](\/\w+)?$/, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST') {
      calls.push(path);
      ran = true;
      return route.fulfill({ json: {} });
    }
    return route.fulfill({
      json: {
        routine: {
          id: 'r-2',
          name: 'Weekly report',
          action: 'start',
          prompt: 'Write the report of the week from the merged pull requests.',
          command: null,
          check: { command: './scripts/ready.sh' },
          cwd: '/Users/me/Work/shop',
          whenText: 'Every Monday at 09:00',
        },
        runs: [],
      },
    });
  });
  await page.goto('/inbox');
  await expect(detail(page).getByRole('button', { name: 'Run now' })).toBeVisible();
  await keysReady(page);
  await page.keyboard.press('y');
  await expect(page.getByText('Daily review started')).toBeVisible();
  expect(calls).toEqual(['/api/routines/r-1/run']);
  await expect(detail(page).getByRole('button', { name: 'Run now' })).toHaveCount(0);
  await expect(row(page, 'Daily review missed its time')).toContainText('Settled');

  // The proposal: what it would do stands over Accept, and the key does nothing.
  await page.keyboard.press('j');
  const proposal = detail(page).locator('[data-inbox-proposal]');
  await expect(proposal).toContainText('Write the report of the week');
  await expect(proposal).toContainText('/Users/me/Work/shop');
  await expect(proposal).toContainText('Every Monday at 09:00');
  await expect(proposal).toContainText('./scripts/ready.sh');
  await expect(proposal).toContainText('A file this check names can still change after you accept');
  await page.keyboard.press('y');
  await page.waitForTimeout(300);
  expect(calls).toHaveLength(1);
  await detail(page).getByRole('button', { name: 'Accept', exact: true }).click();
  await expect.poll(() => calls).toEqual(['/api/routines/r-1/run', '/api/routines/r-2/accept']);
});

test('finished work reads without opening the session: its last words in full, what it made, its newest picture', async ({
  page,
}) => {
  // The rule that raises it is the server's own test's: the page's answers are the test's own.
  const now = Date.now();
  const finished: InboxResponse['notifications'][number] = {
    id: 'finished-one',
    kind: 'work-finished',
    title: 'Fix the cart finished, 34 min',
    body: 'The total is right again.\n1 picture, PR #12',
    severity: 'info',
    about: {
      type: 'session',
      id: SESSIONS.cart.id,
      label: 'Fix the cart',
      path: `/s/${SESSIONS.cart.id}`,
    },
    sessionId: SESSIONS.cart.id,
    from: 'vitrine',
    fromSession: null,
    count: 1,
    createdAt: now,
    latestAt: now,
    readAt: null,
  };
  await page.route(/\/api\/inbox$/, (route) =>
    route.fulfill({
      json: { notifications: [finished], unread: 1, now } satisfies InboxResponse,
    }),
  );
  await page.route(/\/api\/hosted-sessions$/, async (route) => {
    const one: HostedSession = {
      id: 'h-cart',
      title: 'Fix the cart',
      cwd: '/Users/me/Work/shop',
      claudeSessionId: SESSIONS.cart.id,
      backing: 'terminal',
      state: 'sleeping',
      position: 0,
      origin: 'new',
      originRef: null,
      pid: null,
      exitCode: null,
      cols: 80,
      rows: 24,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      exitedAt: now,
      lastAttachedAt: null,
      status: null,
      waitingFor: null,
      viewers: 0,
      project: null,
    };
    await changeAnswer<HostedSessionsResponse>(route, (list) => ({
      ...list,
      sessions: [one, ...list.sessions],
    }));
  });
  await page.route('**/api/hosted-sessions/h-cart/replies', (route) =>
    route.fulfill({
      json: {
        id: 'h-cart',
        claudeSessionId: SESSIONS.cart.id,
        replies: [
          { id: 'm2', at: now + 60_000, text: 'Written since.', prompt: null },
          {
            id: 'm1',
            at: now - 60_000,
            text: 'Result: The total is right again.\n\nThe coupon was taken off **twice**.',
            prompt: null,
          },
        ],
        more: false,
      },
    }),
  );
  await page.goto('/inbox');
  await expect(row(page, 'Fix the cart finished, 34 min')).toContainText(
    'The total is right again.',
  );
  const words = detail(page).locator('[data-inbox-reply]');
  await expect(words).toContainText('The coupon was taken off twice.');
  await expect(words).not.toContainText('Written since');
  await expect(detail(page)).toContainText('Made: 1 picture, PR #12');
  await expect(detail(page).locator('[data-inbox-picture] img')).toBeVisible();
  // Shown on arrival, it is read once the person comes to it.
  await expect(row(page, 'Fix the cart finished, 34 min')).toHaveAttribute('data-unread', '');
});

test('a kind kept quiet: from the menu, new ones arrive read and a warning still counts; Settings has the three choices', async ({
  page,
  request,
}) => {
  await empty(request);
  await send(request, { title: 'Deployed the docs', kind: 'done', key: 'docs' });
  await page.goto('/inbox');
  await expect(badge(page)).toHaveText('Unread in Inbox: 1');
  await row(page, 'Deployed the docs')
    .getByRole('button', { name: /: more$/ })
    .click();
  await page.getByRole('menuitem', { name: 'Keep “Done” quiet' }).click();
  await expect(page.getByText('Kept “Done” quiet')).toBeVisible();
  await send(request, { title: 'Deployed the shop', kind: 'done', key: 'shop' });
  await expect(row(page, 'Deployed the shop')).toBeVisible();
  await expect(row(page, 'Deployed the shop')).not.toHaveAttribute('data-unread', '');
  await expect(badge(page)).toHaveText('Unread in Inbox: 1');
  await send(request, { title: 'The deploy failed', kind: 'done', severity: 'warning' });
  await expect(badge(page)).toHaveText('Unread in Inbox: 2');

  await page.goto('/settings?group=inbox');
  const kind = page.getByRole('radiogroup', { name: 'Done', exact: true });
  await expect(kind.getByRole('radio', { name: 'Quiet' })).toBeChecked();
  await kind.getByRole('radio', { name: 'Off' }).click();
  await expect(kind.getByRole('radio', { name: 'Off' })).toBeChecked();
  // In one list at most.
  await expect
    .poll(async () => {
      const { settings } = await (await request.get('/api/settings')).json();
      return [settings.inboxMuted.includes('done'), settings.inboxQuiet.includes('done')];
    })
    .toEqual([true, false]);
  await empty(request);
});

test('a dismissed notice is found again: by its words, in Dismissed, and brought back as it was', async ({
  page,
  request,
}) => {
  await empty(request);
  await send(request, { title: 'The mirror of the archive ended', kind: 'done', key: 'mirror' });
  await send(request, { title: 'The oven was cleaned', kind: 'done', key: 'oven' });
  await page.goto('/inbox');
  await expect(row(page, 'The mirror of the archive ended')).toHaveAttribute('data-unread', '');
  await row(page, 'The mirror of the archive ended').hover();
  await page.getByRole('button', { name: 'Dismiss: The mirror of the archive ended' }).click();
  await expect(row(page, 'The mirror of the archive ended')).toHaveCount(0);

  // The search reads dismissed ones too, and says which are; its words are in the address.
  await page.keyboard.press('/');
  const field = page.getByRole('searchbox', { name: 'Search the Inbox' });
  await expect(field).toBeFocused();
  await field.fill('archive mirror');
  await expect(row(page, 'The mirror of the archive ended')).toContainText('Dismissed');
  await expect(row(page, 'The oven was cleaned')).toHaveCount(0);
  await expect(page).toHaveURL(/q=archive/);
  // Enter goes to the lines; E brings the dismissed one back, unread as it was.
  await field.press('Enter');
  await expect(
    row(page, 'The mirror of the archive ended').locator('[data-inbox-row]'),
  ).toBeFocused();
  await page.keyboard.press('e');
  await expect(row(page, 'The mirror of the archive ended')).not.toContainText('Dismissed');
  await expect(row(page, 'The mirror of the archive ended')).toHaveAttribute('data-unread', '');
  await field.focus();
  await page.keyboard.press('Escape');
  await expect(field).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(page.locator('li[data-notification]')).toHaveCount(2);

  // The view of what was dismissed, its first action Bring back.
  await row(page, 'The oven was cleaned').hover();
  await page.getByRole('button', { name: 'Dismiss: The oven was cleaned' }).click();
  await page.getByRole('radio', { name: 'Dismissed' }).click();
  await expect(page).toHaveURL(/show=dismissed/);
  await row(page, 'The oven was cleaned').locator('[data-inbox-row]').click();
  await detail(page).getByRole('button', { name: 'Bring back' }).click();
  await expect(row(page, 'The oven was cleaned')).toHaveCount(0);
  await page.goto('/inbox');
  await expect(row(page, 'The oven was cleaned')).toBeVisible();
  await empty(request);
});

test('by session: a heading each, dismissed together with Undo; a muted session’s arrive read, its warnings do not; its row leads here', async ({
  page,
  request,
}) => {
  await empty(request);
  const cart = SESSIONS.cart.id;
  await send(request, { title: 'The backup ended', kind: 'done', key: 'backup' });
  await send(request, { title: 'Cart, step one', key: 'one', session: cart });
  await send(request, { title: 'Cart, step two', key: 'two', session: cart });
  await send(request, { title: 'Docs ready', key: 'docs', session: SESSIONS.search.id });

  await page.goto('/inbox');
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'By session', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/group=session/);
  // The newest first, those about no session last.
  const groups = page.getByRole('main').locator('[data-inbox-group]');
  await expect(groups).toHaveCount(3);
  await expect(groups.nth(1).locator('li[data-notification]')).toHaveCount(2);
  await expect(groups.nth(2).getByRole('heading', { level: 2 })).toContainText('Vitrine');
  await groups
    .nth(1)
    .getByRole('button', { name: /^Dismiss these/ })
    .click();
  await expect(groups).toHaveCount(2);
  await expect(page.getByText('Dismissed 2 notifications')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(groups).toHaveCount(3);

  // One session's alone, by its address; muted from there.
  await page.goto(`/inbox?session=${cart}`);
  await expect(page.locator('li[data-notification]')).toHaveCount(2);
  await expect(page.locator('[data-inbox-only]')).toContainText(SESSIONS.cart.name);
  // The mutes are in the menu, the detail's as the line's.
  await expect(detail(page).getByRole('button', { name: /^(Mute|Keep)/ })).toHaveCount(0);
  await detail(page)
    .getByRole('button', { name: /: more$/ })
    .click();
  await page.getByRole('menuitem', { name: 'Mute this session' }).click();
  await expect(page.getByText('Muted this session')).toBeVisible();
  const before = await badge(page).textContent();
  await send(request, { title: 'Cart, step three', key: 'three', session: cart });
  await expect(row(page, 'Cart, step three')).toBeVisible();
  await expect(row(page, 'Cart, step three')).not.toHaveAttribute('data-unread', '');
  await expect(badge(page)).toHaveText(before ?? '');
  await send(request, { title: 'The cart is on fire', kind: 'problem', session: cart });
  await expect(row(page, 'The cart is on fire')).toHaveAttribute('data-unread', '');
  await page.getByRole('button', { name: 'Show every session' }).click();
  await expect(page.locator('[data-inbox-only]')).toHaveCount(0);

  // Settings lists it by its title, with the way out.
  await page.goto('/settings?group=inbox');
  const muted = page.locator('[data-muted-sessions]');
  await expect(muted).toContainText(SESSIONS.cart.name);
  await muted.getByRole('button', { name: /^Count again/ }).click();
  await expect(muted).toHaveCount(0);
  await empty(request);
});
