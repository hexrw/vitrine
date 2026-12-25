// Saved prompts (docs/chat.md, "Prepared and saved prompts"): the store's rules
// (src/core/saved-prompts.ts) and the routes on the terminal bridge (src/server/saved-prompt-routes.ts).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../src/core/db.ts';
import {
  changeSavedPrompt,
  countSavedPromptUse,
  createSavedPrompt,
  deleteSavedPrompt,
  listSavedPrompts,
  SavedPromptError,
} from '../src/core/saved-prompts.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { SAVED_PROMPTS_PATH } from '../src/server/saved-prompt-routes.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import {
  SAVED_EVERYWHERE,
  SAVED_PROMPTS_MAX,
  SAVED_TEXT_MAX,
} from '../src/shared/saved-prompts.ts';
import type { SavedPromptResponse, SavedPromptsResponse } from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-saved-prompts-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const socketBefore = process.env.VITRINE_SESSIONS_SOCKET;
process.env.VITRINE_SESSIONS_SOCKET = join(root, 'none.sock');

const db = open();
const live = new ChatLive();
let server: Bun.Server<BridgeSocket>;
let base = '';

beforeAll(() => {
  db.sqlite.exec(
    `INSERT INTO projects (id, name, created_at, updated_at) VALUES ('prj-shop', 'shop', 1, 1);
     INSERT INTO projects (id, name, created_at, updated_at) VALUES ('prj-mill', 'mill', 1, 1);`,
  );
  const app = createApp({
    db,
    hub: new ChangeHub(),
    chat: live,
    findSession: async () => null,
  });
  const bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    vaultFindSession: async () => null,
    chat: live,
  });
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    websocket: bridge.websocket,
    fetch: (req, srv) =>
      bridge.handles(new URL(req.url).pathname)
        ? (bridge.fetch(req, srv) ?? new Response('upgraded'))
        : app.fetch(req, srv),
  });
  base = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  if (socketBefore === undefined) delete process.env.VITRINE_SESSIONS_SOCKET;
  else process.env.VITRINE_SESSIONS_SOCKET = socketBefore;
  live.close();
  server?.stop(true);
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const clear = () => db.sqlite.exec('DELETE FROM saved_prompts');

const call = (
  method: string,
  path: string,
  body?: unknown,
  token: string | null = terminalToken(),
) =>
  fetch(`${base}${SAVED_PROMPTS_PATH}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token === null ? {} : { 'X-Vitrine-Token': token }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('the store', () => {
  test('made, listed by scope: Everywhere’s and one project’s, by name; another project’s left out', () => {
    clear();
    createSavedPrompt(
      db,
      { name: 'Write tests', text: 'Cover the kiln timer.', scope: 'global' },
      10,
    );
    createSavedPrompt(
      db,
      { name: 'Check the cart', text: 'Look at totals.', scope: 'prj-shop' },
      11,
    );
    createSavedPrompt(
      db,
      { name: 'Mill notes', text: 'Read the mill log.', scope: 'prj-mill' },
      12,
    );
    const shop = listSavedPrompts(db, 'prj-shop');
    expect(shop.map((p) => [p.name, p.scope, p.projectName])).toEqual([
      ['Check the cart', 'prj-shop', 'shop'],
      ['Write tests', SAVED_EVERYWHERE, null],
    ]);
    expect(shop[0]).toMatchObject({ createdAt: 11, updatedAt: 11, uses: 0, usedAt: null });
    expect(listSavedPrompts(db).map((p) => p.name)).toEqual([
      'Check the cart',
      'Mill notes',
      'Write tests',
    ]);
  });

  test('renamed, its text changed, moved; each change stamps updatedAt', () => {
    clear();
    const made = createSavedPrompt(db, { name: 'Draft', text: 'One', scope: 'global' }, 1);
    const renamed = changeSavedPrompt(db, made.id, { name: '  Review   the diff ' }, 2);
    expect(renamed).toMatchObject({ name: 'Review the diff', text: 'One', updatedAt: 2 });
    const moved = changeSavedPrompt(db, made.id, { scope: 'prj-shop', text: 'Two' }, 3);
    expect(moved).toMatchObject({
      scope: 'prj-shop',
      projectName: 'shop',
      text: 'Two',
      createdAt: 1,
    });
    expect(changeSavedPrompt(db, made.id, { scope: 'global' }, 4).scope).toBe('global');
  });

  test('used: counted once each time, when last', () => {
    clear();
    const made = createSavedPrompt(db, { name: 'A', text: 'B', scope: 'global' });
    countSavedPromptUse(db, made.id, 50);
    expect(countSavedPromptUse(db, made.id, 60)).toMatchObject({ uses: 2, usedAt: 60 });
  });

  test('deleted; gone afterwards', () => {
    clear();
    const made = createSavedPrompt(db, { name: 'A', text: 'B', scope: 'global' });
    deleteSavedPrompt(db, made.id);
    expect(listSavedPrompts(db)).toEqual([]);
    expect(() => deleteSavedPrompt(db, made.id)).toThrow(SavedPromptError);
  });

  test('the limits: a name, a text of at most 20,000 characters, a known project, 500 in all', () => {
    clear();
    const refusal = (fn: () => unknown) => {
      try {
        fn();
      } catch (error) {
        if (error instanceof SavedPromptError) return [error.status, error.message];
        throw error;
      }
      return null;
    };
    expect(
      refusal(() => createSavedPrompt(db, { name: ' ', text: 'x', scope: 'global' }))?.[0],
    ).toBe(400);
    expect(
      refusal(() => createSavedPrompt(db, { name: 'n', text: '  ', scope: 'global' }))?.[0],
    ).toBe(400);
    expect(
      refusal(() =>
        createSavedPrompt(db, { name: 'n', text: 'x'.repeat(SAVED_TEXT_MAX + 1), scope: 'global' }),
      )?.[0],
    ).toBe(400);
    expect(
      createSavedPrompt(db, { name: 'n', text: 'x'.repeat(SAVED_TEXT_MAX), scope: 'global' }).text,
    ).toHaveLength(SAVED_TEXT_MAX);
    expect(
      refusal(() => createSavedPrompt(db, { name: 'n', text: 'x', scope: 'prj-none' }))?.[0],
    ).toBe(404);
    expect(refusal(() => createSavedPrompt(db, { name: 'n', text: 'x', scope: '' }))?.[0]).toBe(
      400,
    );
    expect(refusal(() => createSavedPrompt(db, { text: 'x' }))?.[0]).toBe(400);
    expect(createSavedPrompt(db, { name: 'No scope', text: 'x' }).scope).toBe(SAVED_EVERYWHERE);
    clear();
    const insert = db.sqlite.prepare(
      "INSERT INTO saved_prompts (id, name, text, scope) VALUES (?, 'n', 't', 'global')",
    );
    for (let n = 0; n < SAVED_PROMPTS_MAX; n++) insert.run(`sp-${n}`);
    expect(refusal(() => createSavedPrompt(db, { name: 'One more', text: 'x' }))?.[0]).toBe(409);
    clear();
  });
});

describe('the routes, on the terminal bridge', () => {
  test('create, list by scope, rename, move, use, delete', async () => {
    clear();
    const made = await call('POST', '', {
      name: 'Check the cart',
      text: 'Totals.',
      scope: 'prj-shop',
    });
    expect(made.status).toBe(201);
    const { prompt } = (await made.json()) as SavedPromptResponse;
    expect(prompt).toMatchObject({
      name: 'Check the cart',
      scope: 'prj-shop',
      projectName: 'shop',
    });
    await call('POST', '', { name: 'Everywhere one', text: 'Hi.', scope: 'global' });
    await call('POST', '', { name: 'Mill one', text: 'Mill.', scope: 'prj-mill' });

    const listed = (await (await call('GET', '?project=prj-shop')).json()) as SavedPromptsResponse;
    expect(listed.prompts.map((p) => p.name)).toEqual(['Check the cart', 'Everywhere one']);
    const all = (await (await call('GET', '')).json()) as SavedPromptsResponse;
    expect(all.prompts).toHaveLength(3);

    const renamed = await call('PATCH', `/${prompt.id}`, { name: 'Cart totals' });
    expect(((await renamed.json()) as SavedPromptResponse).prompt.name).toBe('Cart totals');
    const moved = await call('PATCH', `/${prompt.id}`, { scope: 'global' });
    expect(((await moved.json()) as SavedPromptResponse).prompt.scope).toBe('global');
    const used = await call('POST', `/${prompt.id}/used`);
    expect(((await used.json()) as SavedPromptResponse).prompt.uses).toBe(1);

    expect((await call('DELETE', `/${prompt.id}`)).status).toBe(200);
    expect((await call('DELETE', `/${prompt.id}`)).status).toBe(404);
    expect((await call('PATCH', `/${prompt.id}`, { name: 'x' })).status).toBe(404);
  });

  test('refused with why: limits, an unknown project, an empty change, a bad id', async () => {
    clear();
    const long = await call('POST', '', {
      name: 'n',
      text: 'x'.repeat(SAVED_TEXT_MAX + 1),
      scope: 'global',
    });
    expect(long.status).toBe(400);
    expect(((await long.json()) as { error: string }).error).toContain('20000');
    expect((await call('POST', '', { name: 'n', text: 'x', scope: 'prj-none' })).status).toBe(404);
    const made = (await (
      await call('POST', '', { name: 'n', text: 'x' })
    ).json()) as SavedPromptResponse;
    expect((await call('PATCH', `/${made.prompt.id}`, { other: 1 })).status).toBe(400);
    expect((await call('GET', '?project=..%2Fx')).status).toBe(400);
    expect((await call('DELETE', '/not%20an%20id')).status).toBe(404);
  });

  test('the bridge’s token is asked: none or a wrong one is refused', async () => {
    expect((await call('GET', '', undefined, null)).status).toBe(403);
    expect((await call('POST', '', { name: 'n', text: 'x' }, 'nope')).status).toBe(403);
  });
});
