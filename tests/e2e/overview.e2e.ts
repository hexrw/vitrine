// A session's Overview, the first of its three views (docs/web.md, "A session's three views"),
// against the seeded store (seed.ts, fixture.ts): the answer block of the cart session (summary,
// the verdict, its pull request, the newest video beside it), its story in time order, an entry
// of the index shown in the story's place and back, and no views switch for a session Vitrine
// does not host. Then a session Vitrine runs: Overview, Chat and Terminal in one switch, by keys.
// Then answering and acting on the page (the checkout session, waiting on a dialog of Claude
// Code's): questions answered in the answer block by click and by keyboard and gone from To do,
// the dialog's one line on why only its terminal answers it, an action item marked done there and
// reopened from its menu in the Work list. The items these add are closed again at the end.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  RecordResponse,
} from '../../src/shared/types.ts';
import {
  CART_GOAL,
  CART_ITEMS,
  HUMAN_ACTION,
  OPEN_QUESTION,
  PULL_REQUESTS,
  SESSIONS,
} from './fixture.ts';
import { startThread } from './hosted.ts';
import { resetState } from './reset.ts';
import { todoLine } from './todo-frame.ts';

test.beforeAll(resetState);

const index = (page: Page) => page.getByRole('tablist', { name: 'On this page' });
const entry = (page: Page, name: string) =>
  index(page).getByRole('tab', { name: new RegExp(`^${name}`) });
const views = (page: Page) => page.getByRole('radiogroup', { name: 'Overview, chat or terminal' });

test('the Overview: the answer block, the story in time order, the index, no views when not hosted', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SESSIONS.cart.name);
  const main = page.getByRole('main');

  // The claim with its proof beside it, then the pull request as a line; the evidence as tiles.
  const line = main.locator('[data-answer-line]');
  await expect(line.locator('[data-answer-verdict]')).toContainText('Verified:');
  await expect(line.locator('[data-answer-verdict]')).toContainText('1 ran, 1 seen');
  await expect(line).toContainText(`#${PULL_REQUESTS.cart.number}`);
  // What the session is for, over its summary, and how much of it is met, both on the first
  // screen; the summary's points are a list, without the pull request's address at its end.
  await page.setViewportSize({ width: 1440, height: 900 });
  const goal = main.locator('[data-answer-goal]');
  await expect(goal).toContainText(CART_GOAL);
  const met = line.getByRole('button', { name: '1 of 2 criteria met', exact: true });
  for (const part of [goal, met]) expect((await part.boundingBox())?.y).toBeLessThan(420);
  const told = main.locator('[data-answer-summary]');
  await expect(told.getByRole('listitem')).toHaveCount(3);
  await expect(told).not.toContainText('Pull request:');
  // Each criterion says whether it is met: one of the two is.
  await expect(line.locator('[data-answer-criterion]')).toHaveCount(2);
  await expect(line.locator('[data-answer-criterion="met"]')).toHaveCount(1);
  // Groups on the frame's grey: the answer is one, with 12 px corners, and its rows are 40 px.
  const ground = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(ground).not.toBe(await line.evaluate((el) => getComputedStyle(el).backgroundColor));
  await expect(line).toHaveCSS('border-top-left-radius', '12px');
  const pull = line.locator('[data-answer-work] > div').first();
  expect((await pull.boundingBox())?.height).toBe(40);
  // One column of 820 px at most, and the index above it: this pane has under 1,100 px.
  const column = await main.locator('section[aria-labelledby="overview-title"]').boundingBox();
  expect(column?.width ?? 999).toBeLessThanOrEqual(820);
  await expect(main.locator('[data-overview-index]')).toHaveAttribute(
    'data-overview-index',
    'above',
  );
  const hero = main.locator('[data-hero-proof]');
  await expect(hero.locator('[data-kind="video"]')).toBeVisible();
  await expect(hero).toContainText(CART_ITEMS.video);
  // As many columns as there are tiles, from two to four: no column stands empty.
  const tiles = await hero.locator(':scope > *').count();
  const columns = await hero.evaluate(
    (el) => getComputedStyle(el).gridTemplateColumns.split(' ').length,
  );
  expect(columns).toBe(Math.min(4, Math.max(2, tiles)));

  // The header: Pin and one menu, which has the resume command.
  const header = page.locator('header[data-app-header]');
  await expect(header.getByRole('button', { name: /^Copy resume/ })).toHaveCount(0);
  await header.getByRole('button', { name: 'More for this session' }).click();
  await expect(page.getByRole('menuitem', { name: 'Copy resume command' })).toBeVisible();
  await page.keyboard.press('Escape');

  // The story is the default: its steps in time order, the goal and the owner's word among them.
  await expect(entry(page, 'Story')).toHaveAttribute('aria-selected', 'true');
  // The chosen entry is a filled row of 32 px, as in a sidebar, with no bar at its edge.
  await expect(entry(page, 'Story')).toHaveCSS('border-top-left-radius', '8px');
  expect((await entry(page, 'Story').boundingBox())?.height).toBe(32);
  await expect(entry(page, 'Story')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const story = main.locator('[data-story]');
  await expect(story).toBeVisible();
  const times = await story
    .locator('li[data-story-step] time')
    .evaluateAll((els) => els.map((el) => Date.parse(el.getAttribute('datetime') ?? '')));
  expect(times.length).toBeGreaterThan(2);
  expect(times).toEqual([...times].sort((a, b) => a - b));
  await expect(story.locator('[data-story-step="goal"]')).toContainText(
    `Set the goal: ${CART_GOAL}`,
  );
  await expect(
    story.locator('[data-story-step="owner"]').filter({ hasText: HUMAN_ACTION }),
  ).toHaveCount(1);
  await expect(story.locator('[data-story-step="check"]').first()).toBeVisible();
  // Each day has its heading, and a step's time is one line without the day.
  const days = await story.locator('[data-story-day]').count();
  await expect(story.getByRole('heading', { level: 2 })).toHaveCount(days);
  expect(
    await story
      .locator('li[data-story-step] time')
      .evaluateAll((els) => els.every((el) => el.getBoundingClientRect().height < 24)),
  ).toBe(true);
  // What it published is named once, under its picture.
  const published = story
    .locator('[data-story-step="item"]')
    .filter({ has: page.locator('figure') });
  for (const text of await published.locator('p').first().allTextContents()) {
    expect(text).not.toContain(': ');
  }

  // An entry of the index shows its block in the story's place; Story brings the story back.
  const verified = main.getByRole('region', { name: 'Verified', exact: true });
  await expect(verified).toHaveCount(0);
  await entry(page, 'Verified').click();
  await expect(verified).toBeVisible();
  await expect(verified.getByRole('button', { name: /^Verified/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(story).toHaveCount(0);
  await expect(page).toHaveURL(/#verified/);
  // One number per entry, nothing cut: the rest is the entry's tooltip.
  await page.setViewportSize({ width: 1440, height: 900 });
  const cut = await main
    .locator('[data-overview-index] [data-entry] span')
    .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).length);
  expect(cut).toBe(0);
  // By keys too: the index is a tab list, the arrows move through it.
  await entry(page, 'Verified').focus();
  await page.keyboard.press('Home');
  await expect(entry(page, 'Story')).toHaveAttribute('aria-selected', 'true');
  await expect(story).toBeVisible();
  await expect(verified).toHaveCount(0);

  // The criteria and the goal lead to their row, open.
  const criteria = main.getByRole('region', { name: 'Goal and acceptance criteria', exact: true });
  for (const link of [met, goal.getByRole('button')]) {
    await entry(page, 'Story').click();
    await expect(criteria).toHaveCount(0);
    await link.click();
    await expect(entry(page, 'Work')).toHaveAttribute('aria-selected', 'true');
    await expect(
      criteria.getByRole('button', { name: /^Goal and acceptance criteria/ }),
    ).toHaveAttribute('aria-expanded', 'true');
  }

  // A link to a row picks the entry that holds it.
  await page.goto(`/s/${SESSIONS.cart.id}#changes`);
  await expect(entry(page, 'Changes')).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByRole('region', { name: 'Changes', exact: true })).toBeVisible();

  // Vitrine does not host the cart session: only the Overview, no views switch, no dead tabs.
  await expect(main.locator('[data-pane-switch]')).toHaveCount(0);
  await expect(views(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a hosted session: Overview, Chat and Terminal in one switch, by keys', async ({ page }) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  try {
    const claudeId = async () =>
      (
        (await (
          await page.request.get('/api/hosted-sessions', { headers })
        ).json()) as HostedSessionsResponse
      ).sessions.find((s) => s.id === session.id)?.claudeSessionId ?? null;
    await expect.poll(claudeId).not.toBeNull();
    const sid = (await claudeId()) ?? '';
    await expect
      .poll(async () => (await page.request.get(`/api/sessions/${sid}`)).status())
      .toBe(200);

    // Its page is the Overview, chosen in the switch beside its title.
    await page.goto(`/s/${sid}`);
    const switcher = views(page);
    await expect(switcher.getByRole('radio', { name: 'Overview' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(switcher.getByRole('radio')).toHaveText(['Overview', 'Chat', 'Terminal']);
    // Hosted, its terminal is the switch's Terminal: no Terminal section on the page.
    await expect(page.getByRole('region', { name: 'Terminal', exact: true })).toHaveCount(0);

    // T opens the view this browser showed last (the seeded default: the terminal).
    await page.keyboard.press('t');
    await expect(page).toHaveURL(new RegExp(`/sessions/${session.id}$`));
    const bar = views(page);
    await expect(bar.getByRole('radio', { name: 'Terminal' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // The terminal takes the focus once, as it attaches: the keys below come after that.
    await expect(page.locator('[data-terminal] .xterm-helper-textarea')).toBeFocused();
    // The arrows of the session's bar, a toolbar (Home is its first button), then Space:
    // Overview, back on its page.
    await bar.getByRole('radio', { name: 'Terminal' }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(bar.getByRole('radio', { name: 'Chat' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(bar.getByRole('radio', { name: 'Overview' })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page).toHaveURL(new RegExp(`/s/${sid}$`));

    // From the Overview, Chat: the Sessions page in that view. The address changes before the
    // route's loader and cross-fade let the Overview replace the Sessions page, whose bar has the
    // same name: wait for the Overview's own switch, the one where Overview is chosen.
    const overview = views(page).getByRole('radio', { name: 'Overview' });
    await expect(overview).toHaveAttribute('aria-checked', 'true');
    await overview.focus();
    await page.keyboard.press('ArrowRight');
    await expect(views(page).getByRole('radio', { name: 'Chat' })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page).toHaveURL(new RegExp(`/sessions/${session.id}$`));
    await expect(views(page).getByRole('radio', { name: 'Chat' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // The switch has one form and one place: nothing moves under the pointer between the views.
    const place = () =>
      page.locator('[data-pane-switch]').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), width: Math.round(r.width) };
      });
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/sessions/${session.id}`);
      await expect(views(page).getByRole('radio', { name: 'Chat' })).toBeVisible();
      const inPane = await place();
      await page.goto(`/s/${sid}`);
      await expect(overview).toHaveAttribute('aria-checked', 'true');
      await expect.poll(place).toEqual(inPane);
    }
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
});

/** The answer block's "Needs you": what the session asks of the owner, answered in place. */
const needs = (page: Page) => page.getByRole('main').getByRole('region', { name: /^Needs you/ });
/** An item's row on its session's page by its title, inside `scope`. */
const todoRow = (page: Page, scope: Locator, title: string) =>
  scope.locator('li[data-todo]').filter({ has: page.getByRole('heading', { name: title }) });

/** Adds a record to the checkout session through the API; its id. */
async function addRecord(page: Page, data: Record<string, unknown>): Promise<string> {
  const res = await page.request.post(`/api/sessions/${SESSIONS.checkout.id}/records`, { data });
  expect(res.status()).toBe(201);
  return ((await res.json()) as RecordResponse).record.id;
}

test('a thread: a session’s page lists its branches, a branch’s says what it was branched from', async ({
  page,
}) => {
  const HEAD = 'Page thread the cart layout';
  const BRANCH = 'Page thread the wide one';
  const thread = await startThread(page, 'e2e7b4eb', HEAD, [BRANCH]);
  try {
    await page.goto(`/s/${thread.head.claude}`);
    const line = page.locator('[data-thread-line]');
    await expect(line.getByRole('list', { name: 'Branches' })).toBeVisible({ timeout: 15_000 });
    await line.getByRole('link', { name: BRANCH }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${thread.branches[0]?.claude}`));
    await expect(line).toContainText(`Branched from ${HEAD}`);
    await line.getByRole('link', { name: HEAD }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${thread.head.claude}`));
  } finally {
    await thread.cleanup();
  }
});

test('the Overview answers its questions in place, by click and by keyboard, and To do follows', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const byClick = 'Show the gift message in the order email?';
  const byKey = 'Cap the gift message at 200 characters?';
  const ids = [
    await addRecord(page, {
      kind: 'question',
      text: byClick,
      options: ['In the email', 'Not in the email'],
    }),
    await addRecord(page, { kind: 'question', text: byKey, options: ['200', '500'] }),
  ];
  try {
    await page.goto(`/s/${SESSIONS.checkout.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(SESSIONS.checkout.name);
    const block = needs(page);
    const story = page.getByRole('main').locator('[data-story]');
    const step = (text: string) =>
      story.locator('[data-story-step="question"]').filter({ hasText: text });

    // One answer box per question, in the answer block: the story's step has none, and its
    // Answer above moves focus to the block's field.
    await expect(step(byKey)).toBeVisible();
    await expect(story.locator('[data-answer-box]')).toHaveCount(0);
    await expect(todoRow(page, block, byKey).locator('[data-answer-box]')).toHaveCount(1);
    await step(byKey).getByRole('button', { name: 'Answer above' }).click();
    await expect(todoRow(page, block, byKey).getByRole('textbox')).toBeFocused();

    // Claude Code's own dialog, on a session Vitrine does not run: its options as plain words and
    // the one line saying why only its terminal answers it; no box to type in.
    const dialog = block.locator('[data-dialog-box]');
    await expect(dialog).toContainText(OPEN_QUESTION);
    await expect(dialog).toContainText(
      'Vitrine does not run this session here: answer it in its own terminal.',
    );
    await expect(dialog).toContainText('Remove it');
    await expect(dialog.getByRole('textbox')).toHaveCount(0);
    // A line between what Claude Code asks and the first of the session's own questions; the
    // filled button of a question is its answer's, never Mark answered.
    const questions = block.getByRole('list', { name: 'Open questions' });
    await expect(questions).toHaveCSS('border-top-width', '1px');
    await expect(
      todoRow(page, block, byClick).getByRole('button', { name: 'Mark answered' }),
    ).toHaveAttribute('data-variant', 'outline');

    // By click: the option fills the field, the button sends it; the row leaves the block.
    const clicked = todoRow(page, block, byClick);
    await clicked.getByRole('button', { name: 'In the email', exact: true }).click();
    await expect(clicked.getByRole('textbox')).toHaveValue('In the email');
    await clicked.getByRole('button', { name: /^Send with the next prompt/ }).click();
    await expect(clicked).toHaveCount(0);

    // By keyboard: Enter on an option fills the field and moves there; Enter sends it.
    const keyed = todoRow(page, block, byKey);
    await keyed.getByRole('button', { name: '200', exact: true }).focus();
    await page.keyboard.press('Enter');
    const field = keyed.getByRole('textbox');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('200');
    await page.keyboard.press('Enter');
    await expect(keyed).toHaveCount(0);

    // Answered there: both wait for the next prompt, and the story's steps say the answers.
    await expect(page.locator('[data-waiting-answers]')).toContainText(
      /answers waiting to be sent with the next prompt/,
    );
    await expect(step(byClick)).toContainText('In the email');
    await expect(step(byKey)).toContainText('200');
    await expect(step(byKey).getByRole('button', { name: 'Answer above' })).toHaveCount(0);

    // Gone from To do's open list.
    await page.goto('/todo');
    await expect(page.getByRole('heading', { level: 1, name: 'To do' })).toBeVisible();
    await expect(todoLine(page, OPEN_QUESTION)).toBeVisible();
    await expect(todoLine(page, byClick)).toHaveCount(0);
    await expect(todoLine(page, byKey)).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    // Withdrawn (open again), then dropped: To do's counts in later specs stay as seeded.
    for (const id of ids) {
      await page.request.delete(`/api/hosted-sessions/answers/${id}`, { headers });
    }
    await page.request.post('/api/todo/close', { data: { ids, state: 'dropped' } });
  }
});

test('the Overview marks an action item done in place; the Work list reopens it from its menu', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const title = 'Ask design for the gift message font';
  const id = await addRecord(page, {
    kind: 'action',
    text: title,
    actionKind: 'message',
    where: 'https://example.com/shop/pull/12',
  });
  try {
    await page.goto(`/s/${SESSIONS.checkout.id}`);
    const block = needs(page);
    const row = todoRow(page, block, title);
    await expect(row).toBeVisible();
    const menu = page.getByRole('menu');

    // Its "more" button: the link to open and the text to copy are in its menu, as on To do.
    await row.getByRole('button', { name: `${title}: more` }).click();
    await expect(menu).toHaveAccessibleName(`Actions for ${title}`);
    await expect(menu.getByRole('menuitem', { name: 'Open the link' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Copy the text' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Open the session page' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // Mark done: it leaves the answer block.
    await row.getByRole('button', { name: 'Mark done' }).click();
    await expect(row).toHaveCount(0);

    // The Work list holds it, done; a right-click on it offers Reopen, which brings it back.
    await page
      .getByRole('tablist', { name: 'On this page' })
      .getByRole('tab', { name: /^Work/ })
      .click();
    const actions = page
      .getByRole('main')
      .getByRole('region', { name: 'Action items', exact: true });
    const toggle = actions.getByRole('button', { name: /^Action items/ }).first();
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    const record = actions.locator(`[data-record="${id}"]`);
    await expect(record).toContainText('done');
    await record.click({ button: 'right' });
    await expect(menu).toHaveAccessibleName(`Actions for ${title}`);
    await menu.getByRole('menuitem', { name: 'Reopen' }).click();
    await expect(todoRow(page, needs(page), title)).toBeVisible();
    await expect(record.getByRole('button', { name: 'Mark done' })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await page.request.post('/api/todo/close', { data: { ids: [id], state: 'dropped' } });
  }
});
