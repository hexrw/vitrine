// Pending wake-ups as the cap counts them (pendingInFamily in src/core/schedule-store.ts): a session
// alone counts its own; a session and the branches its wake-ups made, theirs too, share one count,
// from any of them; a branch the owner made counts apart.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { type Db, open } from '../src/core/db.ts';
import { createHosted } from '../src/core/hosted.ts';
import { newWakeRefusal, wakeLimits } from '../src/core/schedule.ts';
import {
  BRANCHED,
  createWake,
  moveEntry,
  pendingInFamily,
  setSince,
} from '../src/core/schedule-store.ts';
import * as t from '../src/core/schema.ts';
import { recordLink } from '../src/core/session-links.ts';
import { getSettings } from '../src/core/settings.ts';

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

/** The wake-up of `parent` has come: in a branch, which has so many wake-ups of its own. */
function branchOf(parent: { hostedId: string; sessionId: string }, name: string, wakes: number) {
  const branch = session(name, wakes);
  const id = wake(parent.hostedId, parent.sessionId);
  moveEntry(db, id, ['active'], 'done', {}, NOW);
  db.insert(t.scheduleRuns)
    .values({
      id: `run-${id}`,
      scheduleId: id,
      dueAt: NOW,
      firedAt: NOW,
      startedAt: NOW,
      outcome: BRANCHED,
      hostedId: branch.hostedId,
      sessionId: name,
    })
    .run();
  return branch;
}

describe('pendingInFamily', () => {
  test('a session alone: its own pending ones, not those done, nor another’s', () => {
    const alone = session('alone', 2);
    session('stranger', 3);
    expect(pendingInFamily(db, alone)).toBe(2);
    expect(moveEntry(db, wake(alone.hostedId, 'alone'), ['active'], 'done', {}, NOW)).toBeTruthy();
    expect(pendingInFamily(db, alone)).toBe(2);
  });

  test('one Vitrine does not run: those it set for the owner to pass on', () => {
    wake(null, 'outside');
    expect(pendingInFamily(db, { hostedId: null, sessionId: 'outside' })).toBe(1);
  });

  test('a chain of three branches shares one count, from the first, the last and one beside it', () => {
    const first = session('first', 1);
    const second = branchOf(first, 'second', 1);
    const third = branchOf(second, 'third', 0);
    const fourth = branchOf(third, 'fourth', 1);
    const side = branchOf(first, 'side', 0);
    const family = [first, second, third, fourth, side];
    for (const s of family) expect(pendingInFamily(db, s)).toBe(3);

    // So the last of the chain, with one of its own, may not set another.
    const { mine, all, shared } = setSince(db, NOW - HOUR, fourth);
    const refused = newWakeRefusal(
      {
        now: NOW,
        at: NOW + HOUR,
        pending: pendingInFamily(db, fourth),
        sessionToday: mine,
        allToday: all,
        shared,
        chain: 4,
      },
      wakeLimits(getSettings(db)),
    );
    expect(refused).toEqual({
      setting: 'wakePendingPerSession',
      why: 'this session and those joined to it by a wake-up in a branch have 3 wake-ups pending, the most a session may have: cancel one of yours, or wait until one has come',
    });
  });

  test('a branch the owner made counts apart', () => {
    const original = session('original', 2);
    const branch = session('by-hand', 1);
    recordLink(db, { sessionId: 'by-hand', parentId: 'original', learned: 'vitrine' });
    expect(pendingInFamily(db, original)).toBe(2);
    expect(pendingInFamily(db, branch)).toBe(1);
  });

  test('a new Claude id (/clear, a rewind) keeps the session in its family', () => {
    const base = session('base', 1);
    const woken = branchOf(base, 'woken', 1);
    db.update(t.hostedSessions)
      .set({ claudeSessionId: 'woken-again' })
      .where(eq(t.hostedSessions.id, woken.hostedId))
      .run();
    wake(woken.hostedId, 'woken-again');
    expect(pendingInFamily(db, base)).toBe(3);
    expect(pendingInFamily(db, { ...woken, sessionId: 'woken-again' })).toBe(3);
  });
});
