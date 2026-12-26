// A session's question with its supporting material (docs/questions.md), asked with
// `vitrine question` and its flags as a session's Bash tool runs it: on To do and in the chat the
// card shows the description (folded when long), a picture that enlarges and closes with Escape, a
// Mermaid diagram, a table, the default meanwhile, and per option a tooltip (by hover and by
// focus) and an explanation with its own picture. Answered by mouse, by keys (options only) and
// with several picks; at 390 px nothing scrolls sideways. It uses the launch-notes session that
// project-sections.e2e.ts makes, so the board gains no session, and answers every question it asks.
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Locator, type Page, test } from '@playwright/test';
import type { ProjectsResponse, TodoResponse } from '../../src/shared/types.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

/** Picks an entry of the session page's index beside the story (Overview), by its name. */
const showEntry = (page: Page, name: string) =>
  page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click();

const SESSION = 'e2e00000-0000-4000-8000-0000005ec710';
const FOLDER = 'launch-notes';
/** The session is not one Vitrine runs: the answer goes with its next prompt. */
const SEND = /^Send with the next prompt/;
const encode = (cwd: string) => cwd.replace(/[^A-Za-z0-9-]/g, '-');

const DETAIL = [
  'Wide screens leave the **right side** empty, and the total scrolls away with long carts.',
  'Both places are drawn below: the cart as it is today, and the flow the total follows.',
  'The table lists the widths each layout was checked at. Pick one; the session keeps the',
  'total under the items until you answer, which is how it ships today and needs no change.',
  'Moving it is a small change in one component, with its tests.',
].join(' ');

/** `vitrine <args>` as the session's Bash tool runs it, in its folder, on the e2e store. */
async function session(page: Page) {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  const folder = join(root, 'work', FOLDER);
  mkdirSync(join(folder, 'shots'), { recursive: true });
  copyFileSync(
    join(process.cwd(), 'web', 'public', 'icon-512.png'),
    join(folder, 'shots', 'cart.png'),
  );
  copyFileSync(
    join(process.cwd(), 'web', 'public', 'icon-192.png'),
    join(folder, 'shots', 'side.png'),
  );
  writeFileSync(join(folder, 'flow.mmd'), 'graph LR\n  Items --> Total\n  Total --> Pay\n');
  writeFileSync(
    join(folder, 'sizes.csv'),
    'Layout,Checked at\nSidebar,1440 px\nUnder the items,390 px\n',
  );
  // A transcript, so the session's page shows its conversation as a chat.
  const transcripts = join(root, 'claude', 'projects', encode(folder));
  mkdirSync(transcripts, { recursive: true });
  const at = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(
    join(transcripts, `${SESSION}.jsonl`),
    [
      {
        type: 'user',
        sessionId: SESSION,
        cwd: folder,
        isSidechain: false,
        timestamp: at,
        message: { role: 'user', content: 'Move the cart total' },
      },
      {
        type: 'assistant',
        sessionId: SESSION,
        cwd: folder,
        isSidechain: false,
        timestamp: at,
        message: {
          id: 'msg-rq',
          type: 'message',
          role: 'assistant',
          model: 'claude-opus-5-5',
          content: [{ type: 'text', text: 'I asked you where it should go.' }],
        },
      },
    ]
      .map((l) => `${JSON.stringify(l)}\n`)
      .join(''),
  );
  return (args: string[]) =>
    promisify(execFile)(
      join(process.cwd(), 'scripts', 'pinned-bun'),
      [join(process.cwd(), 'src', 'cli', 'main.ts'), 'question', ...args],
      {
        cwd: folder,
        env: {
          PATH: process.env.PATH ?? '',
          ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
          HOME: root,
          VITRINE_HOME: join(root, 'vitrine'),
          CLAUDE_CONFIG_DIR: join(root, 'claude'),
          CLAUDE_CODE_SESSION_ID: SESSION,
          VITRINE_PROVIDER_SYNC: 'off',
          VITRINE_CLASSIFIER_MODEL: 'off',
        },
      },
    );
}

/** An open question on To do, by its text. */
const row = (page: Page, text: string): Locator =>
  page.locator('li[data-todo]').filter({ has: page.getByRole('heading', { name: text }) });

/** The answer the owner gave, once the question is closed. */
async function answerOf(page: Page, text: string): Promise<string | null> {
  const { items } = (await (
    await page.request.get('/api/todo?view=closed')
  ).json()) as TodoResponse;
  const r = items.find((i) => i.record.text === text)?.record;
  return r?.kind === 'question' ? r.answer : null;
}

/**
 * Focuses an option once it shows in full. Focus that has to scroll the page to reach it would
 * close its tooltip again: Radix closes an open tooltip when anything around its trigger scrolls.
 */
async function focusInView(option: Locator) {
  await option.scrollIntoViewIfNeeded();
  await expect(option).toBeInViewport({ ratio: 1 });
  await option.focus();
}

// An answer waits for its session's next prompt, which never comes here, and To do lists it above
// the items: withdrawn (the question opens again), then dropped, so To do in later specs stays as
// seeded.
test.afterEach(async ({ page }) => {
  const { items, waiting = [] } = (await (
    await page.request.get('/api/todo')
  ).json()) as TodoResponse;
  const ids = (list: TodoResponse['items']) =>
    list.filter((i) => i.session.id === SESSION).map((i) => i.record.id);
  const headers = await hostedHeaders(page);
  for (const id of ids(waiting)) {
    await page.request.delete(`/api/hosted-sessions/answers/${id}`, { headers });
  }
  const left = [...ids(items), ...ids(waiting)];
  if (left.length > 0) {
    await page.request.post('/api/todo/close', { data: { ids: left, state: 'dropped' } });
  }
});

/** An option's tooltip while it shows (a closed one may linger as it fades). */
const tip = (page: Page, text: string) =>
  page
    .getByRole('tooltip')
    .filter({ hasText: text })
    .and(page.locator(':not([data-state="closed"])'));

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('a question with its material on To do and in the chat: tooltips, explanations, enlarge, answered by mouse', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const ask = await session(page);
  const Q = 'Where should the cart total go?';
  await ask([
    Q,
    '--default',
    'keep it under the items',
    '--detail',
    DETAIL,
    '--attach',
    'shots/cart.png',
    '--diagram',
    'flow.mmd',
    '--table',
    'sizes.csv',
    '--option',
    'Sidebar',
    '--tip',
    'Always visible on wide screens',
    '--explain',
    'The total stays in view while scrolling.',
    '--option-attach',
    'shots/side.png',
    '--option',
    'Under the items',
    '--tip',
    'Where it is today',
  ]);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/todo');
  const card = row(page, Q);
  await expect(card).toBeVisible();
  // The description, folded: Show more opens it.
  const more = card.getByRole('button', { name: 'Show more' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(
    card.locator('[data-question-detail] strong', { hasText: 'right side' }),
  ).toBeVisible();
  await more.click();
  await expect(card.getByRole('button', { name: 'Show less' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  // The picture at the card's width, at most 320 px tall; the diagram; the table; the default.
  const picture = card.getByRole('button', { name: /^Enlarge / }).first();
  await expect(picture.locator('img')).toBeVisible();
  const box = await picture.locator('img').boundingBox();
  const cardBox = await card.locator('[data-question-card]').boundingBox();
  expect(box?.height ?? 0).toBeLessThanOrEqual(321);
  console.log(
    `1440: card ${Math.round(cardBox?.width ?? 0)} px wide, picture ${Math.round(box?.height ?? 0)} px tall`,
  );
  await expect(card.locator('.diagram-svg svg')).toBeVisible({ timeout: 20_000 });
  await expect(card.getByRole('cell', { name: '390 px' })).toBeVisible();
  await expect(card.getByText('Meanwhile: keep it under the items')).toBeVisible();

  // Enlarge by press, Escape back to the picture.
  await picture.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('img')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(picture).toBeFocused();

  // A tooltip by hover, another by focus.
  await card.getByRole('button', { name: 'Sidebar', exact: true }).hover();
  await expect(tip(page, 'Always visible on wide screens')).toBeVisible();
  // Away in steps, as a pointer moves: Radix lets one cross to the tooltip before it closes.
  await page.mouse.move(1400, 880, { steps: 10 });
  await expect(tip(page, 'Always visible on wide screens')).toHaveCount(0);
  await focusInView(card.getByRole('button', { name: 'Under the items', exact: true }));
  await expect(tip(page, 'Where it is today')).toBeVisible();

  // The option's explanation, one press away, with its own picture.
  const explain = card.getByRole('button', { name: 'More about “Sidebar”' });
  await explain.click();
  await expect(explain).toHaveAttribute('aria-expanded', 'true');
  await expect(card.getByText('The total stays in view while scrolling.')).toBeVisible();
  await expect(card.getByRole('button', { name: /^Enlarge / })).toHaveCount(2);

  // In the chat of the session's page: the same card.
  await page.goto(`/s/${SESSION}`);
  await showEntry(page, 'Conversation');
  await page.locator('button[aria-controls="session-conversation-body"]').click();
  const chat = page.locator('[data-chat-questions]');
  await expect(chat.getByRole('heading', { name: Q })).toBeVisible({ timeout: 20_000 });
  await expect(chat.getByRole('button', { name: /^Enlarge / }).locator('img')).toBeVisible();
  await expect(chat.locator('.diagram-svg svg')).toBeVisible({ timeout: 20_000 });
  await expect(chat.getByRole('cell', { name: '1440 px' })).toBeVisible();
  await expect(chat.getByRole('button', { name: 'More about “Sidebar”' })).toBeVisible();

  // Answered by mouse on To do: the option fills the field, the button sends it.
  await page.goto('/todo');
  await row(page, Q).getByRole('button', { name: 'Sidebar', exact: true }).click();
  await row(page, Q).getByRole('button', { name: SEND }).click();
  await expect(row(page, Q)).toHaveCount(0);
  await expect.poll(() => answerOf(page, Q)).toBe('Sidebar');
  expect(problems).toEqual([]);
});

test('options only, answered by keys', async ({ page }) => {
  const ask = await session(page);
  const Q = 'Ship the coupon form today?';
  await ask([
    Q,
    '--option',
    'Yes',
    '--tip',
    'It is reviewed',
    '--option',
    'No',
    '--tip',
    'Wait for the copy',
    '--options-only',
  ]);
  await page.goto('/todo');
  const card = row(page, Q);
  await expect(card.getByRole('button', { name: 'Yes', exact: true })).toBeVisible();
  await expect(card.getByRole('textbox')).toHaveCount(0);
  await focusInView(card.getByRole('button', { name: 'Yes', exact: true }));
  await expect(tip(page, 'It is reviewed')).toBeVisible();
  await page.keyboard.press('Tab');
  const no = card.getByRole('button', { name: 'No', exact: true });
  await expect(no).toBeFocused();
  await expect(tip(page, 'Wait for the copy')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(no).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: SEND })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(page, Q)).toHaveCount(0);
  await expect.poll(() => answerOf(page, Q)).toBe('No');
});

test('several picks with words of their own, at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const ask = await session(page);
  const Q = 'Which screens need the new total?';
  await ask([
    Q,
    '--attach',
    'shots/cart.png',
    '--table',
    'sizes.csv',
    '--option',
    'Cart',
    '--tip',
    'The page with the items',
    '--option',
    'Checkout',
    '--option',
    'Receipt',
    '--multiple',
  ]);
  await page.goto('/todo');
  const card = row(page, Q);
  await expect(card.getByText('Pick one or more')).toBeVisible();
  await card.getByRole('checkbox', { name: 'Receipt' }).click();
  await card.getByRole('checkbox', { name: 'Cart' }).click();
  await expect(card.getByRole('checkbox', { name: 'Cart' })).toBeChecked();
  const picture = card.getByRole('button', { name: /^Enlarge / }).locator('img');
  await expect(picture).toBeVisible();
  const box = await picture.boundingBox();
  const cardBox = await card.locator('[data-question-card]').boundingBox();
  console.log(
    `390: card ${Math.round(cardBox?.width ?? 0)} px wide, picture ${Math.round(box?.height ?? 0)} px tall`,
  );
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  const field = card.getByRole('textbox');
  await field.fill('and on phones');
  await field.press('Enter');
  await expect(row(page, Q)).toHaveCount(0);
  await expect.poll(() => answerOf(page, Q)).toBe('Cart, Receipt; and on phones');
});
