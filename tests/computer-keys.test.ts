// The weekly change of a link's key (src/core/computer-keys.ts), over a clock of the test's own: when
// it is due, how a new one takes the place of the old one, an answer lost on the way, and what an old
// one is worth afterwards. That the link is shut then is tests/link-pairing.test.ts's.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  KEY_DAYS,
  KEY_OVERLAP_MS,
  KEY_STANDS_DAYS,
  KEYS_GIVEN_MAX,
  keyDue,
  OLD_KEYS_KEPT,
  oldKeyStands,
} from '../src/core/computer-keys.ts';
import {
  findComputer,
  isOldKey,
  KEY_IDLE_DAYS,
  makeKey,
  nextKey,
  revokeComputer,
  saveComputer,
  touchComputer,
} from '../src/core/computers.ts';
import { open } from '../src/core/db.ts';
import { tokenHash } from '../src/core/devices.ts';

const HOME = mkdtempSync(join(tmpdir(), 'vitrine-keys-'));
const before = process.env.VITRINE_HOME;
process.env.VITRINE_HOME = HOME;
const SELF = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const THIRD = '33333333-3333-4333-8333-333333333333';
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const db = open();
let first = '';
const computer = (id: string) => ({ id, name: 'Second', kind: 'server', url: null }) as const;
const finds = (key: string, now: number, id = OTHER) =>
  findComputer(db, id, key, { now, selfId: SELF }) !== null;
const old = (key: string, now: number, id = OTHER) => isOldKey(db, id, key, { now, selfId: SELF });
/** Asked for a week after the link was made, unless said otherwise. */
const WEEK = NOW + 7 * DAY;
const asked = (key: string, now = WEEK, id = OTHER, selfId = SELF) =>
  nextKey(db, id, key, { now, selfId });
const next = (key: string, now = WEEK): string => {
  const made = asked(key, now);
  if (made.key === null) throw new Error(`no new key was given: ${made.why}`);
  return made.key;
};
const rows = () => JSON.stringify(db.sqlite.query('SELECT * FROM computer_keys').all());

beforeEach(() => {
  first = makeKey();
  saveComputer(db, { computer: computer(OTHER), selfId: SELF, key: first, now: NOW });
});
afterAll(() => {
  db.sqlite.close();
  if (before === undefined) delete process.env.VITRINE_HOME;
  else process.env.VITRINE_HOME = before;
  rmSync(HOME, { recursive: true, force: true });
});

describe('by the clock', () => {
  test('a key is due once it is a week old, or when its age is not known', () => {
    expect(KEY_DAYS).toBe(7);
    expect(keyDue(NOW, NOW)).toBe(false);
    expect(keyDue(NOW, NOW + 7 * DAY - 1)).toBe(false);
    expect(keyDue(NOW, NOW + 7 * DAY)).toBe(true);
    expect(keyDue(null, NOW)).toBe(true);
  });

  test('one that was replaced lets in for ten minutes more', () => {
    expect(oldKeyStands(NOW, NOW)).toBe(true);
    expect(oldKeyStands(NOW, NOW + 10 * 60_000 - 1)).toBe(true);
    expect(oldKeyStands(NOW, NOW + 10 * 60_000)).toBe(false);
  });
});

describe('a new key', () => {
  test('counts from its first use; the one before it goes on until then, and a little longer', () => {
    const second = next(first);
    expect(rows()).not.toContain(second);
    expect(finds(first, NOW + 5 * DAY)).toBe(true);
    // The first request with it.
    expect(finds(second, NOW + 6 * DAY)).toBe(true);
    const changed = NOW + 6 * DAY;
    expect(finds(first, changed + KEY_OVERLAP_MS - 1)).toBe(true);
    expect(old(first, changed + KEY_OVERLAP_MS - 1)).toBe(false);
    expect(finds(first, changed + KEY_OVERLAP_MS)).toBe(false);
    expect(old(first, changed + KEY_OVERLAP_MS)).toBe(true);
    expect(finds(second, changed + KEY_OVERLAP_MS)).toBe(true);
    expect(old(second, changed + KEY_OVERLAP_MS)).toBe(false);
  });

  test('lost on the way, the next one is given beside it, and the old one still asks for that', () => {
    next(first);
    const second = next(first, WEEK + 1);
    expect(finds(first, WEEK + 2)).toBe(true);
    expect(finds(second, WEEK + 3)).toBe(true);
  });

  test('given, it lets in whoever else asks before it is used, and theirs is then a copy’s', () => {
    // Two hold the first key: the computer it is, and one that has a copy and asks in a loop.
    const theirs = [next(first)];
    const own = next(first, WEEK + 1);
    for (let i = 0; i < 20; i++) theirs.push(next(first, WEEK + 2 + i));
    const used = WEEK + 5 * DAY;
    expect(finds(first, used)).toBe(true);
    expect(finds(own, used)).toBe(true);
    // At once, without the ten minutes: a key never used had nothing on its way.
    for (const key of theirs)
      expect([finds(key, used + 1), old(key, used + 1)]).toEqual([false, true]);
    expect(finds(first, used + KEY_OVERLAP_MS - 1)).toBe(true);
    expect(old(first, used + KEY_OVERLAP_MS)).toBe(true);
    expect(finds(own, used + KEY_OVERLAP_MS)).toBe(true);
  });

  test('used by the copy first, the computer’s own is known as the other one', () => {
    const own = next(first);
    const theirs = next(first, WEEK + 1);
    expect(finds(theirs, WEEK + 2)).toBe(true);
    expect([finds(own, WEEK + 3), old(own, WEEK + 3)]).toEqual([false, true]);
  });

  test('asked for over and over and never used, no more are given, and none is dropped', () => {
    const given = Array.from({ length: KEYS_GIVEN_MAX }, (_, i) => next(first, WEEK + i));
    expect(asked(first, WEEK + DAY)).toEqual({ key: null, why: 'many' });
    expect(KEYS_GIVEN_MAX).toBeLessThan(OLD_KEYS_KEPT);
    expect(finds(String(given[0]), WEEK + DAY)).toBe(true);
    const others = given.slice(1).map((key) => old(key, WEEK + DAY));
    expect(others).toEqual(others.map(() => true));
  });

  test('is not given for one that is a few days old: a copy cannot change it until the first is forgotten', () => {
    expect(asked(first, NOW + KEY_STANDS_DAYS * DAY - 1)).toEqual({ key: null, why: 'new' });
    expect(KEY_STANDS_DAYS).toBeLessThan(KEY_DAYS);
    const second = next(first, NOW + KEY_STANDS_DAYS * DAY);
    const used = WEEK + 3 * DAY;
    expect(finds(second, used)).toBe(true);
    // It counts from its first use.
    expect(asked(second, used + KEY_STANDS_DAYS * DAY - 1)).toEqual({ key: null, why: 'new' });
    expect(asked(second, used + KEY_STANDS_DAYS * DAY).key).not.toBeNull();
  });

  test('is given for the one in use alone', () => {
    const second = next(first);
    const not = { key: null, why: 'other' } as const;
    expect(asked(second)).toEqual(not);
    expect(finds(second, WEEK + 1)).toBe(true);
    // Within its ten minutes the old one still lets in, and asks for nothing.
    expect(finds(first, WEEK + 2)).toBe(true);
    expect(asked(first, WEEK + 2)).toEqual(not);
    expect(asked(second, WEEK + 7 * DAY, THIRD)).toEqual(not);
    expect(asked(second, WEEK + 7 * DAY, OTHER, THIRD)).toEqual(not);
    expect(asked(second, WEEK + 7 * DAY).key).not.toBeNull();
  });

  test('is one computer’s: under another’s id it is nobody’s', () => {
    saveComputer(db, { computer: computer(THIRD), selfId: SELF, key: makeKey(), now: NOW });
    const second = next(first);
    expect(finds(second, NOW + 1, THIRD)).toBe(false);
    expect(finds(second, NOW + 1)).toBe(true);
    expect(old(first, NOW + DAY, THIRD)).toBe(false);
  });
});

describe('what stays', () => {
  test('every key of the last year is known again, no more than that', () => {
    let key = first;
    const all = [first];
    for (let week = 1; week <= OLD_KEYS_KEPT + 3; week++) {
      const at = NOW + week * 7 * DAY;
      touchComputer(db, OTHER, at);
      const made = next(key, at);
      expect(finds(made, at)).toBe(true);
      key = made;
      all.push(made);
    }
    const now = NOW + (OLD_KEYS_KEPT + 4) * 7 * DAY;
    const known = all.map((one) => old(one, now));
    expect(known.filter(Boolean)).toHaveLength(OLD_KEYS_KEPT);
    expect(known.slice(0, 3)).toEqual([false, false, false]);
    expect(finds(key, now)).toBe(true);
  });

  test('a key not used for 30 days lets nobody in, the new one neither', () => {
    const second = next(first);
    const late = NOW + KEY_IDLE_DAYS * DAY + 1;
    expect([finds(first, late), finds(second, late)]).toEqual([false, false]);
    expect([finds(first, late - 1), finds(second, late - 1)]).toEqual([true, true]);
  });

  test('a link that ended, or was made anew, knows none of its keys', () => {
    const second = next(first);
    expect(finds(second, NOW)).toBe(true);
    revokeComputer(db, OTHER, NOW + 1);
    expect(rows()).toBe('[]');
    expect(old(first, NOW + DAY)).toBe(false);
    const anew = makeKey();
    saveComputer(db, { computer: computer(OTHER), selfId: SELF, key: anew, now: NOW + 2 });
    expect([finds(second, NOW + 3), old(first, NOW + DAY), finds(anew, NOW + 3)]).toEqual([
      false,
      false,
      true,
    ]);
    expect(tokenHash(anew)).toHaveLength(64);
  });
});
