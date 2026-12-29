// How the key of a link changes each week (docs/computers.md, "Keys"). The computer that calls asks
// for a new one with the one it has, once that is KEY_DAYS old; the computer that is called makes
// it, and keeps of each only the SHA-256.
//
//   given   the new key is kept beside the one in use, which goes on as before: an answer lost on
//           the way costs nothing, and the next ask gives another one beside it. None is dropped
//           for a later one: somebody with a copy of the key in use may ask as well, and the
//           computer whose key it is must not find its own forgotten
//   used    the first request with it makes it the key in use, and the one before it an old one;
//           any other that was given beside it is old at once: a computer uses the last it was
//           given and no other, so two of them used are two that hold the key
//   old     the one that was in use lets in for KEY_OVERLAP_MS more, for what was on its way; from
//           then on whoever uses it has a copy, since the computer it was given to has a newer one:
//           the link is shut, and the owner warned (link/pair.ts)
//
// Two bounds, so that no copy gets round this by asking. KEYS_GIVEN_MAX given and none used: the
// link is shut as well, since to refuse would keep the old key in use for ever. And a key lets
// itself be changed only once it is KEY_STANDS_DAYS old: changed over and over it would push out
// the old keys known again, and the computer's own would then be shut out as nobody's.
//
// The rules are functions of a clock; the rows are in `computer_keys`, never a key itself.
import { and, desc, eq, isNull } from 'drizzle-orm';
import { atomic, type Db } from './db.ts';
import * as t from './schema.ts';

const DAY = 86_400_000;
/** A key this old is changed the next time its line is open. */
export const KEY_DAYS = 7;
/** How long the key before it lets in once the new one was used. */
export const KEY_OVERLAP_MS = 10 * 60_000;
/** Old keys known again, of each computer: more than a year of them. */
export const OLD_KEYS_KEPT = 60;
/** A key in use no longer than this is not changed. Below KEY_DAYS: its first use may be later. */
export const KEY_STANDS_DAYS = 5;
/** Keys given and not used yet, of each computer; fewer than OLD_KEYS_KEPT, so all are known again. */
export const KEYS_GIVEN_MAX = 30;

/** Whether the key a computer calls with is to be changed; null: made before its time was kept. */
export const keyDue = (madeAt: number | null, now: number): boolean =>
  madeAt === null || now - madeAt >= KEY_DAYS * DAY;

/** Whether a key that another one replaced still lets in. */
export const oldKeyStands = (replacedAt: number, now: number): boolean =>
  now - replacedAt < KEY_OVERLAP_MS;

type KeyRow = typeof t.computerKeys.$inferSelect;

const keyRow = (db: Db, computerId: string, hash: string): KeyRow | undefined =>
  db
    .select()
    .from(t.computerKeys)
    .where(and(eq(t.computerKeys.hash, hash), eq(t.computerKeys.computerId, computerId)))
    .get();

/** What a key that is not the one in use is to a computer: given and not used yet, old, or nothing. */
export type OtherKey = 'next' | 'overlap' | 'old' | null;

export function otherKey(db: Db, computerId: string, hash: string, now: number): OtherKey {
  const row = keyRow(db, computerId, hash);
  if (!row) return null;
  if (row.replacedAt === null) return 'next';
  return oldKeyStands(row.replacedAt, now) ? 'overlap' : 'old';
}

/** Why no key is given: the one in use is `new`, or `many` were given and none was used. */
export type NoKey = 'new' | 'many';

/** Keeps the hash of a key just given, beside those given before it; or why none may be. */
export function giveKey(
  db: Db,
  { id, pairedAt }: { id: string; pairedAt: number },
  hash: string,
  now: number,
): NoKey | null {
  return atomic(db, () => {
    const rows = keysOf(db, id);
    // The last one replaced says since when the one in use is.
    const since = Math.max(pairedAt, ...rows.map((row) => row.replacedAt ?? 0));
    if (now - since < KEY_STANDS_DAYS * DAY) return 'new';
    if (rows.filter((row) => row.replacedAt === null).length >= KEYS_GIVEN_MAX) return 'many';
    db.insert(t.computerKeys).values({ hash, computerId: id, replacedAt: null }).run();
    return null;
  });
}

/** The key given is used for the first time: it is the one in use, and every other one is old. */
export function takeKey(db: Db, computerId: string, hash: string, now: number): void {
  atomic(db, () => {
    const row = db.select().from(t.computers).where(eq(t.computers.id, computerId)).get();
    if (!row || keyRow(db, computerId, hash)?.replacedAt !== null) return;
    db.delete(t.computerKeys).where(eq(t.computerKeys.hash, hash)).run();
    // Given beside it and never used: nothing of theirs is on its way.
    db.update(t.computerKeys)
      .set({ replacedAt: now - KEY_OVERLAP_MS })
      .where(and(eq(t.computerKeys.computerId, computerId), isNull(t.computerKeys.replacedAt)))
      .run();
    if (row.keyHash !== null) {
      db.insert(t.computerKeys)
        .values({ hash: row.keyHash, computerId, replacedAt: now })
        .onConflictDoUpdate({ target: t.computerKeys.hash, set: { computerId, replacedAt: now } })
        .run();
    }
    db.update(t.computers).set({ keyHash: hash }).where(eq(t.computers.id, computerId)).run();
    const past = keysOf(db, computerId).filter((k) => k.replacedAt !== null);
    for (const { hash: gone } of past.slice(OLD_KEYS_KEPT)) {
      db.delete(t.computerKeys).where(eq(t.computerKeys.hash, gone)).run();
    }
  });
}

/** The link is over, or made anew: no key of before counts for anything. */
export function forgetKeys(db: Db, computerId: string): void {
  db.delete(t.computerKeys).where(eq(t.computerKeys.computerId, computerId)).run();
}

/** Those kept beside the one in use, the last replaced first. */
const keysOf = (db: Db, computerId: string): KeyRow[] =>
  db
    .select()
    .from(t.computerKeys)
    .where(eq(t.computerKeys.computerId, computerId))
    .orderBy(desc(t.computerKeys.replacedAt))
    .all();
