// A session's prompt cache from its transcript (src/core/cache.ts): each lifetime the transcript
// can record, a request that only read the cache, a subagent's requests, compaction and /clear,
// nothing to go on; then through the indexer, the unread end of a working session's transcript,
// and the API fields (the board's card, the session page, the Sessions page's records). The lines
// are modelled on Claude Code 2.1.33x, trimmed to the fields that matter; the data is invented.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CacheMark,
  CacheTracker,
  cacheStatus,
  FIVE_MINUTES,
  forgetTails,
  ONE_HOUR,
  sessionCaches,
} from '../src/core/cache.ts';
import { type Db, open } from '../src/core/db.ts';
import { Extractor, newState } from '../src/core/extract.ts';
import { createHosted, toHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import * as store from '../src/core/store.ts';
import { parseLine } from '../src/core/transcript.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { BoardResponse, SessionResponse } from '../src/shared/types.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-cache-'));
const CLAUDE = join(HOME, 'claude');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

const CWD = '/Users/me/Work/shop';
const SID = 'cccccccc-1111-4222-8333-444444444444';
const FILE = join(CLAUDE, 'projects', encodeCwd(CWD), `${SID}.jsonl`);
const T = Date.UTC(2026, 11, 7, 9, 0);
const iso = (second: number) => new Date(T + second * 1000).toISOString();

interface Use {
  read?: number;
  write?: number;
  /** The writes by lifetime (usage.cache_creation); absent from older lines. */
  by?: { m5: number; h1: number };
}

const request = (id: string, second: number) => ({
  type: 'api-request',
  sessionId: SID,
  id,
  timestamp: iso(second),
  version: '2.1.333',
  querySource: 'repl_main_thread',
  keep: 12,
});

const reply = (
  msg: string,
  second: number,
  { read = 0, write = 0, by }: Use,
  {
    ref,
    ttl,
    sidechain = false,
    model = 'claude-opus-5-5',
  }: { ref?: string; ttl?: '5m' | '1h'; sidechain?: boolean; model?: string } = {},
) => ({
  parentUuid: 'p',
  isSidechain: sidechain,
  message: {
    model,
    id: msg,
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text: 'Done.' }],
    usage: {
      input_tokens: 2,
      cache_creation_input_tokens: write,
      cache_read_input_tokens: read,
      output_tokens: 40,
      ...(by
        ? { cache_creation: { ephemeral_1h_input_tokens: by.h1, ephemeral_5m_input_tokens: by.m5 } }
        : {}),
    },
  },
  ...(ref ? { requestRef: ref } : {}),
  ...(ttl ? { promptCacheRequested: ttl } : {}),
  type: 'assistant',
  uuid: `a-${msg}-${second}`,
  timestamp: iso(second),
  sessionId: SID,
  version: '2.1.333',
});

const compact = (second: number, postTokens: number) => ({
  parentUuid: null,
  isSidechain: false,
  type: 'system',
  subtype: 'compact_boundary',
  content: 'Conversation compacted',
  timestamp: iso(second),
  compactMetadata: { trigger: 'manual', preTokens: 412_000, postTokens },
});

const clear = (second: number) => ({
  parentUuid: null,
  isSidechain: false,
  type: 'user',
  message: {
    role: 'user',
    content: '<command-name>/clear</command-name>\n<command-message>clear</command-message>',
  },
  timestamp: iso(second),
});

const typed = (second: number, text: string) => ({
  parentUuid: null,
  isSidechain: false,
  type: 'user',
  promptSource: 'typed',
  origin: { kind: 'human' },
  message: { role: 'user', content: text },
  timestamp: iso(second),
});

const jsonl = (values: unknown[]) => values.map((v) => `${JSON.stringify(v)}\n`).join('');

/** The mark after reading the lines in order, as raw bytes. */
function track(values: unknown[]): CacheMark | null {
  const tracker = new CacheTracker();
  for (const v of values) tracker.raw(Buffer.from(JSON.stringify(v)));
  return tracker.mark;
}

describe('the cache a transcript records', () => {
  test('a reply whose writes used one hour lives an hour from the start of its request', () => {
    const mark = track([
      request('r1', 0),
      reply('m1', 40, { read: 709_022, write: 2779, by: { m5: 0, h1: 2779 } }, { ref: 'r1' }),
    ]);
    expect(mark).toEqual({ at: T, lifetimeMs: ONE_HOUR, from: 'written', tokens: 711_801 });
    expect(cacheStatus(mark)).toEqual({
      refreshedAt: T,
      expiresAt: T + ONE_HOUR,
      lifetimeMs: ONE_HOUR,
      lifetimeFrom: 'written',
      tokens: 711_801,
    });
  });

  test('five-minute writes give five minutes, whatever was asked for', () => {
    const mark = track([
      request('r1', 0),
      reply(
        'm1',
        3,
        { read: 50_000, write: 900, by: { m5: 900, h1: 0 } },
        { ref: 'r1', ttl: '1h' },
      ),
    ]);
    expect(mark).toMatchObject({ lifetimeMs: FIVE_MINUTES, from: 'written' });
  });

  test('writes that do not say their lifetime take the one Claude Code asked for', () => {
    const mark = track([reply('m1', 3, { read: 50_000, write: 900 }, { ttl: '1h' })]);
    expect(mark).toMatchObject({ lifetimeMs: ONE_HOUR, from: 'requested' });
  });

  test('with nothing said, five minutes, the API default', () => {
    expect(track([reply('m1', 3, { read: 50_000, write: 900 })])).toMatchObject({
      lifetimeMs: FIVE_MINUTES,
      from: 'default',
    });
  });

  test('a request that only read the cache refreshes it, with the lifetime its entry was written with', () => {
    const mark = track([
      request('r1', 0),
      reply('m1', 4, { read: 60_000, write: 2000, by: { m5: 2000, h1: 0 } }, { ref: 'r1' }),
      request('r2', 200),
      // Asks for an hour, but only reads an entry written for five minutes.
      reply('m2', 230, { read: 62_000, by: { m5: 0, h1: 0 } }, { ref: 'r2', ttl: '1h' }),
    ]);
    expect(mark).toEqual({
      at: T + 200_000,
      lifetimeMs: FIVE_MINUTES,
      from: 'carried',
      tokens: 62_000,
    });
  });

  test("a reply's lines count once; without its api-request line its first line is when it was sent", () => {
    const mark = track([
      typed(0, 'Fix the cart'),
      reply('m1', 30, { read: 40_000, write: 1000, by: { m5: 0, h1: 1000 } }),
      reply('m1', 45, { read: 40_000, write: 1000, by: { m5: 0, h1: 1000 } }),
    ]);
    expect(mark).toEqual({ at: T + 30_000, lifetimeMs: ONE_HOUR, from: 'written', tokens: 41_000 });
  });

  test("a subagent's requests keep their own cache: they never move the main one", () => {
    const main = reply('m1', 10, { read: 80_000, write: 100, by: { m5: 0, h1: 100 } });
    const sub = reply(
      's1',
      600,
      { read: 9000, write: 500, by: { m5: 500, h1: 0 } },
      { sidechain: true, ttl: '5m' },
    );
    expect(track([main, sub])).toMatchObject({ at: T + 10_000, tokens: 80_100 });

    // A subagent's own transcript (beside the session's) has no main cache to follow.
    const extractor = new Extractor(newState(), { agentId: 'a1b2c3' });
    const line = parseLine(JSON.stringify({ ...sub, isSidechain: true }));
    if (line) extractor.line(line);
    expect(extractor.finish().cache).toBeNull();
  });

  test('a synthetic reply, or one that touched no cache, refreshes nothing', () => {
    const first = reply('m1', 10, { read: 80_000, write: 100, by: { m5: 0, h1: 100 } });
    expect(
      track([
        first,
        reply('m2', 400, { read: 0, write: 0 }, { model: '<synthetic>' }),
        reply('m3', 500, { read: 0, write: 0, by: { m5: 0, h1: 0 } }),
      ]),
    ).toMatchObject({ at: T + 10_000 });
  });

  test('after a compaction nothing cached is read again, until the next request writes anew', () => {
    const before = [
      request('r1', 0),
      reply('m1', 5, { read: 400_000, write: 12_000, by: { m5: 0, h1: 12_000 } }, { ref: 'r1' }),
      compact(600, 31_000),
    ];
    expect(cacheStatus(track(before))).toEqual({
      refreshedAt: T + 600_000,
      expiresAt: T + 600_000,
      lifetimeMs: 0,
      lifetimeFrom: 'compacted',
      tokens: 31_000,
    });
    const after = track([
      ...before,
      request('r2', 700),
      reply('m2', 720, { read: 9000, write: 22_000, by: { m5: 0, h1: 22_000 } }, { ref: 'r2' }),
    ]);
    expect(after).toEqual({
      at: T + 700_000,
      lifetimeMs: ONE_HOUR,
      from: 'written',
      tokens: 31_000,
    });
  });

  test('after /clear the new transcript has nothing cached until its first request', () => {
    expect(cacheStatus(track([clear(0), typed(5, 'Start on the coupon')]))).toBeNull();
  });

  test('a transcript without usage gives nothing to go on', () => {
    const bare = reply('m1', 3, {});
    delete (bare.message as { usage?: unknown }).usage;
    expect(track([typed(0, 'Hello'), bare])).toBeNull();
    expect(cacheStatus(null)).toBeNull();
  });
});

// --------------------------------------------------------------- stored and fresh

let db: Db;
let app: ReturnType<typeof createApp>;

const FIRST = [
  typed(0, 'Fix the cart'),
  request('r1', 1),
  reply(
    'm1',
    20,
    { read: 300_000, write: 5000, by: { m5: 0, h1: 5000 } },
    { ref: 'r1', ttl: '1h' },
  ),
];

beforeAll(() => {
  db = open();
  mkdirSync(join(CLAUDE, 'projects', encodeCwd(CWD)), { recursive: true });
  writeFileSync(FILE, jsonl(FIRST));
  store.ensureSession(db, SID, { cwd: CWD });
  app = createApp({ db, hub: new ChangeHub(), webRoot: join(HOME, 'web') });
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

const indexed = { refreshedAt: T + 1000, expiresAt: T + 1000 + ONE_HOUR, tokens: 305_000 };

describe("a session's cache through the indexer and the API", () => {
  test('the indexer stores the mark; the board and the session page send it', async () => {
    indexSession(db, SID, CWD);
    expect(sessionCaches(db, [SID], []).get(SID)).toMatchObject({
      ...indexed,
      lifetimeFrom: 'written',
    });
    const board = (await (await app.request('/api/sessions')).json()) as BoardResponse;
    expect(board.sessions.find((s) => s.id === SID)?.cache).toMatchObject(indexed);
    const page = (await (await app.request(`/api/sessions/${SID}`)).json()) as SessionResponse;
    expect(page.session.cache).toMatchObject(indexed);
  });

  test("a working session's unread lines are newer than the stored mark, read once", () => {
    forgetTails();
    appendFileSync(
      FILE,
      jsonl([
        request('r2', 600),
        reply('m2', 610, { read: 305_000, write: 800, by: { m5: 0, h1: 800 } }, { ref: 'r2' }),
      ]),
    );
    // Not among the sessions to bring up to date: what the indexer stored.
    expect(sessionCaches(db, [SID], []).get(SID)).toMatchObject(indexed);
    expect(sessionCaches(db, [SID]).get(SID)).toMatchObject({
      refreshedAt: T + 600_000,
      expiresAt: T + 600_000 + ONE_HOUR,
      tokens: 305_800,
    });
    // Only what was written since is read next time; a reply still being written waits.
    const next = JSON.stringify(
      reply('m3', 910, { read: 305_800, by: { m5: 0, h1: 0 } }, { ref: 'r3' }),
    );
    appendFileSync(FILE, `${JSON.stringify(request('r3', 900))}\n${next.slice(0, 40)}`);
    expect(sessionCaches(db, [SID]).get(SID)).toMatchObject({ refreshedAt: T + 600_000 });
    appendFileSync(FILE, `${next.slice(40)}\n`);
    expect(sessionCaches(db, [SID]).get(SID)).toMatchObject({
      refreshedAt: T + 900_000,
      lifetimeFrom: 'carried',
      tokens: 305_800,
    });
    // Once the indexer has read them, it stores the same.
    indexSession(db, SID, CWD);
    expect(sessionCaches(db, [SID], []).get(SID)).toMatchObject({
      refreshedAt: T + 900_000,
      lifetimeFrom: 'carried',
    });
  });

  test('a transcript read before caches were followed gets its mark from its end while recent', () => {
    forgetTails();
    db.sqlite.exec(
      `UPDATE activity SET cache_at = NULL, cache_lifetime = NULL, cache_from = NULL,
         cache_tokens = NULL WHERE session_id = '${SID}'`,
    );
    expect(sessionCaches(db, [SID], []).get(SID)).toBeUndefined();
    expect(sessionCaches(db, [SID]).get(SID)).toMatchObject({
      refreshedAt: T + 900_000,
      lifetimeFrom: 'carried',
      tokens: 305_800,
    });
    // Long untouched, it is left as stored.
    forgetTails();
    expect(sessionCaches(db, [SID], [SID], Date.now() + 3 * ONE_HOUR).get(SID)).toBeUndefined();
  });

  test("the Sessions page's record carries its Claude session's cache", () => {
    const hosted = toHosted(
      createHosted(db, {
        cwd: CWD,
        claudeSessionId: SID,
        state: 'running',
        origin: 'new',
        title: null,
      }),
    );
    const bare = toHosted(
      createHosted(db, {
        cwd: CWD,
        claudeSessionId: null,
        state: 'sleeping',
        origin: 'new',
        title: null,
      }),
    );
    const [withCache, without] = withBoardFacts(db, [hosted, bare]);
    expect(withCache?.cache).toMatchObject({ refreshedAt: T + 900_000, lifetimeMs: ONE_HOUR });
    expect(without?.cache).toBeNull();
  });
});
