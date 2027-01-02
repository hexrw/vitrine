// Where the owner writes from (docs/sent-from.md): a message sent from the page shows it beside its
// time, on a phone's width too without a line of its own; a session asks for it in one word; the
// setting that tells sessions is found by what a person would look for.
import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { undoneAfterEachTest } from './after-test.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);
const afterTest = undoneAfterEachTest();

const WORDS = 'Use the large tin';

/** One line of a transcript: what the owner typed, now. */
const typed = (base: object, uuid: string, content: string, at = new Date()) =>
  `${JSON.stringify({
    ...base,
    type: 'user',
    uuid,
    timestamp: at.toISOString(),
    promptSource: 'typed',
    origin: { kind: 'human' },
    message: { role: 'user', content },
  })}\n`;

/** `vitrine presence` from source on the server's store, as a session runs it. */
async function presence(root: string, cwd: string, sid: string, ...args: string[]) {
  const { stdout } = await promisify(execFile)(
    join(process.cwd(), 'scripts', 'pinned-bun'),
    [join(process.cwd(), 'src', 'cli', 'main.ts'), 'presence', ...args],
    {
      cwd,
      env: {
        PATH: process.env.PATH ?? '',
        ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
        HOME: root,
        VITRINE_HOME: join(root, 'vitrine'),
        CLAUDE_CONFIG_DIR: join(root, 'claude'),
        CLAUDE_CODE_SESSION_ID: sid,
      },
    },
  );
  return stdout;
}

/** A session that runs, with one message from before in its transcript. */
async function running(page: Page) {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Cake', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { id } = ((await res.json()) as HostedSessionResponse).session;
  afterTest(() => page.request.delete(`/api/hosted-sessions/${id}`, { headers }));
  const claudeId = async () => {
    const all = await page.request.get('/api/hosted-sessions', { headers });
    const { sessions } = (await all.json()) as HostedSessionsResponse;
    return sessions.find((s) => s.id === id)?.claudeSessionId ?? null;
  };
  await expect.poll(claudeId).not.toBeNull();
  const sid = (await claudeId()) ?? '';
  const folder = join(root, 'claude', 'projects', shop.replace(/[^A-Za-z0-9-]/g, '-'));
  const transcript = join(folder, `${sid}.jsonl`);
  const base = { sessionId: sid, cwd: shop, isSidechain: false, parentUuid: null };
  mkdirSync(folder, { recursive: true });
  writeFileSync(transcript, typed(base, 'u-1', 'Which tin?', new Date(Date.now() - 600_000)));
  return {
    id,
    sid,
    shop,
    root,
    heard: (w: string) => appendFileSync(transcript, typed(base, 'u-2', w)),
  };
}

test('a message shows where it was written, beside its time; a session asks in one word', async ({
  page,
}) => {
  const session = await running(page);
  await page.goto(`/sessions/${session.id}`);
  const views = page.getByRole('radiogroup', { name: 'Chat or terminal' });
  await views.getByRole('radio', { name: 'Chat' }).click();
  const chat = page.locator('[data-chat-view]');
  await expect(chat.getByText('Which tin?')).toBeVisible();

  const box = chat.getByRole('textbox').first();
  await box.fill(WORDS);
  await box.press('Enter');
  // The row is written before anything is typed: the command says it at once.
  await expect
    .poll(() => presence(session.root, session.shop, session.sid, '--from'))
    .toBe('browser\n');
  session.heard(WORDS);

  const message = chat.locator('[data-chat-prompt]', { hasText: WORDS });
  const mark = message.getByRole('img', { name: /^Sent from a browser on this computer, / });
  await expect(mark).toBeVisible();
  // The one from before says nothing.
  const before = chat.locator('[data-chat-prompt]', { hasText: 'Which tin?' });
  await expect(before.locator('[data-sent-from]')).toHaveCount(0);

  const said = await presence(session.root, session.shop, session.sid);
  expect(said).toContain(
    "Your owner's last message to this session: from a browser on this computer",
  );

  // A phone's width: the mark stands on the first line of the words, and adds none.
  await page.setViewportSize({ width: 393, height: 852 });
  await expect(mark).toBeVisible();
  const words = await message.locator('[data-prompt-words]').boundingBox();
  const at = await mark.boundingBox();
  if (!words || !at) throw new Error('nothing drawn');
  expect(at.y).toBeGreaterThanOrEqual(words.y - 2);
  expect(at.y + at.height).toBeLessThanOrEqual(words.y + words.height + 2);
  expect(at.x + at.width).toBeLessThanOrEqual(393);
});

test('the setting is found by what a person would look for, and is on', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('searchbox').first().fill('write from');
  const setting = page.getByRole('switch', { name: 'Tell sessions where I write from' });
  await expect(setting).toBeVisible();
  await expect(setting).toBeChecked();
});
