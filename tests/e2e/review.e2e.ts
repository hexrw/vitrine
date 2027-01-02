// Comments on a session's changes (docs/reviews.md): at a desk lines are taken by their numbers,
// drawn over or named in the field with the keys alone; the comments collect, are changed, deleted
// and put back, and one button sends them as one prompt. Then what became of their lines, and only
// what changed since. On a phone a tap on a line begins a comment, and a second one takes in the
// lines between. The fake claude; the shop's repository on the cart branch (seed.ts).
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  ActivityResponse,
  HostedSessionResponse,
  ProjectsResponse,
  ReviewResponse,
} from '../../src/shared/types.ts';
import { BRANCH, CHANGED_FILE } from './fixture.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

// The terminal draws its rows as elements, which can be read.
test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

const TITLE = 'Coupon rounding';

interface Started {
  claude: string;
  hosted: string;
  shop: string;
  /** The session goes on: one more reply in its transcript. */
  reply: (text: string) => void;
  end: () => Promise<void>;
}

/** A session Vitrine runs on the shop's cart branch, which committed there. */
async function start(page: Page): Promise<Started> {
  // A press that finds nothing says so, rather than use up the test's time.
  page.setDefaultTimeout(15_000);
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const claude = `e2e7c0de-${randomBytes(2).toString('hex')}-4000-8000-000000000001`;
  const folder = join(
    dirname(dirname(shop)),
    'claude',
    'projects',
    shop.replace(/[^A-Za-z0-9-]/g, '-'),
  );
  mkdirSync(folder, { recursive: true });
  const transcript = join(folder, `${claude}.jsonl`);
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const common = { sessionId: claude, cwd: shop, gitBranch: BRANCH, isSidechain: false };
  const said = (uuid: string, minutes: number, content: object[]) => ({
    ...common,
    type: 'assistant',
    uuid,
    timestamp: at(minutes),
    message: {
      id: `msg_${uuid}`,
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-4-5',
      content,
      usage: { input_tokens: 900, output_tokens: 120 },
    },
  });
  // A commit: an edited file in a temporary folder, as the shop's is here, counts for nothing.
  const commit = { command: 'git commit -am "Round the coupon once"' };
  const made = `[${BRANCH} 1a2b3c4] Round the coupon once\n 1 file changed, 1 insertion(+)`;
  const lines = [
    {
      ...common,
      type: 'user',
      uuid: 'u-1',
      timestamp: at(30),
      promptSource: 'typed',
      origin: { kind: 'human' },
      message: { role: 'user', content: 'Round the coupon once' },
    },
    said('a-1', 29, [{ type: 'tool_use', id: 't-1', name: 'Bash', input: commit }]),
    {
      ...common,
      type: 'user',
      uuid: 'u-2',
      timestamp: at(28),
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 't-1', content: made }],
      },
      toolUseResult: made,
    },
    said('a-2', 27, [{ type: 'text', text: 'Rounded once, after the coupon.' }]),
  ];
  writeFileSync(
    transcript,
    lines
      .map((l, i) => `${JSON.stringify({ parentUuid: lines[i - 1]?.uuid ?? null, ...l })}\n`)
      .join(''),
  );
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: TITLE, resume: claude, cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const hosted = ((await res.json()) as HostedSessionResponse).session.id;
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/api/sessions/${claude}/activity`);
        return res.ok() ? ((await res.json()) as ActivityResponse).commits.length : 0;
      },
      { timeout: 20_000, message: 'its commit was read' },
    )
    .toBe(1);
  return {
    claude,
    hosted,
    shop,
    reply: (text) => {
      const line = said('a-3', 0, [{ type: 'text', text }]);
      appendFileSync(transcript, `${JSON.stringify({ parentUuid: 'a-2', ...line })}\n`);
    },
    end: async () => {
      await page.request.delete(`/api/hosted-sessions/${hosted}`, { headers });
      rmSync(transcript, { force: true });
    },
  };
}

async function openChanges(page: Page, claude: string): Promise<void> {
  await page.goto(`/s/${claude}`);
  await page.getByRole('tab', { name: /^Changes/ }).click();
  const row = page.getByRole('button', { name: /^Changes/ }).first();
  if ((await row.count()) && (await row.getAttribute('aria-expanded')) === 'false') {
    await row.click();
  }
  await expect(page.locator(`[data-file="${CHANGED_FILE}"]`).first()).toBeVisible();
}

const file = (page: Page, path: string) => page.locator(`[data-file="${path}"]`).first();
/** The number of a line of the new version. */
const number = (within: Locator, line: number) =>
  within.locator(`td:has([data-line-new-num="${line}"])`);
const composer = (page: Page) => page.getByRole('form', { name: 'Your comment' });
const words = (page: Page) => composer(page).getByRole('textbox', { name: 'Your comment' });
const field = (page: Page) => composer(page).getByLabel('Lines', { exact: true });
const bar = (page: Page) => page.getByRole('region', { name: 'Comments not sent yet' });

async function openFile(page: Page, path: string): Promise<Locator> {
  const row = file(page, path);
  await row.getByRole('button', { expanded: false }).first().click();
  await expect(row.locator('[data-takes]')).toBeVisible();
  return row;
}

const review = async (page: Page, claude: string) =>
  (await (await page.request.get(`/api/sessions/${claude}/review`)).json()) as ReviewResponse;

test.describe('at a desk', () => {
  test('lines, their comments, one prompt, and what changed since', async ({ page }) => {
    const s = await start(page);
    try {
      await openChanges(page, s.claude);
      const cart = await openFile(page, CHANGED_FILE);

      await test.step('numbers drawn over take a range, which Cmd or Ctrl with Enter adds', async () => {
        await number(cart, 3).hover();
        await page.mouse.down();
        await number(cart, 4).hover();
        await expect(cart.locator('tr[data-taken]')).toHaveCount(2);
        await page.mouse.up();
        await expect(field(page)).toHaveValue('3-4');
        await expect(words(page)).toBeFocused();
        await page.keyboard.type('Say what the coupon is.');
        await page.keyboard.press('ControlOrMeta+Enter');
        const said = cart.getByRole('article', { name: 'Comment, Lines 3 to 4' });
        await expect(said).toContainText('Say what the coupon is.');
        await expect(composer(page)).toBeHidden();
        await expect(bar(page).getByRole('button', { name: '1 comment' })).toBeVisible();
      });

      await test.step('one line; Shift and a click go on from it; Esc keeps the words', async () => {
        await number(cart, 6).click();
        await expect(field(page)).toHaveValue('6');
        await expect(words(page)).toBeFocused();
        await page.keyboard.type('Round after the tax');
        await page.keyboard.press('Escape');
        await expect(composer(page)).toBeHidden();
        await number(cart, 5).click();
        await expect(words(page)).toHaveValue('Round after the tax');
        await number(cart, 6).click({ modifiers: ['Shift'] });
        await expect(field(page)).toHaveValue('5-6');
        await number(cart, 6).click();
        await expect(field(page)).toHaveValue('6');
        await composer(page).getByRole('button', { name: 'Add comment' }).click();
        await expect(cart.getByRole('article', { name: 'Comment, Line 6' })).toBeVisible();
      });

      await test.step('one that is not saved says so, and keeps its words', async () => {
        const url = '**/review/comments';
        let fail = () => {};
        const held = new Promise<void>((done) => {
          fail = done;
        });
        await page.route(url, async (route) => {
          await held;
          await route.fulfill({ status: 503, json: { error: 'The disk is full.' } });
        });
        await number(cart, 2).click();
        await page.keyboard.type('Which module?');
        await page.keyboard.press('ControlOrMeta+Enter');
        // Its file is closed before the answer is there.
        const row = cart.getByRole('button', { expanded: true }).first();
        await row.click();
        await expect(composer(page)).toBeHidden();
        fail();
        await expect(page.getByText('The comment was not saved', { exact: true })).toBeVisible();
        await cart.getByRole('button', { expanded: false }).first().click();
        await expect(composer(page).getByRole('alert')).toContainText('The disk is full.');
        await expect(words(page)).toHaveValue('Which module?');
        await page.unroute(url);
        await composer(page).getByRole('button', { name: 'Add comment' }).click();
        const said = cart.getByRole('article', { name: 'Comment, Line 2' });
        await expect(said).toContainText('Which module?');
        await said.getByRole('button', { name: 'Delete' }).click();
        await expect(said).toBeHidden();
      });

      await test.step('with the keys alone: the file’s button and the lines field', async () => {
        const tests = file(page, 'tests/cart.test.ts');
        await tests.getByRole('button', { expanded: false }).first().focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Tab');
        await expect(
          tests.getByRole('button', { name: 'Comment on the file tests/cart.test.ts' }),
        ).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(words(page)).toBeFocused();
        await page.keyboard.type('Name the coupon.');
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.type('4 to');
        await expect(composer(page)).toContainText('Write one line as 12 or several as 12-18');
        await page.keyboard.type(' 6');
        await expect(tests.locator('tr[data-taken]')).toHaveCount(3);
        await page.keyboard.press('ControlOrMeta+Enter');
        await expect(tests.getByRole('article', { name: 'Comment, Lines 4 to 6' })).toContainText(
          'Name the coupon.',
        );
      });

      await test.step('changed, deleted, and put back', async () => {
        const one = cart.getByRole('article', { name: 'Comment, Line 6' });
        await one.getByRole('button', { name: 'Edit' }).click();
        await expect(one.getByRole('textbox')).toBeFocused();
        // What is being changed would be sent as it was.
        const send = bar(page).getByRole('button', { name: 'Send to the session' });
        await expect(send).toBeDisabled();
        await page.keyboard.type(', not before');
        // Another one is changed meanwhile: each keeps its own words.
        const two = cart.getByRole('article', { name: 'Comment, Lines 3 to 4' });
        await two.getByRole('button', { name: 'Edit' }).click();
        await page.keyboard.type(' And its unit.');
        await one.getByRole('button', { name: 'Save' }).click();
        await expect(one.getByRole('textbox')).toBeHidden();
        await expect(send).toBeDisabled();
        await two.getByRole('button', { name: 'Save' }).click();
        await expect(two).toContainText('Say what the coupon is. And its unit.');
        await expect(send).toBeEnabled();
        await expect(one).toContainText('Round after the tax, not before');
        await one.getByRole('button', { name: 'Delete' }).click();
        await expect(one).toBeHidden();
        await expect(bar(page).getByRole('button', { name: '2 comments' })).toBeVisible();
        // The newest of them comes first.
        await page.getByRole('button', { name: 'Undo' }).first().click();
        await expect(one).toContainText('Round after the tax, not before');
      });

      await test.step('a reload keeps them, and the Changes say so before they are opened', async () => {
        await page.reload();
        await expect(page.getByRole('tab', { name: /3 not sent/ })).toBeVisible();
        await openChanges(page, s.claude);
        await bar(page).getByRole('button', { name: '3 comments' }).click();
        await bar(page).getByRole('button', { name: 'tests/cart.test.ts, lines 4 to 6' }).click();
        await expect(
          file(page, 'tests/cart.test.ts').getByRole('article', { name: 'Comment, Lines 4 to 6' }),
        ).toBeInViewport();
      });

      await test.step('one button sends all of them as one prompt', async () => {
        await bar(page).getByRole('button', { name: 'Send to the session' }).click();
        await expect(page.getByText('3 comments sent', { exact: true })).toBeVisible();
        await expect(bar(page)).toBeHidden();
        const last = page.getByRole('region', { name: 'Your last review' });
        await expect(last).toContainText('the code has not changed there yet');
        expect((await review(page, s.claude)).draft).toBeNull();
        // What was typed there, read from its terminal.
        await page.goto(`/sessions/${s.hosted}?view=terminal`);
        await expect
          .poll(
            () =>
              page.evaluate(() =>
                [...document.querySelectorAll('.xterm-rows > div')]
                  .map((r) => r.textContent)
                  .join(''),
              ),
            { timeout: 15_000 },
          )
          .toContain('have 3 comments on them.');
      });

      await test.step('since then: the lines that changed, and nothing else', async () => {
        const path = join(s.shop, CHANGED_FILE);
        writeFileSync(
          path,
          readFileSync(path, 'utf8').replace('Math.max(0, sum - coupon)', 'afterTax(sum, coupon)'),
        );
        await openChanges(page, s.claude);
        const last = page.getByRole('region', { name: 'Your last review' });
        await expect(last).toContainText('the code at one of them has not changed yet');
        await last.getByRole('button', { expanded: false }).click();
        await expect(
          last.getByRole('article', { name: `Comment, ${CHANGED_FILE}, Line 6` }),
        ).toContainText('These lines changed since');
        await page.getByRole('radio', { name: 'Since your last review' }).click();
        await expect(page.locator('[data-file]')).toHaveCount(1);
        const since = await openFile(page, CHANGED_FILE);
        await expect(since).toContainText('afterTax(sum, coupon)');
        // It stands at the version it was written on.
        await expect(since.getByRole('article', { name: 'Comment, Line 6' })).toBeVisible();
        await number(since, 6).last().click();
        await expect(words(page)).toBeFocused();
        let typed = 'Is the tax known here?';
        await page.keyboard.type(typed);
        // The session goes on meanwhile: the box follows its line, and no key is lost on the way.
        writeFileSync(path, `${'// The cart.\n'.repeat(30)}${readFileSync(path, 'utf8')}`);
        s.reply('Some words on top of the file.');
        const until = Date.now() + 25_000;
        while ((await field(page).inputValue()) !== '36' && Date.now() < until) {
          await page.keyboard.type(' so', { delay: 20 });
          typed += ' so';
        }
        await expect(field(page)).toHaveValue('36');
        await expect(words(page)).toBeFocused();
        await page.keyboard.type(' End.');
        await expect(words(page)).toHaveValue(`${typed} End.`);
        // A half-typed number goes on from where the line is now.
        await field(page).fill('36-');
        await expect(field(page)).toHaveValue('36-');
        await field(page).fill('36');
        await composer(page).getByRole('button', { name: 'Add comment' }).click();
        await expect(since.getByRole('article', { name: 'Comment, Line 36' })).toContainText(
          'Is the tax known here?',
        );
        await expect(bar(page).getByRole('button', { name: '1 comment' })).toBeVisible();
        expect((await review(page, s.claude)).draft?.comments[0]?.place).toBe('since');
      });
    } finally {
      await s.end();
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('a tap begins a comment, a second one takes in the lines between', async ({ page }) => {
    await resetState();
    const s = await start(page);
    try {
      await openChanges(page, s.claude);
      const cart = await openFile(page, CHANGED_FILE);
      const code = (line: number) =>
        cart.locator(`tr:has([data-line-new-num="${line}"]) .diff-line-content`);
      await code(3).tap({ position: { x: 40, y: 8 } });
      await expect(field(page)).toHaveValue('3');
      // The keys do not come up over the lines to choose from.
      await expect(words(page)).not.toBeFocused();
      // The line right under the box, at its very top.
      await code(4).tap({ position: { x: 40, y: 3 } });
      await expect(field(page)).toHaveValue('3-4');
      await code(6).tap({ position: { x: 40, y: 8 } });
      await expect(field(page)).toHaveValue('3-6');
      await expect(cart.locator('tr[data-taken]')).toHaveCount(4);
      await words(page).tap();
      await page.keyboard.type('Too much in one line.');
      await composer(page).getByRole('button', { name: 'Add comment' }).tap();
      await expect(cart.getByRole('article', { name: 'Comment, Lines 3 to 6' })).toBeVisible();

      const send = bar(page).getByRole('button', { name: 'Send to the session' });
      await expect(send).toBeInViewport({ ratio: 1 });
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(wide).toBe(0);
      for (const button of await bar(page).getByRole('button').all()) {
        expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
      await send.tap();
      await expect(page.getByRole('region', { name: 'Your last review' })).toContainText(
        '1 comment sent',
      );
    } finally {
      await s.end();
    }
  });
});
