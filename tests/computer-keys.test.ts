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
const next = (key: string): string => {
  const made = nextKey(db, OTHER, key, SELF);
  if (made === null) throw new Error('no new key was given');
  return made;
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

  test('lost on the way, it is replaced by the next one, and the old one still asks for that', () => {
    const lost = next(first);
    const second = next(first);
    expect(finds(lost, NOW + 1)).toBe(false);
    // Never the one in use, so nobody's copy: an unknown key, not an old one.
    expect(old(lost, NOW + DAY)).toBe(false);
    expect(finds(first, NOW + 1)).toBe(true);
    expect(finds(second, NOW + 2)).toBe(true);
  });

  test('is given for the one in use alone', () => {
    const second = next(first);
    expect(nextKey(db, OTHER, second, SELF)).toBeNull();
    expect(finds(second, NOW + 1)).toBe(true);
    // Within its ten minutes the old one still lets in, and asks for nothing.
    expect(finds(first, NOW + 2)).toBe(true);
    expect(nextKey(db, OTHER, first, SELF)).toBeNull();
    expect(nextKey(db, THIRD, second, SELF)).toBeNull();
    expect(nextKey(db, OTHER, second, THIRD)).toBeNull();
    expect(nextKey(db, OTHER, second, SELF)).not.toBeNull();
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
      const made = next(key);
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
