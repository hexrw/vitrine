// Renaming a session (src/daemon/rename.ts, PUT /api/sessions/:id/title): one function for a
// session Vitrine runs and one that is only on the board. No session daemon answers on this
// test's data folder, so a record is renamed in the store, as the command does without one.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, getHosted, toHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import * as store from '../src/core/store.ts';
import { renameSession } from '../src/daemon/rename.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { sessionTitle } from '../src/shared/session-title.ts';
import type { BoardResponse, SessionResponse, SessionTitleResponse } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-rename-'));
const WEB = join(HOME, 'web');
process.env.VITRINE_HOME = join(HOME, 'data');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');
// The daemon's socket is the one in this data folder, where none answers.
delete process.env.VITRINE_SESSIONS_SOCKET;

/** On the board only: Vitrine does not run it. */
const BOARD = 'c0ffee00-0000-4000-8000-0000000b0a4d';
/** Run by Vitrine: a record points at it. */
const HOSTED = 'c0ffee00-0000-4000-8000-0000000b05ed';

let db: Db;
let hub: ChangeHub;
let app: ReturnType<typeof createApp>;
let record = '';

beforeAll(() => {
  mkdirSync(WEB, { recursive: true });
  writeFileSync(join(WEB, 'index.html'), '<!doctype html><title>Vitrine</title>');
  db = open();
  hub = new ChangeHub(20);
  app = createApp({ db, hub, webRoot: WEB, heartbeatMs: 50 });
  store.ensureSession(db, BOARD, { cwd: '/Users/me/Work/shop', name: 'Fix the cart total' });
  store.ensureSession(db, HOSTED, { cwd: '/Users/me/Work/shop', name: 'Speed up search' });
  record = createHosted(db, {
    cwd: '/Users/me/Work/shop',
    title: 'shop',
    state: 'sleeping',
    origin: 'new',
    claudeSessionId: HOSTED,
  }).id;
});

afterAll(() => {
  hub.close();
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const put = (id: string, body: unknown) =>
  app.request(`/api/sessions/${id}/title`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const card = async (id: string) =>
  ((await (await app.request('/api/sessions')).json()) as BoardResponse).sessions.find(
    (s) => s.id === id,
  );
const page = async (id: string) =>
  ((await (await app.request(`/api/sessions/${id}`)).json()) as SessionResponse).session;

describe('PUT /api/sessions/:id/title', () => {
  test('a session only on the board: named on its card and its page, then back to automatic', async () => {
    const res = await put(BOARD, { title: '  Cart,  by hand ' });
    expect(res.status).toBe(200);
    expect((await res.json()) as SessionTitleResponse).toEqual({
      sessionId: BOARD,
      givenTitle: 'Cart, by hand',
      hosted: [],
    });
    expect((await card(BOARD))?.givenTitle).toBe('Cart, by hand');
    expect((await page(BOARD)).givenTitle).toBe('Cart, by hand');

    // A later title from Claude Code does not replace it.
    store.setSession(db, BOARD, { name: 'Fix the cart total, at last' });
    expect((await card(BOARD))?.givenTitle).toBe('Cart, by hand');

    // Emptied: Claude Code's title again.
    const back = await put(BOARD, { title: '' });
    expect(((await back.json()) as SessionTitleResponse).givenTitle).toBeNull();
    const s = await page(BOARD);
    expect(s.givenTitle).toBeNull();
    expect(sessionTitle(s)).toBe('Fix the cart total, at last');
    expect(
      ((await (await put(BOARD, { title: null })).json()) as SessionTitleResponse).givenTitle,
    ).toBeNull();
  });

  test('a session Vitrine runs: its record is renamed with it, and the Sessions list names it so', async () => {
    const res = await put(HOSTED, { title: 'Search, by hand' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as SessionTitleResponse;
    expect(body.givenTitle).toBe('Search, by hand');
    expect(body.hosted.map((h) => [h.id, h.title])).toEqual([[record, 'Search, by hand']]);
    expect(getHosted(db, record)?.title).toBe('Search, by hand');
    expect((await card(HOSTED))?.givenTitle).toBe('Search, by hand');
    expect((await page(HOSTED)).givenTitle).toBe('Search, by hand');

    const back = await put(HOSTED, { title: null });
    expect(((await back.json()) as SessionTitleResponse).givenTitle).toBeNull();
    expect(getHosted(db, record)?.title).toBeNull();
    const s = await page(HOSTED);
    expect(s.givenTitle).toBeNull();
    expect(sessionTitle(s)).toBe('Speed up search');
  });

  test('refuses what is not a title, and a session nobody knows', async () => {
    expect((await put(BOARD, { title: 5 })).status).toBe(400);
    expect((await put(BOARD, {})).status).toBe(400);
    expect((await put(BOARD, [1])).status).toBe(400);
    expect((await put(BOARD, '{nope')).status).toBe(400);
    expect((await put('c0ffee00-0000-4000-8000-0000000000ff', { title: 'x' })).status).toBe(404);
    expect((await put('no%20such', { title: 'x' })).status).toBe(404);
  });
});

describe('renameSession', () => {
  test('by a record’s id, as the Sessions list renames it: its Claude session is named the same', async () => {
    const done = await renameSession(db, record, 'From the list');
    expect(done?.sessionId).toBe(HOSTED);
    expect(getHosted(db, record)?.title).toBe('From the list');
    expect(store.getSession(db, HOSTED)?.givenTitle).toBe('From the list');
    // The Sessions list reads the same name for a record left without a title of its own.
    store.setSession(db, HOSTED, { name: 'Speed up search' });
    db.sqlite.exec(`UPDATE hosted_sessions SET title = 'shop' WHERE id = '${record}'`);
    const row = getHosted(db, record);
    const [listed] = row ? withBoardFacts(db, [toHosted(row)]) : [];
    expect(listed?.boardTitle).toBe('From the list');
    await renameSession(db, record, null);
    expect(store.getSession(db, HOSTED)?.givenTitle).toBeNull();
  });

  test('a record whose Claude session the board does not know, and a session nobody knows', async () => {
    const lone = createHosted(db, {
      cwd: '/Users/me/Work/shop',
      title: null,
      state: 'sleeping',
      origin: 'new',
    }).id;
    const done = await renameSession(db, lone, 'Alone');
    expect(done).toEqual({
      sessionId: null,
      givenTitle: 'Alone',
      hosted: [expect.objectContaining({ id: lone, title: 'Alone' })],
    });
    expect(await renameSession(db, 'c0ffee00-0000-4000-8000-0000000000ff', 'x')).toBeNull();
  });
});
