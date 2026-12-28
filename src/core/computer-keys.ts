// How the key of a link changes each week (docs/computers.md, "Keys"). The computer that calls asks
// for a new one with the one it has, once that is KEY_DAYS old; the computer that is called makes
// it, and keeps of each only the SHA-256.
//
//   given   the new key is kept beside the one in use, which goes on as before: an answer lost on
//           the way costs nothing, and the next ask gives another in its place
//   used    the first request with it makes it the key in use, and the one before it an old one
//   old     lets in for KEY_OVERLAP_MS more, for what was on its way; from then on whoever uses it
//           has a copy, since the computer it was given to has a newer one: the link is shut, and
//           the owner warned (link/pair.ts)
//
// The rules are functions of a clock; the rows are in `computer_keys`, never a key itself.
import { and, desc, eq } from 'drizzle-orm';
import { atomic, type Db } from './db.ts';
import * as t from './schema.ts';

const DAY = 86_400_000;
/** A key this old is changed the next time its line is open. */
export const KEY_DAYS = 7;
/** How long the key before it lets in once the new one was used. */
export const KEY_OVERLAP_MS = 10 * 60_000;
/** Old keys known again, of each computer: more than a year of them. */
export const OLD_KEYS_KEPT = 60;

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

/** Keeps the hash of a key just given, in place of one given before it that was never used. */
export function giveKey(db: Db, computerId: string, hash: string): void {
  atomic(db, () => {
    for (const row of keysOf(db, computerId)) {
      if (row.replacedAt === null) {
        db.delete(t.computerKeys).where(eq(t.computerKeys.hash, row.hash)).run();
      }
    }
    db.insert(t.computerKeys).values({ hash, computerId, replacedAt: null }).run();
  });
}

/** The key given is used for the first time: it is the one in use, and the one before it is old. */
export function takeKey(db: Db, computerId: string, hash: string, now: number): void {
  atomic(db, () => {
    const row = db.select().from(t.computers).where(eq(t.computers.id, computerId)).get();
    if (!row || keyRow(db, computerId, hash)?.replacedAt !== null) return;
    db.delete(t.computerKeys).where(eq(t.computerKeys.hash, hash)).run();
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
