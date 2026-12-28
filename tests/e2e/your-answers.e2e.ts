// Answering sessions' questions from the board: on To do, a session with a warm cache gets
// Answer, sent at once (the default), with Send with the next prompt beside it; one whose cache expired gets Send with the next prompt (the
// default, undone from its toast, then edited and sent from the waiting line) and Send now and
// wake; a session Vitrine does not run gets the next prompt only, and its waiting answer is
// withdrawn. The session's page has the same box and the waiting line with Send now, and at 390 px
// nothing scrolls sideways. The hosted sessions resume invented transcripts (as in cache.e2e.ts)
// on the fake claude. It runs last (files run in name order): it adds sessions to the board.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Locator, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  ProjectsResponse,
  RecordResponse,
  RecordVersionsResponse,
} from '../../src/shared/types.ts';
import { SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';
import { openLine, openTodo, todoLine } from './todo-frame.ts';

test.beforeAll(resetState);

const MIN = 60_000;
const encode = (cwd: string) => cwd.replace(/[^A-Za-z0-9-]/g, '-');

/** A transcript whose one request read and wrote the cache for an hour at `sentAt`. */
function transcript(id: string, cwd: string, sentAt: number): string {
  const iso = (ms: number) => new Date(ms).toISOString();
  const lines = [
    {
      type: 'user',
      sessionId: id,
      cwd,
      isSidechain: false,
      timestamp: iso(sentAt - 1000),
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content: 'Tidy the coupon codes' },
    },
    {
      parentUuid: 'p',
      isSidechain: false,
      message: {
        model: 'claude-opus-5-5',
        id: `msg-${id}`,
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: 'Two questions for you on the To do page.' }],
        usage: {
          input_tokens: 2,
          output_tokens: 30,
          cache_read_input_tokens: 411_000,
          cache_creation_input_tokens: 1000,
          cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 },
        },
      },
      promptCacheRequested: '1h',
      type: 'assistant',
      timestamp: iso(sentAt + 20_000),
      sessionId: id,
      cwd,
    },
  ];
  return lines.map((l) => `${JSON.stringify(l)}\n`).join('');
}

const box = (scope: Locator) => scope.locator('[data-answer-box]');

test('answering questions from To do and from a session page, each way', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const now = Date.now();
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const transcripts = join(dirname(dirname(shop)), 'claude', 'projects', encode(shop));
  mkdirSync(transcripts, { recursive: true });
  const warm = 'e2e0a5e2-0000-4000-8000-000000000001';
  const cold = 'e2e0a5e2-0000-4000-8000-000000000002';
  writeFileSync(join(transcripts, `${warm}.jsonl`), transcript(warm, shop, now - 5 * MIN));
  writeFileSync(join(transcripts, `${cold}.jsonl`), transcript(cold, shop, now - 180 * MIN));

  const made: HostedSession[] = [];
  const start = async (title: string, resume: string) => {
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title, resume, cols: 200, rows: 30 },
    });
    expect(res.status()).toBe(201);
    made.push(((await res.json()) as HostedSessionResponse).session);
  };
  /** A question on a session, once the board has the session. */
  const ask = async (session: string, text: string, options: string[] = []) => {
    let id = '';
    await expect
      .poll(
        async () => {
          const res = await page.request.post(`/api/sessions/${session}/records`, {
            data: { kind: 'question', text, ...(options.length ? { options } : {}) },
          });
          if (res.status() === 201) id = ((await res.json()) as RecordResponse).record.id;
          return res.status();
        },
        { timeout: 20_000 },
      )
      .toBe(201);
    return id;
  };
  /** Where the answer to a question is on its way, from its newest version. */
  const delivery = async (id: string) => {
    const { versions } = (await (
      await page.request.get(`/api/records/${id}/versions`)
    ).json()) as RecordVersionsResponse;
    const r = versions.at(-1)?.record;
    return r?.kind === 'question' ? (r.delivery?.state ?? null) : null;
  };

  try {
    await start('Warm answers', warm);
    await start('Cold answers', cold);
    const port = await ask(warm, 'Which port should the preview use?', ['8080', '3000']);
    const region = await ask(cold, 'Which region hosts the coupon service?');
    const flag = await ask(cold, 'Turn the coupon flag on for everyone?');
    const plain = await ask(SESSIONS.checkout.id, 'Show the gift message on the receipt?');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.install({ time: now });
    await page.goto('/todo');

    // A warm cache: Answer, the default, and the next prompt beside it. The suggested answer
    // fills the field; Enter sends it now.
    const PORT = 'Which port should the preview use?';
    await expect(todoLine(page, PORT)).toBeVisible({ timeout: 30_000 });
    const warmRow = await openTodo(page, PORT);
    await expect(box(warmRow).getByRole('button', { name: /^Answer/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      box(warmRow).getByRole('button', { name: /^Send with the next prompt/ }),
    ).toBeVisible();
    // Its two ways of sending stand first in the row, the default before the other.
    await expect(
      box(warmRow)
        .getByRole('button', { name: /^(Answer|Send)/ })
        .last(),
    ).toHaveAccessibleName(/^Send with the next prompt/);
    await box(warmRow).getByRole('button', { name: '8080' }).click();
    await expect(box(warmRow).getByRole('textbox')).toHaveValue('8080');
    await box(warmRow).getByRole('textbox').press('Enter');
    await expect(page.getByText('Sending your answer to the session')).toBeVisible();
    await expect(todoLine(page, PORT)).toHaveCount(0);
    await expect.poll(() => delivery(port), { timeout: 20_000 }).toMatch(/sent|delivered/);

    // An expired cache: the next prompt by default, now and wake beside it, with what it costs.
    const REGION = 'Which region hosts the coupon service?';
    const regionRow = await openTodo(page, REGION);
    await expect(box(regionRow)).toContainText(
      'Cache expired: all 412k tokens will be read again.',
    );
    const field = box(regionRow).getByRole('textbox');
    await field.fill('eu-west');
    await field.press('Shift+Enter');
    await field.pressSequentially('then us-east');
    await field.press('Enter');
    // Kept for the next prompt; Undo in the toast opens the question again.
    const toast = page.locator('[data-sonner-toast]', {
      hasText: 'Answer kept for the next prompt',
    });
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => delivery(region)).toBeNull();
    await openTodo(page, REGION);
    await box(regionRow).getByRole('textbox').fill('eu-west-1');
    await box(regionRow)
      .getByRole('button', { name: /^Send with the next prompt/ })
      .click();

    // It waits on the list of answers on their way: edited, then sent now, with the warning.
    await openLine(page, page.locator(`[data-todo-answers="${cold}"]`));
    const line = page.locator(`[data-waiting-answer="${region}"]`);
    const waiting = page.locator('[data-waiting-answers]').filter({ has: line });
    await expect(waiting).toContainText('1 answer waiting to be sent with the next prompt');
    await line.getByRole('button', { name: 'Edit' }).click();
    await line.getByRole('textbox').fill('eu-central-1');
    await line.getByRole('button', { name: 'Save' }).click();
    await expect(line).toContainText('eu-central-1');
    await expect(waiting).toContainText('all 412k tokens will be read again');
    await waiting.getByRole('button', { name: /^Send now/ }).click();
    await expect(line).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(() => delivery(region), { timeout: 20_000 }).toMatch(/sent|delivered/);

    // Send now and wake, straight from the box.
    const FLAG = 'Turn the coupon flag on for everyone?';
    const flagRow = await openTodo(page, FLAG);
    await box(flagRow).getByRole('textbox').fill('Not yet');
    await box(flagRow)
      .getByRole('button', { name: /^Send now and wake/ })
      .click();
    await expect(todoLine(page, FLAG)).toHaveCount(0);
    await expect.poll(() => delivery(flag), { timeout: 20_000 }).toMatch(/sent|delivered/);

    // A session Vitrine does not run: the next prompt only, and why; withdrawn, it is open again.
    const PLAIN = 'Show the gift message on the receipt?';
    const plainRow = await openTodo(page, PLAIN);
    await expect(box(plainRow)).toContainText('Vitrine does not run this session');
    // One way to answer, beside Speak.
    await expect(box(plainRow).getByRole('button', { name: 'Speak', exact: true })).toBeVisible();
    await expect(box(plainRow).getByRole('button', { name: /^(Answer|Send)/ })).toHaveCount(1);
    await box(plainRow).getByRole('textbox').fill('Yes, under the total');
    await box(plainRow).getByRole('textbox').press('Enter');
    await openLine(page, page.locator(`[data-todo-answers="${SESSIONS.checkout.id}"]`));
    const plainLine = page.locator(`[data-waiting-answer="${plain}"]`);
    await expect(plainLine).toContainText('Waits for your next prompt');
    await expect(
      page
        .locator('[data-waiting-answers]')
        .filter({ has: plainLine })
        .getByRole('button', {
          name: /^Send now/,
        }),
    ).toHaveCount(0);
    await plainLine.getByRole('button', { name: 'Withdraw' }).click();

    // At 390 px the box fits under its line and the page does not scroll sideways.
    await page.setViewportSize({ width: 390, height: 844 });
    await openTodo(page, PLAIN);
    await expect(box(plainRow).getByRole('textbox')).toBeVisible();
    await expect(
      box(plainRow).getByRole('button', { name: /^Send with the next prompt/ }),
    ).toBeInViewport({
      ratio: 1,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await plainRow.getByRole('button', { name: 'Drop' }).click();
    await expect(todoLine(page, PLAIN)).toHaveCount(0);

    // The session's page: the same box, and the waiting line with Send now.
    await page.setViewportSize({ width: 1440, height: 900 });
    const late = await ask(cold, 'Archive the old coupons?', ['Archive them', 'Keep them']);
    await page.goto(`/s/${cold}`);
    // The answer block's box (the story's step for the question carries the same box further down).
    const pageBox = page
      .getByRole('main')
      .getByRole('region', { name: /^Needs you/ })
      .locator('[data-answer-box]')
      .filter({ hasText: 'Archive them' });
    await pageBox.getByRole('button', { name: 'Keep them' }).click();
    await pageBox.getByRole('textbox').press('Enter');
    const pageWaiting = page.locator('[data-waiting-answers]');
    await expect(pageWaiting).toContainText('1 answer waiting to be sent with the next prompt');
    await pageWaiting.getByRole('button', { name: /^Send now/ }).click();
    await expect(pageWaiting).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(() => delivery(late), { timeout: 20_000 }).toMatch(/sent|delivered/);

    expect(problems).toEqual([]);
  } finally {
    for (const s of made) await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
  }
});
