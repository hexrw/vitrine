// Threads (src/core/session-links.ts, src/core/lineage.ts): what a transcript's head says a
// session was branched from, in both shapes Claude Code writes; the links kept, the thread they
// make, and what the sessions' rows, a session's page and the indexer do with them. Every
// transcript here is made up, in the measured shape.

import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createHosted, toHosted } from '../src/core/hosted.ts';
import { withBoardFacts } from '../src/core/hosted-rows.ts';
import { encodeCwd, Indexer } from '../src/core/indexer.ts';
import { readLineage } from '../src/core/lineage.ts';
import { removeSessions } from '../src/core/removal.ts';
import {
  branchesOf,
  learnLineage,
  linkFromHook,
  parentOf,
  recordLink,
  threadFacts,
  threadOf,
} from '../src/core/session-links.ts';
import * as store from '../src/core/store.ts';
import { ChangeHub, createApp } from '../src/server/app.ts';
import type { SessionResponse } from '../src/shared/types.ts';
import { jsonl, lines, T0 } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-session-links-'));
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'claude');

const CWD = '/Users/me/Work/shop';
const DIR = join(HOME, 'claude', 'projects', encodeCwd(CWD));
mkdirSync(DIR, { recursive: true });
const db: Db = open();

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

let made = 0;
/** A made-up session id, one per call. */
const sid = () => `aaaaaaaa-7777-4000-8000-${String(++made).padStart(12, '0')}`;

const MIN = 60_000;

/** A line as the Agent SDK's forkSession copies it. */
const sdkCopy = (line: object, from: string, messageUuid: string) => ({
  ...line,
  forkedFrom: { sessionId: from, messageUuid },
});
/** A reply as the command line's --fork-session copies it. */
const cliCopy = (line: object, from: string) => ({ ...line, requestSessionId: from });

const pathOf = (id: string) => join(DIR, `${id}.jsonl`);
const write = (id: string, rows: unknown[]) => writeFileSync(pathOf(id), jsonl(rows));

describe("a transcript's head", () => {
  test('a branch made by the command line names the session its replies were made in', () => {
    const [parent, id] = [sid(), sid()];
    const L = lines({ sessionId: id, cwd: CWD });
    write(id, [
      L.typed(0, 'Make the cart round prices'),
      cliCopy(L.said(1, 'm1', 'Rounded.'), parent),
      L.typed(2, 'And the total'),
      cliCopy(L.said(3, 'm2', 'Done.'), parent),
      L.typed(10, 'Try the other layout'),
      L.said(11, 'm3', 'Trying.'),
    ]);
    expect(readLineage(pathOf(id), id)).toEqual({
      lineage: { parentId: parent, atUuid: 'a-3', branchedAt: T0 + 11 * MIN },
      settled: true,
    });
  });

  test('a branch made by the Agent SDK says it on every copied line, the last one copied counts', () => {
    const [parent, elsewhere, id] = [sid(), sid(), sid()];
    const L = lines({ sessionId: id, cwd: CWD });
    write(id, [
      { type: 'custom-title', customTitle: 'Cart prices (fork)', sessionId: id },
      sdkCopy(L.typed(0, 'Make the cart round prices'), parent, 'p-0'),
      // The parent was a branch itself: its earliest replies still name the first session.
      sdkCopy(cliCopy(L.said(1, 'm1', 'Rounded.'), elsewhere), parent, 'p-1'),
      L.typed(5, 'Try the other layout'),
      L.said(6, 'm2', 'Trying.'),
    ]);
    expect(readLineage(pathOf(id), id)).toEqual({
      lineage: { parentId: parent, atUuid: 'p-1', branchedAt: T0 + 6 * MIN },
      settled: true,
    });
  });

  test('a branch of a branch names its own parent, the last copied reply, not the first session', () => {
    const [first, parent, id] = [sid(), sid(), sid()];
    const L = lines({ sessionId: id, cwd: CWD });
    write(id, [
      L.typed(0, 'Make the cart round prices'),
      cliCopy(L.said(1, 'm1', 'Rounded.'), first),
      cliCopy(L.said(3, 'm2', 'The other layout.'), parent),
      L.typed(4, 'A third one'),
      L.said(5, 'm3', 'Trying.'),
    ]);
    expect(readLineage(pathOf(id), id).lineage?.parentId).toBe(parent);
    // The same when the first copy was the Agent SDK's.
    const again = sid();
    write(again, [
      sdkCopy(L.typed(0, 'Make the cart round prices'), first, 'p-0'),
      sdkCopy(L.said(1, 'm1', 'Rounded.'), first, 'p-1'),
      cliCopy(L.said(3, 'm2', 'The other layout.'), parent),
      L.said(5, 'm3', 'Trying.'),
    ]);
    expect(readLineage(pathOf(again), again).lineage?.parentId).toBe(parent);
  });

  test('a plain session, and one whose text only mentions the marks, is no branch', () => {
    const id = sid();
    const L = lines({ sessionId: id, cwd: CWD });
    write(id, [
      L.typed(0, 'What is "forkedFrom" and "requestSessionId"?'),
      cliCopy(L.said(1, 'm1', 'Fields.'), id),
      cliCopy(L.said(2, 'm2', 'Never read: the first reply was its own.'), sid()),
    ]);
    expect(readLineage(pathOf(id), id)).toEqual({ lineage: null, settled: true });
  });

  test('is read again while the session has no reply of its own, or no file', () => {
    const [parent, id] = [sid(), sid()];
    const L = lines({ sessionId: id, cwd: CWD });
    expect(readLineage(pathOf(id), id)).toEqual({ lineage: null, settled: false });
    write(id, [L.typed(0, 'Make the cart round prices')]);
    expect(readLineage(pathOf(id), id)).toEqual({ lineage: null, settled: false });
    write(id, [
      L.typed(0, 'Make the cart round prices'),
      cliCopy(L.said(1, 'm1', 'Rounded.'), parent),
    ]);
    expect(readLineage(pathOf(id), id)).toMatchObject({
      lineage: { parentId: parent, atUuid: 'a-1' },
      settled: false,
    });
  });

  test('reading stops at the bound, and then does not claim to know the last message copied', () => {
    const [parent, id] = [sid(), sid()];
    const L = lines({ sessionId: id, cwd: CWD });
    const long = 'make the cart total right '.repeat(4000);
    write(
      id,
      Array.from({ length: 6 }, (_, n) => cliCopy(L.said(n, `m${n}`, long), parent)),
    );
    expect(readLineage(pathOf(id), id, 1 << 17)).toMatchObject({
      lineage: { parentId: parent, atUuid: null },
      settled: true,
    });
  });
});

describe('the links kept', () => {
  const link = (sessionId: string, parentId: string, createdAt = 1) =>
    recordLink(db, { sessionId, parentId, learned: 'transcript', createdAt });

  test('a thread is the same from any of its sessions, its branches in the order made', () => {
    const [head, one, two, deep] = [sid(), sid(), sid(), sid()];
    expect(link(two, head, 20)).toBe(true);
    expect(link(one, head, 10)).toBe(true);
    expect(link(deep, one, 30)).toBe(true);
    expect(parentOf(db, head)).toBeNull();
    expect(parentOf(db, deep)).toMatchObject({ parentId: one, rootId: head });
    expect(branchesOf(db, head).map((l) => l.sessionId)).toEqual([one, two]);
    for (const id of [head, one, two, deep]) {
      const thread = threadOf(db, id);
      expect(thread?.rootId).toBe(head);
      expect(thread?.branches.map((l) => l.sessionId)).toEqual([one, two, deep]);
    }
    expect(threadOf(db, sid())).toBeNull();
  });

  test('an older link learned later moves the whole thread under the older root', () => {
    const [first, middle, leaf, tip] = [sid(), sid(), sid(), sid()];
    link(leaf, middle, 20);
    link(tip, leaf, 30);
    expect(parentOf(db, tip)?.rootId).toBe(middle);
    link(middle, first, 10);
    for (const id of [middle, leaf, tip]) expect(parentOf(db, id)?.rootId).toBe(first);
  });

  test('the first that knows wins; a missing message is filled in, a transcript corrects itself', () => {
    const [a, b, id] = [sid(), sid(), sid()];
    recordLink(db, { sessionId: id, parentId: a, learned: 'hook' });
    expect(link(id, b)).toBe(false);
    expect(parentOf(db, id)).toMatchObject({ parentId: a, learned: 'hook', atUuid: null });
    const same = { sessionId: id, parentId: a, atUuid: 'a-3', learned: 'transcript' } as const;
    expect(recordLink(db, same)).toBe(true);
    expect(recordLink(db, same)).toBe(false);
    expect(parentOf(db, id)).toMatchObject({ learned: 'hook', atUuid: 'a-3' });

    const [other, child] = [sid(), sid()];
    link(other, a);
    link(child, other);
    expect(link(other, b)).toBe(true);
    expect(parentOf(db, child)?.rootId).toBe(b);
  });

  test('a session never becomes its own ancestor', () => {
    const [a, b, c] = [sid(), sid(), sid()];
    expect(link(a, a)).toBe(false);
    link(b, a);
    link(c, b);
    expect(link(a, c)).toBe(false);
    expect(parentOf(db, a)).toBeNull();
  });

  test('two transcripts that name each other make one link, and the thread is read to its end', () => {
    const [a, b] = [sid(), sid()];
    const heads = [
      [a, b],
      [b, a],
    ] as const;
    for (const [id, other] of heads) {
      write(id, [cliCopy(lines({ sessionId: id, cwd: CWD }).said(1, 'm1', 'Rounded.'), other)]);
    }
    expect(heads.map(([id]) => learnLineage(db, id, pathOf(id)).changed)).toEqual([true, false]);
    expect(threadOf(db, a)).toMatchObject({ rootId: b, branches: [{ sessionId: a }] });
    expect(threadFacts(db, b).branchOf).toBeNull();
  });

  test('going on after /clear makes no thread', () => {
    const [before, after, branch] = [sid(), sid(), sid()];
    recordLink(db, { sessionId: after, parentId: before, kind: 'clear', learned: 'hook' });
    expect(parentOf(db, after)).toBeNull();
    expect(threadOf(db, before)).toBeNull();
    link(branch, after);
    expect(parentOf(db, branch)?.rootId).toBe(after);
  });
});

describe("the SessionStart hook's word on a fork", () => {
  test('the session its terminal ran until now is the parent, the head adds the message', () => {
    const [parent, id] = [sid(), sid()];
    const L = lines({ sessionId: id, cwd: CWD });
    write(id, [cliCopy(L.said(1, 'm1', 'Rounded.'), parent)]);
    linkFromHook(db, { sessionId: id, transcriptPath: pathOf(id), previousId: parent });
    expect(parentOf(db, id)).toMatchObject({ parentId: parent, atUuid: 'a-1', learned: 'hook' });
  });

  test('without a terminal the head says it; with neither nothing is recorded', () => {
    const [parent, id, unknown] = [sid(), sid(), sid()];
    const L = lines({ sessionId: id, cwd: CWD });
    write(id, [cliCopy(L.said(1, 'm1', 'Rounded.'), parent)]);
    linkFromHook(db, { sessionId: id, transcriptPath: pathOf(id), previousId: null });
    expect(parentOf(db, id)).toMatchObject({ parentId: parent, learned: 'transcript' });
    const none = { sessionId: unknown, transcriptPath: pathOf(unknown), previousId: null };
    expect(linkFromHook(db, none)).toBe(false);
  });
});

describe('the indexer', () => {
  const indexed = async (ids: readonly string[]) => {
    const told: string[] = [];
    const indexer = new Indexer({
      db,
      onChange: (changed) => told.push(...changed),
      pauseMs: 0,
      batchMs: 1,
    });
    for (const id of ids) indexer.request(id, CWD);
    await indexer.idle();
    await Bun.sleep(30);
    indexer.stop();
    return told;
  };
  const readOnce = (id: string) =>
    db.sqlite.query('SELECT count(*) AS n FROM lineage_reads WHERE session_id = ?').get(id);

  test('links a branch as it first reads it, and reads a head to its end only once', async () => {
    const [parent, id, plain] = [sid(), sid(), sid()];
    const L = lines({ sessionId: id, cwd: CWD });
    write(id, [
      L.typed(0, 'Make the cart round prices'),
      cliCopy(L.said(1, 'm1', 'Rounded.'), parent),
      L.said(2, 'm2', 'Trying.'),
    ]);
    const P = lines({ sessionId: plain, cwd: CWD });
    write(plain, [P.typed(0, 'Check the cart'), P.said(1, 'm1', 'Checked.')]);
    for (const s of [id, plain]) store.ensureSession(db, s, { cwd: CWD });
    expect(await indexed([id, plain])).toContain(id);
    expect(parentOf(db, id)).toMatchObject({ parentId: parent, learned: 'transcript' });
    expect(parentOf(db, plain)).toBeNull();
    expect(readOnce(id)).toEqual({ n: 1 });
    expect(readOnce(plain)).toEqual({ n: 1 });
  });

  test('the backfill comes to a session read before threads were kept', async () => {
    const [parent, id] = [sid(), sid()];
    const L = lines({ sessionId: id, cwd: CWD });
    write(id, [cliCopy(L.said(1, 'm1', 'Rounded.'), parent), L.said(2, 'm2', 'Trying.')]);
    store.ensureSession(db, id, { cwd: CWD });
    await indexed([id]);
    db.sqlite.query('DELETE FROM session_links WHERE session_id = ?').run(id);
    db.sqlite.query('DELETE FROM lineage_reads WHERE session_id = ?').run(id);
    db.sqlite.query("UPDATE sessions SET status = 'ended' WHERE id = ?").run(id);
    // A live session starts the reading; the backfill follows it.
    const live = sid();
    write(live, [lines({ sessionId: live, cwd: CWD }).typed(0, 'Check the cart')]);
    store.ensureSession(db, live, { cwd: CWD });
    db.sqlite.query("UPDATE sessions SET status = 'idle' WHERE id = ?").run(live);
    const indexer = new Indexer({ db, pauseMs: 0, backfillPauseMs: 0, backfillDays: 36_500 });
    indexer.setClients(1);
    for (let n = 0; n < 200 && !parentOf(db, id); n++) await Bun.sleep(10);
    indexer.stop();
    expect(parentOf(db, id)?.parentId).toBe(parent);
  });
});

describe('what pages show', () => {
  const hosted = (claudeSessionId: string, title: string) =>
    createHosted(db, { cwd: CWD, title, claudeSessionId, state: 'sleeping', origin: 'new' });

  test('a row says what it was branched from; every other row is as before', () => {
    const [head, branch, deep, stray, gone] = [sid(), sid(), sid(), sid(), sid()];
    recordLink(db, { sessionId: branch, parentId: head, learned: 'transcript', createdAt: 5 });
    recordLink(db, { sessionId: deep, parentId: branch, learned: 'transcript', createdAt: 6 });
    recordLink(db, { sessionId: stray, parentId: gone, learned: 'transcript', createdAt: 7 });
    const rows = [
      hosted(head, 'Cart prices'),
      hosted(branch, 'The other layout'),
      hosted(deep, 'A third one'),
      hosted(stray, 'From another Mac'),
    ].map((r) => toHosted(r));
    const [a, b, c, d] = withBoardFacts(db, rows, 1000, () => new Map());
    expect(a).not.toHaveProperty('parentId');
    expect(b).toMatchObject({
      parentId: head,
      branchOf: { id: head, title: 'Cart prices' },
      threadRoot: head,
      branchedAt: 5,
    });
    expect(c).toMatchObject({
      parentId: branch,
      branchOf: { id: branch, title: 'The other layout' },
      threadRoot: head,
    });
    expect(d).toMatchObject({ parentId: gone, branchOf: { id: gone, title: null } });
  });

  test("a session's page has what it was branched from and its branches", async () => {
    const [head, one, two] = [sid(), sid(), sid()];
    store.ensureSession(db, head, { cwd: CWD, name: 'Cart prices' });
    store.ensureSession(db, one, { cwd: CWD, name: 'The other layout' });
    store.ensureSession(db, two, { cwd: CWD, name: 'Without the cache' });
    recordLink(db, { sessionId: two, parentId: head, learned: 'transcript', createdAt: 20 });
    recordLink(db, { sessionId: one, parentId: head, learned: 'transcript', createdAt: 10 });
    const app = createApp({ db, hub: new ChangeHub(), webRoot: join(HOME, 'no-web') });
    const page = async (id: string) =>
      (await (await app.request(`/api/sessions/${id}`)).json()) as SessionResponse;
    expect(await page(head)).toMatchObject({
      branchOf: null,
      branches: [
        { id: one, title: 'The other layout' },
        { id: two, title: 'Without the cache' },
      ],
    });
    expect(await page(one)).toMatchObject({
      branchOf: { id: head, title: 'Cart prices' },
      branches: [],
    });
  });

  test('after a rewind the copy stands in the place of the session before it', async () => {
    const [root, was, first, now, branch] = [sid(), sid(), sid(), sid(), sid()];
    for (const [id, name] of [
      [root, 'Cart'],
      [was, 'Cart prices'],
      [first, 'Cart prices'],
      [now, 'Cart prices'],
      [branch, 'The other layout'],
    ] as const) {
      store.ensureSession(db, id, { cwd: CWD, name });
    }
    const link = { learned: 'vitrine', kind: 'rewind' } as const;
    recordLink(db, { sessionId: was, parentId: root, learned: 'vitrine', createdAt: 1 });
    recordLink(db, { sessionId: branch, parentId: was, learned: 'vitrine', createdAt: 2 });
    recordLink(db, { ...link, sessionId: first, parentId: was, createdAt: 3 });
    recordLink(db, { ...link, sessionId: now, parentId: first, createdAt: 4 });
    const rows = [hosted(now, 'Cart prices'), hosted(branch, 'The other layout')];
    const [a, b] = withBoardFacts(
      db,
      rows.map((r) => toHosted(r)),
      1000,
      () => new Map(),
    );
    // It is a branch of what the session before it was, and that one's branches are its own.
    expect(a).toMatchObject({
      parentId: root,
      branchedAt: 1,
      rewoundFrom: [
        { id: first, title: 'Cart prices', at: 4 },
        { id: was, title: 'Cart prices', at: 3 },
      ],
    });
    expect(b).toMatchObject({ parentId: now, branchOf: { id: now, title: 'Cart prices' } });
    expect(b).not.toHaveProperty('rewoundFrom');

    // On the pages: where it went on, and what it was before.
    expect(threadFacts(db, was)).toEqual({
      branchOf: { id: root, title: 'Cart' },
      branches: [{ id: branch, title: 'The other layout' }],
      rewoundTo: { id: first, title: 'Cart prices', at: 3 },
    });
    expect(threadFacts(db, now)).toEqual({
      branchOf: null,
      branches: [],
      rewoundFrom: [
        { id: first, title: 'Cart prices', at: 4 },
        { id: was, title: 'Cart prices', at: 3 },
      ],
    });
  });

  test('a session rewound from the first of its thread heads the thread', () => {
    const [head, branch, now] = [sid(), sid(), sid()];
    recordLink(db, { sessionId: branch, parentId: head, learned: 'vitrine', createdAt: 1 });
    recordLink(db, {
      sessionId: now,
      parentId: head,
      kind: 'rewind',
      learned: 'vitrine',
      createdAt: 2,
    });
    const rows = [hosted(now, 'Cart prices'), hosted(branch, 'The other layout')];
    const [a, b] = withBoardFacts(
      db,
      rows.map((r) => toHosted(r)),
      1000,
      () => new Map(),
    );
    expect(a).not.toHaveProperty('parentId');
    expect(b).toMatchObject({ parentId: now, threadRoot: now });
  });

  test('a parent removed for good stays named by its id, a removed branch is gone', () => {
    const [head, branch] = [sid(), sid()];
    for (const id of [head, branch]) {
      store.ensureSession(db, id, { cwd: CWD, name: 'Cart prices' });
      db.sqlite.query("UPDATE sessions SET status = 'ended', archived = 1 WHERE id = ?").run(id);
    }
    recordLink(db, { sessionId: branch, parentId: head, learned: 'transcript' });
    removeSessions(db, [head]);
    expect(threadFacts(db, branch).branchOf).toEqual({ id: head, title: null });
    removeSessions(db, [branch]);
    expect(parentOf(db, branch)).toBeNull();
  });
});
