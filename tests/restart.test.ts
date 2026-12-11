// What the session daemon resumes by itself when it starts (src/daemon/restart.ts): only after a
// forced stop, within the limit of hours, the sessions that ran then, still hosted, not archived
// or stopped since, with a live prompt cache; those cut off in the middle of a turn first, then
// the caches that expire soonest; at most the limit. And the files that tell a stop on purpose
// from a forced one.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type DaemonRecord,
  INTENT_FRESH_MS,
  planRestart,
  type RestartCandidate,
  readIntent,
  readRecord,
  writeIntent,
  writeRecord,
} from '../src/daemon/restart.ts';
import type { CacheStatus } from '../src/shared/types.ts';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 0, 15, 12);
const settings = { limit: 3, withinMs: 12 * HOUR };

const cache = (expiresIn: number, lifetimeMs = HOUR): CacheStatus => ({
  refreshedAt: NOW + expiresIn - lifetimeMs,
  expiresAt: NOW + expiresIn,
  lifetimeMs,
  lifetimeFrom: 'default',
  tokens: 1000,
});

/** A daemon killed 10 minutes ago with these sessions running. */
const killed = (running: DaemonRecord['running'], at = NOW - 10 * 60_000): DaemonRecord => ({
  pid: 1,
  startedAt: at - HOUR,
  aliveAt: at,
  running,
});

const alive = (id: string, over: Partial<RestartCandidate> = {}): RestartCandidate => ({
  id,
  state: 'sleeping',
  archived: false,
  cache: cache(30 * 60_000),
  ...over,
});

describe('planRestart', () => {
  test('after a forced stop, the sessions that ran with a live cache resume', () => {
    const plan = planRestart(
      killed([
        { id: 'a', busy: false },
        { id: 'b', busy: false },
      ]),
      (id) => alive(id),
      settings,
      NOW,
    );
    expect(plan.forced).toBe(true);
    expect(plan.cutAt).toBe(NOW - 10 * 60_000);
    expect(plan.resume.map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(plan.skipped).toEqual([]);
  });

  test('nothing resumes after a stop on purpose', () => {
    const record: DaemonRecord = {
      ...killed([{ id: 'a', busy: true }]),
      stop: { at: NOW - 60_000, onPurpose: true, by: 'install' },
    };
    const plan = planRestart(record, (id) => alive(id), settings, NOW);
    expect(plan.forced).toBe(false);
    expect(plan.resume).toEqual([]);
    expect(plan.skipped).toEqual([{ id: 'a', why: 'on-purpose' }]);
  });

  test('a stop without an intent (the machine shutting down) is forced, cut at its stop', () => {
    const record: DaemonRecord = {
      ...killed([{ id: 'a', busy: false }], NOW - 2 * HOUR),
      stop: { at: NOW - 60_000, onPurpose: false, by: null },
    };
    const plan = planRestart(record, (id) => alive(id), settings, NOW);
    expect(plan).toMatchObject({ forced: true, cutAt: NOW - 60_000 });
    expect(plan.resume).toEqual([{ id: 'a', busy: false }]);
  });

  test('no record (a first start) resumes nothing', () => {
    expect(planRestart(null, (id) => alive(id), settings, NOW)).toMatchObject({
      forced: false,
      resume: [],
    });
  });

  test('each condition failing in turn keeps that session asleep', () => {
    const ids = ['gone', 'archived', 'stopped', 'no-cache', 'compacted', 'expired', 'ok'];
    const candidates: Record<string, RestartCandidate> = {
      gone: alive('gone', { state: 'gone' }),
      archived: alive('archived', { archived: true }),
      stopped: alive('stopped', { state: 'exited' }),
      'no-cache': alive('no-cache', { cache: null }),
      compacted: alive('compacted', { cache: cache(10 * 60_000, 0) }),
      expired: alive('expired', { cache: cache(-60_000) }),
      ok: alive('ok'),
    };
    const plan = planRestart(
      killed(ids.map((id) => ({ id, busy: true }))),
      (id) => candidates[id] ?? alive(id),
      settings,
      NOW,
    );
    expect(plan.resume).toEqual([{ id: 'ok', busy: true }]);
    expect(plan.skipped).toEqual([
      { id: 'gone', why: 'gone' },
      { id: 'archived', why: 'archived' },
      { id: 'stopped', why: 'stopped' },
      { id: 'no-cache', why: 'no-cache' },
      { id: 'compacted', why: 'no-cache' },
      { id: 'expired', why: 'expired' },
    ]);
  });

  test('cut off longer ago than the limit, or with the limit at 0: none', () => {
    const running = [{ id: 'a', busy: true }];
    const old = planRestart(killed(running, NOW - 13 * HOUR), (id) => alive(id), settings, NOW);
    expect(old.resume).toEqual([]);
    expect(old.skipped).toEqual([{ id: 'a', why: 'too-old' }]);
    const off = planRestart(killed(running), (id) => alive(id), { ...settings, limit: 0 }, NOW);
    expect(off.resume).toEqual([]);
    expect(off.skipped).toEqual([{ id: 'a', why: 'off' }]);
  });

  test('never more than 24 hours, whatever the setting says', () => {
    const plan = planRestart(
      killed([{ id: 'a', busy: false }], NOW - 25 * HOUR),
      (id) => alive(id, { cache: cache(HOUR) }),
      { limit: 3, withinMs: 48 * HOUR },
      NOW,
    );
    expect(plan.skipped).toEqual([{ id: 'a', why: 'too-old' }]);
  });

  test('busy ones first, then the caches that expire soonest, at most the limit', () => {
    const expires: Record<string, number> = {
      late: 50 * 60_000,
      soon: 5 * 60_000,
      mid: 20 * 60_000,
      busyLate: 55 * 60_000,
      busySoon: 15 * 60_000,
    };
    const plan = planRestart(
      killed([
        { id: 'late', busy: false },
        { id: 'soon', busy: false },
        { id: 'mid', busy: false },
        { id: 'busyLate', busy: true },
        { id: 'busySoon', busy: true },
      ]),
      (id) => alive(id, { cache: cache(expires[id] ?? 0) }),
      settings,
      NOW,
    );
    expect(plan.resume).toEqual([
      { id: 'busySoon', busy: true },
      { id: 'busyLate', busy: true },
      { id: 'soon', busy: false },
    ]);
    expect(plan.skipped).toEqual([
      { id: 'mid', why: 'limit' },
      { id: 'late', why: 'limit' },
    ]);
  });
});

describe('the record and the stop intent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vitrine-restart-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('the record reads back as written, and a broken one reads as none', () => {
    const path = join(dir, 'lifecycle.json');
    const record: DaemonRecord = {
      pid: 42,
      startedAt: NOW - HOUR,
      aliveAt: NOW,
      running: [{ id: 'a', busy: true }],
      stop: { at: NOW, onPurpose: false, by: null },
    };
    writeRecord(record, path);
    expect(readRecord(path)).toEqual(record);
    writeFileSync(path, '{"pid": 1, "running": [');
    expect(readRecord(path)).toBeNull();
    expect(readRecord(join(dir, 'missing.json'))).toBeNull();
  });

  test('an intent counts only while fresh', () => {
    const path = join(dir, 'stop-intent');
    writeIntent('install', NOW, path);
    expect(readIntent(NOW + 1000, path)).toEqual({ by: 'install' });
    expect(readIntent(NOW + INTENT_FRESH_MS + 1, path)).toBeNull();
    // The shell script's own form (install.sh writes seconds and three zeros).
    writeFileSync(path, `{"by":"install","at":${Math.floor(NOW / 1000)}000}\n`);
    expect(readIntent(NOW + 5000, path)).toEqual({ by: 'install' });
    expect(readIntent(NOW, join(dir, 'none'))).toBeNull();
  });
});
