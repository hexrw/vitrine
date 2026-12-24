// Pending wake-ups counted for sessions that links join (pendingInFamily in
// src/core/schedule-store.ts): a session alone counts its own; those joined by links of the asked
// kind share one count, from any of them; branches of another kind count apart; a rewind keeps its
// session's place.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Db, open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { createWake, moveEntry, pendingInFamily } from '../src/core/schedule-store.ts';
import * as t from '../src/core/schema.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-wake-family-'));
process.env.VITRINE_HOME = join(HOME, 'data');
process.env.CLAUDE_CONFIG_DIR = join(HOME, 'no-claude');

const NOW = Date.UTC(2026, 10, 30, 10, 0);
const HOUR = 3_600_000;
let db: Db;
let made = 0;

beforeAll(() => {
  db = open();
});

afterAll(() => {
  db.sqlite.close();
  rmSync(HOME, { recursive: true, force: true });
});

/** A hosted session of this Claude id with so many pending wake-ups; answers how it is asked for. */
function session(sessionId: string, wakes: number): { hostedId: string; sessionId: string } {
  const hostedId = createHosted(db, {
    cwd: '/Users/me/shop',
    claudeSessionId: sessionId,
    state: 'running',
    origin: 'new',
  }).id;
  for (let n = 0; n < wakes; n++) wake(hostedId, sessionId);
  return { hostedId, sessionId };
}

function wake(hostedId: string | null, sessionId: string): string {
  const id = `wake-${++made}`;
  createWake(
    db,
    {
      id,
      action: hostedId ? 'wake' : 'notify',
      hostedId,
      sessionId,
      at: NOW + HOUR,
      note: 'Look at the build',
      chain: 1,
      payload: null,
    },
    NOW,
  );
  return id;
}

const link = (sessionId: string, parentId: string, rootId: string, kind: string) =>
  db
    .insert(t.sessionLinks)
    .values({ sessionId, parentId, rootId, kind, learned: 'vitrine', createdAt: NOW })
    .run();

describe('pendingInFamily', () => {
  test('a session alone: its own pending ones, not those done, nor another’s', () => {
    const alone = session('alone', 2);
    session('stranger', 3);
    expect(pendingInFamily(db, alone, 'wake')).toBe(2);
    expect(moveEntry(db, wake(alone.hostedId, 'alone'), ['active'], 'done', {}, NOW)).toBeTruthy();
    expect(pendingInFamily(db, alone, 'wake')).toBe(2);
  });

  test('one Vitrine does not run: those it set for the owner to pass on', () => {
    wake(null, 'outside');
    expect(pendingInFamily(db, { hostedId: null, sessionId: 'outside' }, 'wake')).toBe(1);
  });

  test('sessions their wake-ups made share one count, from the first, the last and the side', () => {
    const first = session('first', 1);
    const second = session('second', 1);
    const third = session('third', 2);
    const side = session('side', 1);
    link('second', 'first', 'first', 'wake');
    link('third', 'second', 'first', 'wake');
    link('side', 'first', 'first', 'wake');
    for (const s of [first, second, third, side]) expect(pendingInFamily(db, s, 'wake')).toBe(5);
    // Asked for another kind, each counts alone.
    expect(pendingInFamily(db, first, 'base-run')).toBe(1);
  });

  test('a branch made by hand counts apart', () => {
    const original = session('original', 2);
    const branch = session('by-hand', 1);
    link('by-hand', 'original', 'original', 'branch');
    expect(pendingInFamily(db, original, 'wake')).toBe(2);
    expect(pendingInFamily(db, branch, 'wake')).toBe(1);
  });

  test('a rewind keeps the session in its family under its new Claude id', () => {
    const base = session('base', 1);
    // Woken as a branch, then rewound: the record runs the copy now.
    link('woken', 'base', 'base', 'wake');
    link('woken-again', 'woken', 'base', 'rewind');
    const rewound = session('woken-again', 2);
    expect(pendingInFamily(db, base, 'wake')).toBe(3);
    expect(pendingInFamily(db, rewound, 'wake')).toBe(3);
  });
});
