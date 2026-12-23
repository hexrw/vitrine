import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { encodeCwd, indexSession } from '../src/core/indexer.ts';
import { dbPath, HOST } from '../src/core/paths.ts';
import { CLASSIFIER_FOLDER, importHistory, syncLive } from '../src/core/sessions.ts';
import * as store from '../src/core/store.ts';
import { child } from './run-cli.ts';
import { jsonl, T0, lines as transcript } from './transcript-lines.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-sessions-'));
const CLAUDE = join(HOME, 'claude');
const LIVE = join(CLAUDE, 'sessions');
process.env.VITRINE_HOME = HOME;
process.env.CLAUDE_CONFIG_DIR = CLAUDE;

let db: Db;
let dead = 0;

beforeAll(async () => {
  mkdirSync(LIVE, { recursive: true });
  db = open();
  const proc = Bun.spawn(['true']);
  await proc.exited;
  dead = proc.pid;
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

function live(file: string, record: Record<string, unknown>): void {
  writeFileSync(join(LIVE, file), JSON.stringify(record));
}

function writes(): number {
  return (db.sqlite.query('SELECT total_changes() AS n').get() as { n: number }).n;
}

const A = 'aaaaaaaa-0000-0000-0000-000000000001';
const B = 'bbbbbbbb-0000-0000-0000-000000000002';
const C = 'cccccccc-0000-0000-0000-000000000003';

describe('syncLive', () => {
  test('adds live sessions, counts shell as busy and derives project and ticket', () => {
    live('a.json', {
      pid: process.pid,
      sessionId: A,
      name: 'WEB-768 fix(api): thing',
      cwd: '/Users/me/Work/acme/shop/.claude/worktrees/shop-1176',
      status: 'shell',
      startedAt: 1000,
      updatedAt: 2000,
    });
    expect(syncLive(db)).toBe(true);
    expect(store.getSession(db, A)).toMatchObject({
      id: A,
      name: 'WEB-768 fix(api): thing',
      project: 'shop',
      ticket: 'WEB-768',
      status: 'busy',
      host: HOST,
      startedAt: 1000,
      updatedAt: 2000,
      endedAt: null,
      waitingFor: null,
    });
  });

  test('a second identical run reports no change and writes nothing', () => {
    const before = writes();
    expect(syncLive(db)).toBe(false);
    expect(writes()).toBe(before);
  });

  test('a run with nothing to write does not wait for the write lock another process holds', () => {
    const other = new Database(dbPath());
    other.exec('BEGIN IMMEDIATE');
    try {
      expect(syncLive(db)).toBe(false);
    } finally {
      other.exec('ROLLBACK');
      other.close();
    }
  });

  test("another process's write to a live session's row is put right by the next run", () => {
    const other = new Database(dbPath());
    try {
      other.query("UPDATE sessions SET status = 'ended', ended_at = 5 WHERE id = ?").run(A);
      expect(syncLive(db)).toBe(true);
      expect(store.getSession(db, A)).toMatchObject({ status: 'busy', endedAt: null });
      expect(syncLive(db)).toBe(false);
      // A session no live file names, stored as running: ended.
      other.query("INSERT INTO sessions (id, status) VALUES ('stray', 'busy')").run();
      expect(syncLive(db)).toBe(true);
      expect(store.getSession(db, 'stray')?.status).toBe('ended');
      other.query("DELETE FROM sessions WHERE id = 'stray'").run();
    } finally {
      other.close();
    }
  });

  test('keeps the newest record when several files name one session', () => {
    live('b1.json', { pid: process.pid, sessionId: B, status: 'idle', updatedAt: 10, cwd: '/w/b' });
    live('b2.json', {
      pid: process.pid,
      sessionId: B,
      status: 'waiting',
      waitingFor: 'permission',
      updatedAt: 20,
      statusUpdatedAt: 18,
      cwd: '/w/b',
    });
    expect(syncLive(db)).toBe(true);
    // statusUpdatedAt: when it started waiting.
    expect(store.getSession(db, B)).toMatchObject({
      status: 'waiting',
      waitingFor: 'permission',
      statusAt: 18,
    });
    expect(syncLive(db)).toBe(false);
  });

  test('a changed status is written; updatedAt never goes backwards', () => {
    live('a.json', {
      pid: process.pid,
      sessionId: A,
      cwd: '/Users/me/Work/acme/shop/.claude/worktrees/shop-1176',
      status: 'idle',
      startedAt: 1000,
      updatedAt: 1500,
    });
    expect(syncLive(db)).toBe(true);
    expect(store.getSession(db, A)).toMatchObject({
      status: 'idle',
      updatedAt: 2000,
      name: 'WEB-768 fix(api): thing', // a file without a name keeps the stored one
    });
  });

  test('keeps a ticket that is already set', () => {
    store.setSession(db, A, { ticket: 'ABC-1' });
    syncLive(db);
    expect(store.getSession(db, A)?.ticket).toBe('ABC-1');
  });

  test('ends sessions whose file is gone or whose process is dead', () => {
    live('c.json', { pid: dead, sessionId: C, status: 'busy', updatedAt: 5, cwd: '/w/c' });
    store.ensureSession(db, C, { cwd: '/w/c' });
    rmSync(join(LIVE, 'b1.json'));
    rmSync(join(LIVE, 'b2.json'));
    expect(syncLive(db)).toBe(true);
    for (const id of [B, C]) {
      const s = store.getSession(db, id);
      expect(s?.status).toBe('ended');
      expect(s?.waitingFor).toBeNull();
      expect(typeof s?.endedAt).toBe('number');
      expect(s?.statusAt).toBe(s?.endedAt ?? -1);
    }
    expect(store.getSession(db, A)?.status).toBe('idle');
    expect(syncLive(db)).toBe(false);
  });

  test('leaves sessions that another machine owns alone', () => {
    db.sqlite
      .query("INSERT INTO sessions (id, status, host) VALUES ('remote-1', 'busy', 'otherbox')")
      .run();
    syncLive(db);
    expect(store.getSession(db, 'remote-1')?.status).toBe('busy');
  });

  test('a session whose file comes back is live again', () => {
    live('b1.json', { pid: process.pid, sessionId: B, status: 'busy', updatedAt: 30, cwd: '/w/b' });
    expect(syncLive(db)).toBe(true);
    expect(store.getSession(db, B)).toMatchObject({ status: 'busy', endedAt: null });
  });

  test("never mirrors the task-type classifier's own claude -p calls", () => {
    const id = 'c1a55c1a-0000-0000-0000-000000000009';
    live('classifier.json', {
      pid: process.pid,
      sessionId: id,
      status: 'busy',
      updatedAt: 40,
      cwd: `/private/var/folders/xy/T/${CLASSIFIER_FOLDER}`,
    });
    syncLive(db);
    expect(store.getSession(db, id)).toBeNull();
    rmSync(join(LIVE, 'classifier.json'));
  });

  test('a classifier call is never on the board: not while it runs, not after', () => {
    const id = 'c1a55c1a-0000-0000-0000-00000000000a';
    const onBoard = () => store.listSessions(db).some((c) => c.id === id);
    // The call is running: its process is alive and its file names it busy.
    live('classifier-run.json', {
      pid: process.pid,
      sessionId: id,
      status: 'busy',
      startedAt: 50,
      updatedAt: 50,
      cwd: `/var/folders/xy/T/${CLASSIFIER_FOLDER}/`,
    });
    syncLive(db);
    expect(onBoard()).toBe(false);
    // Done: the process is gone, then the file.
    live('classifier-run.json', {
      pid: dead,
      sessionId: id,
      status: 'idle',
      updatedAt: 51,
      cwd: `/var/folders/xy/T/${CLASSIFIER_FOLDER}`,
    });
    syncLive(db);
    expect(onBoard()).toBe(false);
    rmSync(join(LIVE, 'classifier-run.json'));
    syncLive(db);
    expect(onBoard()).toBe(false);
  });

  test('a classifier session stored by an older version leaves with its project at the next sync', () => {
    const id = 'c1a55c1a-0000-0000-0000-00000000000b';
    const folder = `/private/var/folders/xy/T/${CLASSIFIER_FOLDER}`;
    store.ensureSession(db, id, { cwd: folder });
    const projectId = store.getSession(db, id)?.projectId ?? null;
    expect(projectId).not.toBeNull();
    syncLive(db);
    expect(store.getSession(db, id)).toBeNull();
    expect(store.listSessions(db).some((c) => c.id === id)).toBe(false);
    const project = db.sqlite.query('SELECT id FROM projects WHERE id = ?').get(projectId);
    expect(project).toBeNull();
    const roots = db.sqlite.query('SELECT path FROM project_roots WHERE path = ?').all(folder);
    expect(roots).toEqual([]);
  });

  test('another writer adding the same new session meanwhile: no UNIQUE failure, its row is kept up to date', async () => {
    const D = '9a9a9a9a-0000-0000-0000-000000000009';
    live('raced.json', {
      pid: process.pid,
      sessionId: D,
      name: 'raced',
      cwd: '/Users/me/Work/acme/shop',
      status: 'idle',
      startedAt: 5000,
      updatedAt: 6000,
    });
    const locked = join(HOME, 'other-writer.locked');
    // The other writer (a second process on the store): takes the write lock, says so, and adds
    // the session before it lets go, while this sync has begun.
    const script = `
      const { Database } = require('bun:sqlite');
      const db = new Database(${JSON.stringify(dbPath())});
      db.exec('PRAGMA busy_timeout = 15000');
      db.exec('BEGIN IMMEDIATE');
      require('node:fs').writeFileSync(${JSON.stringify(locked)}, '');
      await Bun.sleep(400);
      db.query("INSERT INTO sessions (id, cwd, status, host) VALUES (?, ?, 'idle', ?)")
        .run(${JSON.stringify(D)}, '/Users/me/Work/acme/shop', ${JSON.stringify(HOST)});
      db.exec('COMMIT');
      db.close();
    `;
    const other = child([process.execPath, '-e', script]);
    while (!existsSync(locked)) await Bun.sleep(5);
    expect(() => syncLive(db)).not.toThrow();
    expect((await other).code).toBe(0);
    expect(store.getSession(db, D)).toMatchObject({ name: 'raced', updatedAt: 6000 });
    rmSync(join(LIVE, 'raced.json'));
    db.sqlite.query('DELETE FROM sessions WHERE id = ?').run(D);
  });

  test('ignores unreadable files and runs without a sessions folder', () => {
    writeFileSync(join(LIVE, 'broken.json'), '{ not json');
    live('nosid.json', { pid: process.pid });
    expect(syncLive(db)).toBe(false);
    const saved = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = join(HOME, 'missing');
    try {
      expect(typeof syncLive(db)).toBe('boolean');
    } finally {
      process.env.CLAUDE_CONFIG_DIR = saved;
    }
  });
});

describe('importHistory', () => {
  const projects = join(CLAUDE, 'projects', '-Users-me-Work-acme-shop');
  const lines = (...records: Record<string, unknown>[]) =>
    `${records.map((r) => JSON.stringify(r)).join('\n')}\n`;

  test('adds past sessions from transcripts as ended', () => {
    mkdirSync(projects, { recursive: true });
    const sid = 'dddddddd-0000-0000-0000-000000000004';
    writeFileSync(
      join(projects, `${sid}.jsonl`),
      lines(
        { type: 'summary', summary: 'x' },
        {
          type: 'user',
          cwd: '/Users/me/Work/acme/shop',
          gitBranch: 'main',
          timestamp: '2026-11-30T10:00:00.000Z',
        },
        { type: 'ai-title', aiTitle: 'SHOP-42 Fix the cart' },
      ),
    );
    const logged: string[] = [];
    expect(importHistory(db, { log: (line) => logged.push(line) })).toBe(1);
    expect(logged).toHaveLength(1);
    expect(store.getSession(db, sid)).toMatchObject({
      name: 'SHOP-42 Fix the cart',
      project: 'shop',
      ticket: 'SHOP-42',
      branch: 'main',
      status: 'ended',
      host: HOST,
      startedAt: Date.UTC(2026, 10, 30, 10),
    });
  });

  test('skips files it has already read', () => {
    expect(importHistory(db)).toBe(0);
  });

  test("skips scratchpad sessions, the classifier's and old transcripts", () => {
    writeFileSync(
      join(projects, 'eeeeeeee-0000-0000-0000-000000000005.jsonl'),
      lines({ cwd: '/private/tmp/x/scratchpad', timestamp: '2026-11-30T10:00:00Z' }),
    );
    const old = join(projects, 'ffffffff-0000-0000-0000-000000000006.jsonl');
    writeFileSync(old, lines({ cwd: '/Users/me/Work/old', timestamp: '2026-01-01T10:00:00Z' }));
    writeFileSync(
      join(projects, 'c1a55c1a-0000-0000-0000-000000000008.jsonl'),
      lines({ cwd: `/tmp/T/${CLASSIFIER_FOLDER}/`, timestamp: '2026-11-30T10:00:00Z' }),
    );
    const longAgo = Date.now() / 1000 - 40 * 86400;
    utimesSync(old, longAgo, longAgo);
    expect(importHistory(db)).toBe(0);
    expect(store.getSession(db, 'eeeeeeee-0000-0000-0000-000000000005')).toBeNull();
    expect(store.getSession(db, 'ffffffff-0000-0000-0000-000000000006')).toBeNull();
    expect(store.getSession(db, 'c1a55c1a-0000-0000-0000-000000000008')).toBeNull();
  });

  test('fills a missing name and branch, and an earlier start, on a known session', () => {
    const sid = 'abababab-0000-0000-0000-000000000007';
    store.ensureSession(db, sid, { name: 'Kept name' });
    writeFileSync(
      join(projects, `${sid}.jsonl`),
      lines(
        { type: 'custom-title', customTitle: 'Other name' },
        { cwd: '/Users/me/Work/acme/shop', gitBranch: 'feat/x', timestamp: '2026-11-30T10:00:00Z' },
      ),
    );
    expect(importHistory(db)).toBe(0);
    expect(store.getSession(db, sid)).toMatchObject({
      name: 'Kept name',
      branch: 'feat/x',
      startedAt: Date.UTC(2026, 10, 30, 10),
    });
  });
});

describe('start time', () => {
  const R = 'a1a1a1a1-0000-0000-0000-000000000011';
  const S = 'a2a2a2a2-0000-0000-0000-000000000012';
  const NOV16 = Date.UTC(2026, 10, 16, 9);
  const DEC2 = Date.UTC(2026, 11, 2, 9);

  afterAll(() => {
    for (const file of ['r.json', 's.json']) rmSync(join(LIVE, file), { force: true });
  });

  test('a resumed session keeps the day it began; the running process start is apart', () => {
    const record = (startedAt: number) =>
      live('r.json', {
        pid: process.pid,
        sessionId: R,
        cwd: '/w/r',
        status: 'idle',
        startedAt,
        updatedAt: startedAt,
      });
    record(NOV16);
    syncLive(db);
    expect(store.getSession(db, R)).toMatchObject({ startedAt: NOV16, processStartedAt: NOV16 });
    rmSync(join(LIVE, 'r.json'));
    syncLive(db);
    expect(store.getSession(db, R)).toMatchObject({ status: 'ended', processStartedAt: null });
    record(DEC2);
    syncLive(db);
    expect(store.getSession(db, R)).toMatchObject({
      status: 'idle',
      startedAt: NOV16,
      processStartedAt: DEC2,
    });
  });

  test('a session first seen at a resume starts when its transcript does', () => {
    const cwd = '/w/s';
    live('s.json', { pid: process.pid, sessionId: S, cwd, status: 'busy', startedAt: DEC2 });
    syncLive(db);
    expect(store.getSession(db, S)?.startedAt).toBe(DEC2);
    const dir = join(CLAUDE, 'projects', encodeCwd(cwd));
    mkdirSync(dir, { recursive: true });
    const L = transcript({ sessionId: S, cwd });
    writeFileSync(
      join(dir, `${S}.jsonl`),
      jsonl([L.typed(0, 'Start the work'), L.said(1, 'm1', 'ok')]),
    );
    indexSession(db, S, cwd);
    expect(store.getSession(db, S)).toMatchObject({ startedAt: T0, processStartedAt: DEC2 });
    // A later sync of the live file does not move it back.
    syncLive(db);
    expect(store.getSession(db, S)?.startedAt).toBe(T0);
  });
});
