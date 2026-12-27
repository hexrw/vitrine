// Groups inside a project on the Sessions list: a list without groups is the list as before; a
// group made from a row's menu and named in place, rows moved into it by the menu (mouse and
// keys) and by a drag onto its heading, which shows where the row goes; folded and unfolded by a
// click and by keys, saying what it holds; the arrows walking through it; removed, its rows back
// under the project, and Undo; the list at 390 px. A thread: a session's branches folded under it,
// and one of them in another group.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  SessionRemovalResponse,
} from '../../src/shared/types.ts';
import { hostedHeaders, startThread } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const TITLES = ['Group alpha: the cart', 'Group bravo: the search', 'Group charlie: the tax'];
const MORE = 'Group delta: the invoices';
const GROUP = 'Release';

const list = (page: Page) => page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
const row = (page: Page, title: string) =>
  list(page).locator('[data-session-row]', {
    has: page.locator('[data-row-title]', { hasText: title }),
  });
const group = (page: Page) =>
  list(page).locator('section[data-folder]', {
    has: page.getByRole('button', { name: new RegExp(`^${GROUP} ?, \\d+ sessions?`) }),
  });
const groupHeading = (page: Page) =>
  list(page).getByRole('button', { name: new RegExp(`^${GROUP} ?, \\d+ sessions?`) });

async function setup(page: Page, titles: readonly string[] = TITLES) {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const made: string[] = [];
  for (const title of titles) {
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title, cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    made.push(((await res.json()) as HostedSessionResponse).session.id);
  }
  return {
    ids: made,
    headers,
    cleanup: async () => {
      const body = (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse;
      for (const g of body.groups ?? []) {
        await page.request.delete(`/api/hosted-sessions/groups/${g.id}`, { headers });
      }
      for (const id of made) await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
    },
  };
}

test('groups inside a project: made, filled by menu and drag, folded, walked, removed', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const s = await setup(page);
  try {
    await page.goto('/sessions');
    const [alpha, bravo, charlie] = TITLES.map((t) => row(page, t));
    if (!alpha || !bravo || !charlie) throw new Error('three rows');
    await expect(charlie).toBeVisible({ timeout: 30_000 });
    // No group made: the rows sit right under their project, as before.
    await expect(list(page).locator('section[data-folder]')).toHaveCount(0);

    await test.step('a group made from a row’s menu, named in place', async () => {
      // Grouped by project, a row's menu has Move to group from the start, New group… in it.
      await alpha.click({ button: 'right' });
      // The menu grows in from its corner: hovered while it still does, the entry slides out from
      // under a still pointer and its submenu closes.
      await page
        .getByRole('menu')
        .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => {}));
      await page.getByRole('menuitem', { name: 'Move to group' }).hover();
      await page.getByRole('menuitem', { name: 'New group…' }).click();
      const name = list(page).getByRole('textbox', { name: 'Rename group' });
      await expect(name).toBeFocused();
      await expect(name).toHaveValue('New group');
      await name.fill(GROUP);
      await name.press('Enter');
      await expect(groupHeading(page)).toBeVisible();
      await expect(group(page).locator('[data-session-row]')).toHaveCount(1);
      await expect(group(page)).toContainText(TITLES[0] as string);
    });

    await test.step('a row moved by its menu, from the keys', async () => {
      await bravo.locator('[data-session-link]').focus();
      await page.keyboard.press('Shift+F10');
      await page.getByRole('menuitem', { name: 'Move to group' }).focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('menuitem', { name: GROUP, exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByText(`1 session moved to ${GROUP}`)).toBeVisible();
      await expect(group(page).locator('[data-session-row]')).toHaveCount(2);
    });

    await test.step('a row dragged onto the group’s heading, which shows where it goes', async () => {
      await charlie.hover();
      const handle = charlie.locator('[data-reorder-handle]');
      await expect(handle).toHaveAttribute('aria-label', /^Drag into a group: /);
      const from = await handle.boundingBox();
      const to = await groupHeading(page).boundingBox();
      if (!from || !to) throw new Error('no handle or heading');
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 8, { steps: 4 });
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
      await expect(list(page).locator('h3[data-drop="over"]')).toContainText(GROUP);
      await page.mouse.up();
      await expect(group(page).locator('[data-session-row]')).toHaveCount(3);
      await expect(list(page).locator('[data-drop]')).toHaveCount(0);
    });

    await test.step('folded and unfolded by a click, then by keys; folded, it says what it holds', async () => {
      await groupHeading(page).click();
      await expect(groupHeading(page)).toHaveAttribute('aria-expanded', 'false');
      await expect(group(page).locator('[data-session-row]')).toHaveCount(0);
      await expect(groupHeading(page)).toHaveAccessibleName(new RegExp(`^${GROUP} ?, 3 sessions`));
      await groupHeading(page).click();
      await expect(group(page).locator('[data-session-row]')).toHaveCount(3);
      // From the first row in it, ↑ reaches its heading; o folds it and o unfolds it.
      await group(page).locator('[data-session-link]').first().focus();
      await page.keyboard.press('ArrowUp');
      await expect(groupHeading(page)).toBeFocused();
      await page.keyboard.press('o');
      await expect(groupHeading(page)).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('o');
      await expect(groupHeading(page)).toHaveAttribute('aria-expanded', 'true');
      // ↓ from the heading walks into its rows.
      await page.keyboard.press('ArrowDown');
      await expect(group(page).locator('[data-session-link]').first()).toBeFocused();
    });

    await test.step('the list at 390 px: the group and its menu button show, nothing sideways', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(groupHeading(page)).toBeVisible();
      await expect(group(page).getByRole('button', { name: `Group ${GROUP}: more` })).toBeVisible();
      const sideways = await list(page).evaluate((nav) => nav.scrollWidth - nav.clientWidth);
      expect(sideways).toBe(0);
      await page.setViewportSize({ width: 1280, height: 720 });
    });

    await test.step('removed from its menu: its rows go back to the project; Undo puts it back', async () => {
      await group(page).hover();
      await group(page)
        .getByRole('button', { name: `Group ${GROUP}: more` })
        .click();
      await page.getByRole('menuitem', { name: /^Remove group/ }).click();
      await expect(list(page).locator('section[data-folder]')).toHaveCount(0);
      for (const r of [alpha, bravo, charlie]) await expect(r).toBeVisible();
      await page.getByRole('button', { name: 'Undo' }).click();
      await expect(group(page).locator('[data-session-row]')).toHaveCount(3);
    });
    expect(problems).toEqual([]);
  } finally {
    await s.cleanup();
  }
});

/** Drags a row by its handle onto another row, as a mouse does, a few frames between moves. */
async function dragOnto(page: Page, from: Locator, to: Locator) {
  await from.hover();
  const handle = from.locator('[data-reorder-handle]');
  const a = await handle.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('no handle or target');
  const frames = () =>
    page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 - 6, { steps: 3 });
  await frames();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await frames();
  await page.mouse.up();
}

test('by hand: a row dragged to a new place shows there at once and keeps it after a reload, in a group and out', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const s = await setup(page, [...TITLES, MORE]);
  const [a, b, c, d] = [...TITLES, MORE].map((t) => row(page, t));
  if (!a || !b || !c || !d) throw new Error('four rows');
  const shop = () => list(page).locator('section[data-group]').filter({ hasText: /^shop/ });
  /** The titles in a place, top to bottom: the project's rows in no group, or a group's. */
  const titles = (place: Locator) =>
    place
      .locator(':scope > ul [data-row-title], :scope > div > ul [data-row-title]')
      .allTextContents();
  try {
    await page.goto('/sessions');
    await expect(d).toBeVisible({ timeout: 30_000 });
    await list(page)
      .getByRole('button', { name: /^Group and order/ })
      .click();
    await page.getByRole('menuitemradio', { name: 'By hand' }).click();
    await page.keyboard.press('Escape');
    const before = await titles(shop());
    expect(before).toHaveLength(4);
    const [first, , , last] = before as [string, string, string, string];

    // The last row dragged onto the first: it takes the first place at once, the others move
    // down, while the server takes 3 s to answer, as a busy machine may.
    await page.route('**/api/hosted-sessions/order', async (route) => {
      await new Promise((done) => setTimeout(done, 3000));
      await route.continue();
    });
    const answered = page.waitForResponse((r) => r.url().endsWith('/api/hosted-sessions/order'));
    await dragOnto(page, row(page, last), row(page, first));
    const moved = [last, ...before.filter((t) => t !== last)];
    await expect.poll(() => titles(shop()), { timeout: 1500 }).toEqual(moved);
    await answered;
    await page.unroute('**/api/hosted-sessions/order');
    await expect.poll(() => titles(shop())).toEqual(moved);
    await page.reload();
    await expect.poll(() => titles(shop())).toEqual(moved);

    // With a group: rows reorder inside it, and outside it, each kept after a reload.
    const res = await page.request.post('/api/hosted-sessions/groups', {
      headers: s.headers,
      data: {
        projectKey: await shopKey(page),
        name: GROUP,
        sessions: [s.ids[0], s.ids[1]],
      },
    });
    expect(res.status()).toBe(201);
    await page.reload();
    await expect(group(page).locator('[data-session-row]')).toHaveCount(2, { timeout: 15_000 });
    const inGroup = await titles(group(page));
    const outside = await titles(shop());
    expect(inGroup).toHaveLength(2);
    expect(outside).toHaveLength(2);
    await dragOnto(page, row(page, inGroup[1] as string), row(page, inGroup[0] as string));
    await dragOnto(page, row(page, outside[1] as string), row(page, outside[0] as string));
    await expect.poll(() => titles(group(page))).toEqual([inGroup[1], inGroup[0]]);
    await expect.poll(() => titles(shop())).toEqual([outside[1], outside[0]]);
    await page.reload();
    await expect.poll(() => titles(group(page))).toEqual([inGroup[1], inGroup[0]]);
    await expect.poll(() => titles(shop())).toEqual([outside[1], outside[0]]);
    expect(problems).toEqual([]);
  } finally {
    await s.cleanup();
  }
});

test('a thread: branches fold under their session, by click and keys; in another group one says what it came from', async ({
  page,
}) => {
  const HEAD = 'Thread alpha the cart layout';
  const [WIDE, NARROW] = ['Thread bravo the wide one', 'Thread charlie the narrow one'];
  const groups = await setup(page, []);
  const thread = await startThread(page, 'e2e7b4ea', HEAD, [WIDE, NARROW]);
  const fold = (n: string) =>
    list(page).getByRole('button', { name: new RegExp(`^${n} of ${HEAD}`) });
  try {
    await page.goto('/sessions');
    await expect(row(page, HEAD)).toBeVisible({ timeout: 30_000 });

    await test.step('folded by default, counted; opened and folded by click and by keys', async () => {
      await expect(fold('2 branches')).toHaveAttribute('aria-expanded', 'false');
      await expect(row(page, WIDE)).toHaveCount(0);
      await fold('2 branches').click();
      await expect(fold('2 branches')).toHaveAttribute('aria-expanded', 'true');
      const inside = list(page).getByRole('list', { name: `2 branches of ${HEAD}` });
      const titles = inside.locator('[data-row-title]');
      await expect(titles).toHaveCount(2);
      // In the order they were made.
      await expect(titles.first()).toContainText(WIDE);
      await row(page, HEAD).locator('[data-session-link]').focus();
      await page.keyboard.press('ArrowDown');
      await expect(fold('2 branches')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(row(page, WIDE)).toHaveCount(0);
      await page.keyboard.press('Space');
      await expect(row(page, WIDE)).toBeVisible();
    });

    await test.step('the open session’s bar leads to the session it was branched from', async () => {
      await row(page, WIDE).locator('[data-session-link]').click();
      await expect(page).toHaveURL(new RegExp(`/sessions/${thread.branches[0]?.hosted}`));
      const bar = page.getByRole('toolbar', { name: 'Session bar' });
      // In its chat, a line between what was copied and its own messages names the original.
      await page.goto(`/sessions/${thread.branches[0]?.hosted}?pane=chat`);
      const line = page.locator('[data-chat-view] [data-branched-here]');
      await expect(line).toHaveText(`Branched here from ${HEAD}`);
      await expect(line.getByRole('link', { name: HEAD })).toHaveAttribute(
        'href',
        new RegExp(`/sessions/${thread.head.hosted}`),
      );
      const around = await line.evaluate((el) => {
        const row = el.closest('[data-chat-rows] > li');
        return [row?.textContent ?? '', row?.nextElementSibling?.textContent ?? ''];
      });
      expect(around[0]).toContain('Laid out.');
      expect(around[1]).toContain('Try another way');
      await bar.getByRole('button', { name: `Branched from ${HEAD}` }).click();
      // The other branch of the same session is one press away too.
      await expect(page.getByText('Also branched from it', { exact: true })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: NARROW })).toBeVisible();
      await page.getByRole('menuitem', { name: HEAD }).click();
      await expect(page).toHaveURL(new RegExp(`/sessions/${thread.head.hosted}`));
      await bar.getByRole('button', { name: '2 branches' }).click();
      await expect(page.getByRole('menuitem', { name: NARROW })).toBeVisible();
      await page.keyboard.press('Escape');
    });

    await test.step('a branch opened by its address has its marked row, its thread folded by hand', async () => {
      await page.goto('/sessions');
      // Opened by hand above, so one press folds it for good.
      await expect(fold('2 branches')).toHaveAttribute('aria-expanded', 'true');
      await fold('2 branches').click();
      await expect(row(page, WIDE)).toHaveCount(0);
      await page.goto(`/sessions/${thread.branches[0]?.hosted}`);
      await expect(fold('2 branches')).toHaveAttribute('aria-expanded', 'true');
      const link = row(page, WIDE).locator('[data-session-link]');
      await expect(link).toHaveAttribute('aria-current', 'page');
      await expect(link).toBeInViewport();
      // Folded while it is open, it stays folded.
      await fold('2 branches').click();
      await expect(fold('2 branches')).toHaveAttribute('aria-expanded', 'false');
    });

    await test.step('a branch in another group stays there and says what it came from', async () => {
      const res = await page.request.post('/api/hosted-sessions/groups', {
        headers: groups.headers,
        data: {
          projectKey: await shopKey(page),
          name: GROUP,
          sessions: [thread.branches[1]?.hosted],
        },
      });
      expect(res.status()).toBe(201);
      await page.reload();
      await expect(group(page).locator('[data-session-row]')).toHaveCount(1, { timeout: 15_000 });
      await expect(group(page).getByText(`branch of ${HEAD}`)).toBeVisible();
      await expect(fold('1 branch')).toBeVisible();
    });
  } finally {
    await thread.cleanup();
    await groups.cleanup();
  }
});

test('Branch: from the row’s menu the copy opens under its session; from a message it ends there', async ({
  page,
}) => {
  const HEAD = 'Thread delta the checkout';
  const thread = await startThread(page, 'e2e7b4ed', HEAD, []);
  const dialog = page.locator('[data-branch-dialog]');
  const inside = (count: string) =>
    list(page).getByRole('list', { name: `${count} of ${HEAD}`, exact: true });
  const original = new RegExp(`/sessions/${thread.head.hosted}`);
  try {
    await page.goto('/sessions');
    await expect(row(page, HEAD)).toBeVisible({ timeout: 30_000 });

    await test.step('the dialog names the copy; the new row is under its session, open', async () => {
      await row(page, HEAD).locator('[data-session-link]').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Branch', exact: true }).click();
      await expect(dialog.getByLabel('Name')).toHaveValue(`${HEAD} (branch)`);
      await expect(dialog).toContainText('Files are not copied');
      await dialog.getByLabel('First prompt (optional)').fill('Try one column');
      await dialog.getByRole('button', { name: 'Branch', exact: true }).click();
      await expect(dialog).toHaveCount(0, { timeout: 30_000 });
      await expect(page).not.toHaveURL(original);
      const link = inside('1 branch').locator('[data-session-link]');
      await expect(link).toHaveCount(1);
      await expect(link).toContainText(`${HEAD} (branch)`);
      await expect(link).toHaveAttribute('aria-current', 'page');
      // The toast leads back to the original.
      await expect(page.getByText(`Branched from “${HEAD}”`)).toBeVisible();
      await page.getByRole('button', { name: 'Open original' }).click();
      await expect(page).toHaveURL(original);
    });

    await test.step('a message’s menu, by the key and by its button: the copy ends at the message', async () => {
      await page.goto(`/sessions/${thread.head.hosted}?pane=chat`);
      const asked = page.locator('[data-chat-view] article', { hasText: 'Lay out the cart' });
      await expect(asked).toBeVisible({ timeout: 30_000 });
      await expect(
        page.locator('[data-chat-view] article', { hasText: 'Laid out.' }),
      ).toBeVisible();
      await asked.focus();
      await page.keyboard.press('Shift+F10');
      await expect(page.getByRole('menuitem', { name: 'Branch from here' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(asked).toBeFocused();
      await asked.hover();
      await asked.getByRole('button', { name: 'Lay out the cart: more' }).click();
      await page.getByRole('menuitem', { name: 'Branch from here' }).click();
      await expect(dialog.locator('[data-branch-end]')).toHaveText('Up to: Lay out the cart');
      // Escape gives the focus back to the message the menu was opened on.
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.closest('article')?.textContent))
        .toContain('Lay out the cart');
      await asked.hover();
      await asked.getByRole('button', { name: 'Lay out the cart: more' }).click();
      await page.getByRole('menuitem', { name: 'Branch from here' }).click();
      await expect(dialog.locator('[data-branch-cost]')).toBeVisible();
      await dialog.getByLabel('Name').fill('Another layout');
      await dialog.getByRole('button', { name: 'Branch', exact: true }).click();
      await expect(dialog).toHaveCount(0, { timeout: 30_000 });
      await expect(page).not.toHaveURL(original);
      await expect(inside('2 branches')).toContainText('Another layout');
      await page.goto(`${new URL(page.url()).pathname}?pane=chat`);
      await expect(asked).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-chat-view] article', { hasText: 'Laid out.' })).toHaveCount(
        0,
      );
    });
  } finally {
    await thread.cleanup();
  }
});

test('Ask: a side panel answers from a copy, is stopped, and keeps what was asked before', async ({
  page,
}) => {
  const HEAD = 'Asked about the checkout';
  const thread = await startThread(page, 'e2e7a5c1', HEAD, []);
  const panel = page.locator('[data-ask-panel]');
  const open = async () => {
    await row(page, HEAD).locator('[data-session-link]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Ask', exact: true }).click();
    await expect(panel.getByRole('heading', { name: `Ask “${HEAD}”` })).toBeVisible();
  };
  const question = panel.getByLabel('Question');
  const send = panel.getByRole('button', { name: 'Ask', exact: true });
  try {
    await page.goto('/sessions');
    await expect(row(page, HEAD)).toBeVisible({ timeout: 30_000 });

    await test.step('the answer is rendered, with its cost; the session stays as it was', async () => {
      await open();
      await expect(panel).toContainText('nothing is written to it');
      await expect(panel).toContainText('At most $1.00.');
      await expect(question).toBeFocused();
      await expect(send).toBeDisabled();
      await question.fill('What is left to do?');
      await send.click();
      const answer = panel.locator('[data-ask="answered"]');
      await expect(answer.locator('strong')).toHaveText('discount', { timeout: 15_000 });
      await expect(answer.locator('[data-ask-spent]')).toContainText(
        '$0.02 at list price · read from its prompt cache',
      );
      await expect(answer.getByRole('button', { name: 'Copy' })).toBeVisible();
      await expect(question).toHaveValue('');
    });

    await test.step('one that runs shows its seconds and Stop, also in a panel opened again', async () => {
      await question.fill('Think slowly');
      await question.press('ControlOrMeta+Enter');
      const running = panel.locator('[data-ask="running"]');
      await expect(running).toContainText(/Answering… \d+ s/);
      await expect(send).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await open();
      await running.getByRole('button', { name: 'Stop' }).click();
      await expect(panel.locator('[data-ask="stopped"]')).toContainText('Stopped before', {
        timeout: 15_000,
      });
    });

    await test.step('the one before it is below, closed, and opens', async () => {
      const before = panel.getByRole('region', { name: 'Asked before' });
      await expect(before.locator('strong')).toHaveCount(0);
      await before.getByRole('button', { name: /What is left to do\?/ }).click();
      await expect(before.locator('strong')).toHaveText('discount');
    });
  } finally {
    await thread.cleanup();
  }
});

test('Rewind to before this: the prompt comes back to the box, and the conversation before is kept', async ({
  page,
}) => {
  const HEAD = 'Thread epsilon the checkout';
  const thread = await startThread(page, 'e2e7b4ef', HEAD, ['The second way']);
  const second = thread.branches[0];
  if (!second) throw new Error('no branch made');
  const ask = page.locator('[data-rewind-dialog="rewind"]');
  const message = (text: string) => page.locator('[data-chat-view] article', { hasText: text });
  try {
    await page.goto(`/sessions/${second.hosted}?pane=chat`);
    const asked = message('Try another way');
    await expect(asked).toBeVisible({ timeout: 30_000 });
    await expect(message('Trying.')).toBeVisible();

    await test.step('it asks once more, with Cancel in focus, and Cancel changes nothing', async () => {
      await asked.hover();
      await asked.getByRole('button', { name: 'Try another way: more' }).click();
      await page.getByRole('menuitem', { name: 'Rewind to before this' }).click();
      await expect(ask).toContainText('just before “Try another way”');
      await expect(ask).toContainText('files are not changed');
      await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(ask).toHaveCount(0);
      await expect(message('Trying.')).toBeVisible();
    });

    await test.step('the session goes on from before it, the prompt in the box', async () => {
      await asked.hover();
      await asked.getByRole('button', { name: 'Try another way: more' }).click();
      await page.getByRole('menuitem', { name: 'Rewind to before this' }).click();
      await ask.getByRole('button', { name: 'Rewind', exact: true }).click();
      await expect(ask).toHaveCount(0, { timeout: 30_000 });
      await expect(page).toHaveURL(new RegExp(`/sessions/${second.hosted}`));
      await expect(message('Trying.')).toHaveCount(0, { timeout: 30_000 });
      await expect(message('Laid out.')).toBeVisible();
      const box = page.locator('[data-chat-view]').getByRole('textbox', { name: 'Message Claude' });
      await expect(box).toHaveValue('Try another way');
    });

    await test.step('the conversation before folds under the thread and says where it went on', async () => {
      const under = list(page).getByRole('list', {
        name: `1 branch, 1 before rewind of ${HEAD}`,
        exact: true,
      });
      const kept = under.locator('[data-before-rewind]');
      await expect(kept).toContainText('before rewind');
      await kept.getByRole('link').click();
      await expect(page).toHaveURL(new RegExp(`/s/${second.claude}`));
      await expect(page.locator('[data-rewound-to]')).toContainText('continued in');
    });

    await test.step('removed for good, it takes the conversation before with it, said first', async () => {
      const headers = await hostedHeaders(page);
      const post = (path: string, data: object = {}) =>
        page.request.post(`/api/hosted-sessions${path}`, { headers, data });
      expect((await post(`/${second.hosted}/stop`)).ok()).toBe(true);
      expect((await post('/archive', { ids: [second.hosted], archived: true })).ok()).toBe(true);
      // Both can go once the board has seen them end.
      const going = async () => {
        const res = await post('/remove-preview', { ids: [second.hosted] });
        return ((await res.json()) as SessionRemovalResponse).before?.map((s) => s.id) ?? [];
      };
      await expect.poll(going, { timeout: 30_000 }).toEqual([second.claude]);
      await page.goto('/sessions');
      await list(page)
        .getByRole('button', { name: /^Archived, \d+$/ })
        .click();
      await row(page, 'The second way').click({ button: 'right' });
      await page.getByRole('menuitem', { name: /^Delete its records for good…/ }).click();
      const dialog = page.locator('[data-remove-for-good]');
      const too = dialog.getByRole('checkbox', {
        name: 'Remove the conversation before its rewind too',
      });
      await expect(too).toBeChecked();
      await expect(dialog.locator('[data-before] li')).toHaveCount(1);
      await dialog.getByRole('button', { name: 'Remove for good' }).click();
      await expect(dialog).toHaveCount(0);
      expect((await page.request.get(`/api/sessions/${second.claude}`)).status()).toBe(404);
    });
  } finally {
    await thread.cleanup();
  }
});

test('Restore files: says what it does, types /rewind and shows the terminal', async ({ page }) => {
  const thread = await startThread(page, 'e2e7b4f0', 'Thread zeta the checkout', []);
  try {
    await page.goto(`/sessions/${thread.head.hosted}?pane=chat`);
    const asked = page.locator('[data-chat-view] article', { hasText: 'Lay out the cart' });
    await expect(asked).toBeVisible({ timeout: 30_000 });
    await asked.hover();
    await asked.getByRole('button', { name: 'Lay out the cart: more' }).click();
    await page.getByRole('menuitem', { name: 'Restore files…' }).click();
    const ask = page.locator('[data-rewind-dialog="restore"]');
    await expect(ask).toContainText('Vitrine does not change files itself');
    await ask.getByRole('button', { name: 'Open the menu' }).click();
    await expect(ask).toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator('[data-terminal]')).toBeVisible();
    await expect(page.locator('[data-chat-view]')).toBeHidden();
  } finally {
    await thread.cleanup();
  }
});

/** The shop project's key on the list. */
async function shopKey(page: Page): Promise<string> {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop');
  if (!shop) throw new Error('no shop');
  return `p:${shop.id}`;
}
