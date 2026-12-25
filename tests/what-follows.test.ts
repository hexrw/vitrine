// What follows the owner from one device to the next (docs/remote.md, "What follows you"): the read
// marks (src/core/read-marks.ts), the drafts (src/core/kept-drafts.ts), their routes on the terminal
// bridge (src/server/follow-routes.ts) and the events the other open pages hear.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachmentsDir } from '../src/core/attachments.ts';
import { checkStatement, parseRowsQuery } from '../src/core/data.ts';
import { SqliteData } from '../src/core/data-sqlite.ts';
import { open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { forgetDraft, keepDraft, keptDraft, sweepDrafts } from '../src/core/kept-drafts.ts';
import { dbPath } from '../src/core/paths.ts';
import {
  forgetReadMark,
  keepReadMarks,
  listReadMarks,
  sweepReadMarks,
} from '../src/core/read-marks.ts';
import { terminalToken } from '../src/daemon/paths.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import { ChatLive } from '../src/server/chat-live.ts';
import { followsOwner } from '../src/server/follow-routes.ts';
import { type BridgeSocket, TerminalBridge } from '../src/server/terminals.ts';
import { DRAFT_TEXT_MAX, MASTER_DRAFT } from '../src/shared/kept-draft.ts';
import type {
  HostedSessionsResponse,
  KeptDraftResponse,
  KeptPreparedPrompt,
  ReadMarksResponse,
} from '../src/shared/types.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-what-follows-')));
process.env.VITRINE_HOME = join(root, 'data');
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
const socketBefore = process.env.VITRINE_SESSIONS_SOCKET;
process.env.VITRINE_SESSIONS_SOCKET = join(root, 'none.sock');

const db = open();
const live = new ChatLive();
const hub = new ChangeHub(1);
let server: Bun.Server<BridgeSocket>;
let base = '';
let kiln = '';
let glaze = '';

const told: { name: string; data: unknown }[] = [];
let changes = 0;

beforeAll(() => {
  kiln = createHosted(db, { cwd: '/Users/me/kiln', state: 'sleeping', origin: 'new' }).id;
  glaze = createHosted(db, { cwd: '/Users/me/glaze', state: 'sleeping', origin: 'new' }).id;
  hub.onTold((name, data) => told.push({ name, data }));
  hub.subscribe(() => {
    changes += 1;
  });
  const app = createApp({ db, hub, chat: live });
  const bridge = new TerminalBridge({
    db,
    host: '127.0.0.1',
    boardToken: () => undefined,
    // This process asks as the owner's page does; owner-only.test.ts asks as a session.
    vaultFindSession: async () => null,
    chat: live,
    hub,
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
  hub.close();
  server?.stop(true);
  db.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  db.sqlite.exec(
    "DELETE FROM read_marks; DELETE FROM chat_drafts; DELETE FROM owner_marks WHERE name = 'home'; UPDATE owner_marks SET at = 1000 WHERE name = 'since';",
  );
  told.length = 0;
  changes = 0;
});

const call = (
  method: string,
  path: string,
  body?: unknown,
  token: string | null = terminalToken(),
) =>
  fetch(`${base}/api/hosted-sessions${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token === null ? {} : { 'X-Vitrine-Token': token }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const prepared = (id: string, text: string): KeptPreparedPrompt => ({ id, text, files: [], at: 1 });

describe('read marks', () => {
  test('a later look wins, an earlier one changes nothing, one ahead of now counts as now', () => {
    const now = 1_000_000;
    keepReadMarks(db, { now, sessions: { [kiln]: 500_000 } }, now);
    const earlier = keepReadMarks(db, { now, sessions: { [kiln]: 400_000 } }, now);
    expect(earlier.moved).toEqual({ sessions: {}, home: null });
    expect(earlier.marks.sessions).toEqual({ [kiln]: 500_000 });
    keepReadMarks(db, { now, sessions: { [glaze]: now + 60_000 }, home: 600_000 }, now);
    expect(listReadMarks(db)).toEqual({
      sessions: { [kiln]: 500_000, [glaze]: now },
      since: 1000,
      home: 600_000,
    });
  });

  test('a device whose clock is behind marks by this clock', () => {
    const now = 10_000_000;
    const behind = now - 120_000;
    const { marks } = keepReadMarks(
      db,
      { now: behind, sessions: { [kiln]: behind - 3000 }, home: behind },
      now,
    );
    expect(marks.sessions).toEqual({ [kiln]: now - 3000 });
    expect(marks.home).toBe(now);
  });

  test('a browser’s own beginning counts only when it is earlier', () => {
    expect(keepReadMarks(db, { now: 9000, since: 5000 }, 9000).marks.since).toBe(1000);
    expect(keepReadMarks(db, { now: 9000, since: 400 }, 9000).marks.since).toBe(400);
  });

  test('a session Vitrine does not have gets no mark, and a mark without its session is swept', () => {
    const { marks } = keepReadMarks(db, { now: 9000, sessions: { 'no-such': 8000 } }, 9000);
    expect(marks.sessions).toEqual({});
    db.sqlite.exec("INSERT INTO read_marks (hosted_id, seen_at) VALUES ('gone', 5)");
    keepReadMarks(db, { now: 9000, sessions: { [kiln]: 8000 } }, 9000);
    sweepReadMarks(db);
    expect(Object.keys(listReadMarks(db).sessions)).toEqual([kiln]);
  });

  test('the route keeps them, the list carries them, the other pages hear and ask nothing again', async () => {
    const now = Date.now();
    const answer = await call('POST', '/read-marks', { now, sessions: { [kiln]: now - 5000 } });
    expect(answer.status).toBe(200);
    const { marks } = (await answer.json()) as ReadMarksResponse;
    const at = marks.sessions[kiln] ?? 0;
    expect(Math.abs(at - (now - 5000))).toBeLessThan(2000);
    const list = (await (await call('GET', '')).json()) as HostedSessionsResponse;
    expect(list.readMarks?.sessions).toEqual({ [kiln]: at });
    expect(told).toEqual([{ name: 'read', data: { sessions: { [kiln]: at }, home: null } }]);
    // The same mark again moves nothing, so nobody hears of it.
    await call('POST', '/read-marks', { now, sessions: { [kiln]: now - 60_000 } });
    expect(told).toHaveLength(1);
    await Bun.sleep(20);
    expect(changes).toBe(0);
  });

  test('the route needs the token and a body it can read', async () => {
    expect((await call('POST', '/read-marks', { now: 1 }, null)).status).toBe(403);
    expect((await call('POST', '/read-marks', { sessions: {} })).status).toBe(400);
    expect((await call('POST', '/read-marks', { now: 1, sessions: [1] })).status).toBe(400);
  });
});

describe('drafts', () => {
  test('saved, read back, and gone once empty; the version moves only with the text or its files', () => {
    const first = keepDraft(db, kiln, { page: 'mac-1', text: 'Fire the', caret: 4 }, 5000);
    expect(first).toEqual({
      draft: {
        text: 'Fire the',
        caret: 4,
        files: [],
        prepared: [],
        textAt: 5000,
        page: 'mac-1',
      },
      changed: true,
    });
    // The same text saved by another page is still the first one's.
    const caret = keepDraft(db, kiln, { page: 'phone-1', text: 'Fire the', caret: 8 }, 6000);
    expect([caret.changed, caret.draft?.textAt, caret.draft?.caret]).toEqual([false, 5000, 8]);
    expect(caret.draft?.page).toBe('mac-1');
    // Two changes in one millisecond are two versions.
    expect(keepDraft(db, kiln, { text: 'Fire the kiln' }, 5000).draft?.textAt).toBe(5001);
    expect(keptDraft(db, glaze)).toBeNull();
    expect(keepDraft(db, kiln, { text: '' }, 7000)).toEqual({ draft: null, changed: true });
    expect(keepDraft(db, kiln, { text: '' }, 8000)).toEqual({ draft: null, changed: false });
    expect(db.sqlite.query('SELECT count(*) AS n FROM chat_drafts').get()).toEqual({ n: 0 });
  });

  test('the box and the prepared prompts are saved apart; one set aside elsewhere stays', () => {
    keepDraft(db, kiln, { text: 'typing', prepared: [prepared('a', 'one')], known: ['a'] }, 10);
    // A page that never had `a` sets its own aside: both stay, its own first.
    const both = keepDraft(db, kiln, { prepared: [prepared('b', 'two')], known: ['b'] }, 20);
    expect(both.draft?.prepared.map((p) => p.id)).toEqual(['b', 'a']);
    expect([both.draft?.text, both.draft?.textAt]).toEqual(['typing', 10]);
    // A page that had both and sent one leaves the other.
    const sent = keepDraft(db, kiln, { prepared: [prepared('a', 'one')], known: ['a', 'b'] }, 30);
    expect(sent.draft?.prepared.map((p) => p.id)).toEqual(['a']);
    expect(keepDraft(db, kiln, { text: 'more' }, 40).draft?.prepared).toHaveLength(1);
  });

  test('a file is one the server keeps for that session, at its own path; one gone is not offered', () => {
    const name = '20260110-101500-abcd2345.png';
    mkdirSync(attachmentsDir(kiln), { recursive: true });
    writeFileSync(join(attachmentsDir(kiln), name), 'x');
    const file = (over: object) => ({
      path: '/Users/me/.ssh/id',
      name,
      original: 'kiln.png',
      bytes: 1,
      ...over,
    });
    const { draft } = keepDraft(db, kiln, {
      text: 'look',
      files: [file({}), file({ name: '../../secret' }), file({ name: name.replace('a', 'b') })],
    });
    expect(draft?.files).toEqual([
      { path: join(attachmentsDir(kiln), name), name, original: 'kiln.png', bytes: 1 },
    ]);
  });

  test('swept after 30 days, and when the session is gone', () => {
    const day = 86_400_000;
    keepDraft(db, kiln, { text: 'old' }, 1000);
    keepDraft(db, glaze, { text: 'new' }, 40 * day);
    db.sqlite.exec(
      `INSERT INTO chat_drafts (hosted_id, text, updated_at) VALUES ('gone', 'x', ${40 * day})`,
    );
    // The Master page's belongs to no session: only its age takes it.
    keepDraft(db, MASTER_DRAFT, { text: 'for the master' }, 40 * day);
    sweepDrafts(db, 41 * day);
    expect(db.sqlite.query('SELECT hosted_id AS id FROM chat_drafts ORDER BY id').all()).toEqual(
      [{ id: glaze }, { id: MASTER_DRAFT }].sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
    sweepDrafts(db, 80 * day);
    expect(keptDraft(db, MASTER_DRAFT)).toBeNull();
  });

  test('the routes save and read it; the event names the session and the page, never the text', async () => {
    const path = `/${kiln}/chat/kept-draft`;
    expect(await (await call('GET', path)).json()).toEqual({ draft: null });
    const put = await call('PUT', path, { page: 'mac-1', text: 'Check the glaze', caret: 5 });
    expect(put.status).toBe(200);
    const read = (await (await call('GET', path)).json()) as KeptDraftResponse;
    expect([read.draft?.text, read.draft?.caret]).toEqual(['Check the glaze', 5]);
    expect(told).toEqual([{ name: 'draft', data: { id: kiln, page: 'mac-1' } }]);
    await Bun.sleep(20);
    expect(changes).toBe(0);
  });

  test('the Master page’s draft is on the same routes, with the sessions picked in it', async () => {
    const path = `/${MASTER_DRAFT}/chat/kept-draft`;
    expect(await (await call('GET', path)).json()).toEqual({ draft: null });
    const save = { page: 'mac-1', text: 'Ask both', picks: [kiln, 7, kiln, glaze, ''] };
    expect((await call('PUT', path, save)).status).toBe(200);
    const read = (await (await call('GET', path)).json()) as KeptDraftResponse;
    expect([read.draft?.text, read.draft?.picks]).toEqual(['Ask both', [kiln, glaze]]);
    expect(told).toEqual([{ name: 'draft', data: { id: MASTER_DRAFT, page: 'mac-1' } }]);
    expect(followsOwner(`/api/hosted-sessions${path}`)).toBe(true);
    expect((await call('GET', path, undefined, null)).status).toBe(403);
    // Another session picked is another version; sent, nothing is left of it.
    const at = read.draft?.textAt ?? 0;
    const fewer = keepDraft(db, MASTER_DRAFT, { text: 'Ask both', picks: [kiln] });
    expect(fewer.changed).toBe(true);
    expect(fewer.draft?.textAt).toBeGreaterThan(at);
    expect(keepDraft(db, MASTER_DRAFT, { text: '' }).draft).toBeNull();
    expect(db.sqlite.query('SELECT count(*) AS n FROM chat_drafts').get()).toEqual({ n: 0 });
  });

  test('the routes need the token, a session, a page and a text not too long', async () => {
    const path = `/${kiln}/chat/kept-draft`;
    expect((await call('GET', path, undefined, null)).status).toBe(403);
    expect((await call('PUT', path, { page: 'a', text: 'x' }, null)).status).toBe(403);
    expect((await call('GET', '/no-such-session/chat/kept-draft')).status).toBe(404);
    expect((await call('PUT', path, { text: 'x' })).status).toBe(400);
    expect((await call('PUT', path, { page: 'a' })).status).toBe(400);
    const long = await call('PUT', path, { page: 'a', text: 'x'.repeat(DRAFT_TEXT_MAX + 1) });
    expect(long.status).toBe(413);
  });

  test('no command reads one: vitrine sql refuses the table however it is named, the Data page masks it', () => {
    keepDraft(db, kiln, { text: 'mine alone' });
    for (const sql of [
      'SELECT text AS t FROM chat_drafts',
      'SELECT * FROM "Chat_Drafts"',
      'WITH d AS (SELECT * FROM [chat_drafts]) SELECT * FROM d',
      'SELECT * FROM (SELECT * FROM (SELECT * FROM `chat_drafts`))',
      'SELECT s.id, (SELECT text FROM main.chat_drafts d WHERE d.hosted_id = s.id) FROM hosted_sessions s',
    ]) {
      expect(checkStatement(sql)).toEqual({
        error: 'chat_drafts is not read here: a draft is its writer’s until it is sent',
      });
    }
    // Nor the file's raw pages, which name no table.
    expect(checkStatement('SELECT data FROM sqlite_dbpage')).toMatchObject({
      error: expect.stringContaining('sqlite_dbpage is not read here'),
    });
    const source = new SqliteData(dbPath());
    const table = source.table('chat_drafts');
    source.close();
    if (!table) throw new Error('no chat_drafts');
    expect(table.columns.filter((c) => c.masked).map((c) => c.name)).toEqual([
      'text',
      'files',
      'prepared',
      'picks',
    ]);
    // Which rows come back, or their order, would tell what a hidden column holds.
    for (const query of ['filter=text:like:mine', 'filter=prepared:notnull', 'sort=text']) {
      expect(() => parseRowsQuery(new URLSearchParams(query), table)).toThrow(/is hidden here/);
    }
    expect(parseRowsQuery(new URLSearchParams('sort=updated_at'), table).sort).toBe('updated_at');
  });
});

test('the event stream sends them as events of their own beside change', async () => {
  const abort = new AbortController();
  const stream = await fetch(`${base}/api/events`, { signal: abort.signal });
  const reader = stream.body?.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const until = async (part: string) => {
    while (!text.includes(part)) {
      const next = await reader?.read();
      if (!next || next.done) throw new Error(`the stream ended before ${part}`);
      text += decoder.decode(next.value);
    }
  };
  await until(': connected');
  await call('PUT', `/${glaze}/chat/kept-draft`, { page: 'phone-1', text: 'hello' });
  await until(`event: draft\ndata: {"id":"${glaze}","page":"phone-1"}`);
  expect(text).not.toContain('hello');
  expect(text).not.toContain('event: change');
  abort.abort();
});

test('only marks and drafts are left out of a device’s record', () => {
  expect(followsOwner('/api/hosted-sessions/read-marks')).toBe(true);
  expect(followsOwner(`/api/hosted-sessions/${kiln}/chat/kept-draft`)).toBe(true);
  expect(followsOwner(`/api/hosted-sessions/${kiln}/chat/prompt`)).toBe(false);
  expect(followsOwner(`/api/hosted-sessions/${kiln}/chat/draft/take`)).toBe(false);
});

test('a session removed takes its mark and its draft with it', () => {
  // No daemon answers here, so the record cannot go through the route: what it calls after.
  keepReadMarks(db, { now: 9000, sessions: { [kiln]: 8000, [glaze]: 8000 } }, 9000);
  keepDraft(db, kiln, { text: 'gone with it' });
  keepDraft(db, glaze, { text: 'stays' });
  forgetReadMark(db, kiln);
  forgetDraft(db, kiln);
  expect(Object.keys(listReadMarks(db).sessions)).toEqual([glaze]);
  expect(keptDraft(db, kiln)).toBeNull();
  expect(keptDraft(db, glaze)?.text).toBe('stays');
});
