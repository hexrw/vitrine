// Whether a request was made below a Claude Code session (src/server/remote/own-page.ts over
// src/core/vault/caller.ts): what turning remote access on, a pairing code and the marks on its
// notices ask. What cannot be told is no session: the owner at the Mac is never locked out by a
// slow or failing command, nor by a live file whose process number is another program's by now. A
// caller that hung up before it was looked at is told apart from both: nothing is done for it.
import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import type { LiveRecord } from '../src/core/hosted.ts';
import {
  elapsedMs,
  type FindSession,
  isAnother,
  type ProcessSession,
  sessionAbove,
} from '../src/core/vault/caller.ts';
import { type Traced, tracedTo } from '../src/server/remote/own-page.ts';

const SESSION: ProcessSession = {
  sessionId: 'c0ffee00-0000-4000-8000-000000000001',
  cwd: null,
  pid: 300,
};

const PEER = { address: '127.0.0.1', port: 50123 };

const asked = async (
  find: FindSession,
  {
    limitMs,
    peer = PEER,
    signal,
  }: { limitMs?: number; peer?: object | null; signal?: AbortSignal } = {},
): Promise<Traced> => {
  const app = new Hono();
  app.get('/', async (c) => c.json({ by: await tracedTo(c, find, limitMs) }));
  const res = await app.request('/', { signal }, { requestIP: () => peer, port: 4747 });
  return ((await res.json()) as { by: Traced }).by;
};

describe('a request traced to its process', () => {
  test('a session found: its request; none found: not', async () => {
    const peers: unknown[] = [];
    const find: FindSession = async (peer) => {
      peers.push(peer);
      return SESSION;
    };
    expect(await asked(find)).toBe('session');
    expect(peers).toEqual([{ address: '127.0.0.1', port: 50123, serverPort: 4747 }]);
    expect(await asked(async () => null)).toBeNull();
  });

  test('a walk that fails, never answers or has nothing to start from: no session', async () => {
    const fails: FindSession = async () => {
      throw new Error('no lsof');
    };
    expect(await asked(fails)).toBeNull();
    expect(await asked(() => new Promise(() => {}), { limitMs: 20 })).toBeNull();
    expect(await asked(async () => SESSION, { peer: null })).toBeNull();
  });

  test('a caller that hung up first is gone, but only where its connection says so', async () => {
    const signal = AbortSignal.abort();
    expect(await asked(async () => 'gone', { signal })).toBe('gone');
    // The address is not known any more once the connection is closed.
    expect(await asked(async () => null, { signal, peer: null })).toBe('gone');
    // Still there though lsof lists nothing: it cannot be told, so it is the owner's.
    expect(await asked(async () => 'gone')).toBeNull();
    // Hung up, but the tool gave no answer: not told either.
    expect(await asked(async () => null, { signal })).toBeNull();
    // A session that hung up after it was found is still that session.
    expect(await asked(async () => SESSION, { signal })).toBe('session');
  });
});

describe('the session above a process', () => {
  const live = (more: Partial<LiveRecord> = {}): Map<string, LiveRecord> =>
    new Map([
      [
        SESSION.sessionId,
        {
          sessionId: SESSION.sessionId,
          pid: 300,
          name: null,
          cwd: '/work/shop',
          status: 'idle',
          waitingFor: null,
          startedAt: 1_000_000,
          updatedAt: 2_000_000,
          statusAt: null,
          ...more,
        },
      ],
    ]);
  /** 500 was started by 400, 400 by 300, 300 by 1. */
  const parents: Record<number, number> = { 500: 400, 400: 300, 300: 1 };
  const parentOf = async (pid: number) => parents[pid] ?? null;

  test('found from a command a session runs; not from a browser beside it', async () => {
    const same = async () => false;
    expect((await sessionAbove(500, parentOf, live(), same))?.sessionId).toBe(SESSION.sessionId);
    expect(await sessionAbove(700, async () => 1, live(), same)).toBeNull();
  });

  test("a live file left behind whose number is a browser's now: no session", async () => {
    expect(await sessionAbove(500, parentOf, live(), async (rec) => rec.pid === 300)).toBeNull();
  });

  test('another process: it started after the file was last written', async () => {
    const rec = { pid: 300, startedAt: 1_000_000, updatedAt: 2_000_000 };
    const now = 10_000_000;
    // Running since before the file was written, within ps's whole seconds, and long after it.
    expect(await isAnother(rec, async () => now - 990_000, now)).toBe(false);
    expect(await isAnother(rec, async () => now - 2_001_000, now)).toBe(false);
    expect(await isAnother(rec, async () => now - 3_000_000, now)).toBe(true);
    // Not told: no process, or a file without a time.
    expect(await isAnother(rec, async () => null, now)).toBe(false);
    expect(
      await isAnother({ pid: 300, startedAt: null, updatedAt: null }, async () => 0, now),
    ).toBe(false);
    // This process, by the real ps: older than a file written now, younger than one of 1970.
    const own = { pid: process.pid, startedAt: null };
    expect(await isAnother({ ...own, updatedAt: Date.now() })).toBe(false);
    expect(await isAnother({ ...own, updatedAt: 1 })).toBe(true);
  });

  test('how long a process has run, as ps says it', () => {
    expect(elapsedMs('   00:07\n')).toBe(7_000);
    expect(elapsedMs('02:03')).toBe(123_000);
    expect(elapsedMs('01:02:03')).toBe(3_723_000);
    expect(elapsedMs('2-01:02:03')).toBe(2 * 86_400_000 + 3_723_000);
    expect(elapsedMs('')).toBeNull();
    expect(elapsedMs('ELAPSED')).toBeNull();
  });
});
