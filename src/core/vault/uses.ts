// The vault's record in the store (`vault_uses`, docs/vault.md "The record"): every unlock, lock,
// reveal, code and change, by whom, to which entry by id and name. Never a value: the vault hands
// this only the fields of a VaultUseInput, and none of them holds a password, a note, a custom
// field's value, a 2FA secret, a code or a key.
import { desc, eq } from 'drizzle-orm';
import type { VaultAct, VaultUse, VaultWho } from '../../shared/types.ts';
import { type Db, newId } from '../db.ts';
import * as t from '../schema.ts';
import type { VaultUseInput } from './vault.ts';

export function recordUse(db: Db, use: VaultUseInput): void {
  db.insert(t.vaultUses)
    .values({
      id: newId(),
      at: use.at,
      who: use.who,
      sessionId: use.sessionId ?? null,
      hostedId: use.hostedId ?? null,
      act: use.act,
      outcome: use.outcome,
      vaultId: use.vaultId ?? null,
      entryId: use.entryId ?? null,
      entryName: use.entryName ?? null,
      detail: use.detail ?? null,
    })
    .run();
}

/** The record, newest first: of one entry, or all of it. */
export function listUses(
  db: Db,
  query: { entryId?: string | null; limit?: number } = {},
): VaultUse[] {
  const limit = Math.min(Math.max(1, Math.floor(query.limit ?? 200)), 1000);
  const where = query.entryId ? eq(t.vaultUses.entryId, query.entryId) : undefined;
  return db
    .select()
    .from(t.vaultUses)
    .where(where)
    .orderBy(desc(t.vaultUses.at), desc(t.vaultUses.id))
    .limit(limit)
    .all()
    .map(
      (row): VaultUse => ({
        id: row.id,
        at: row.at,
        who: row.who as VaultWho,
        sessionId: row.sessionId,
        hostedId: row.hostedId,
        act: row.act as VaultAct,
        outcome: row.outcome === 'refused' ? 'refused' : 'ok',
        vaultId: row.vaultId,
        entryId: row.entryId,
        entryName: row.entryName,
        detail: row.detail,
      }),
    );
}
