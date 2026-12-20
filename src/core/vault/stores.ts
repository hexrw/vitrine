// Both kinds of store together, as `vitrine vault`, `vitrine access` and the ask-time check use them
// (docs/vault.md, "Vaultwarden"): Vitrine's own vaults and the Vaultwarden accesses a caller may
// use, found by the same rules. Scope: a session uses Global and its project's vaults, and the
// every-session accesses and its project's; a shell outside any session the Global vault and the
// every-session accesses alone. Matching: an entry by its id or its name (any case); find and list
// by name or site.
//
// When a name fits entries of both kinds, one is picked by the order: the project's before
// every session's, then Vitrine's own before Vaultwarden's; the answer names the others. A name
// that fits several entries of one kind and scope stays ambiguous, as before Vaultwarden.
import type {
  VaultAlsoMatched,
  VaultCodeResponse,
  VaultEntrySummary,
  VaultInfo,
} from '../../shared/types.ts';
import { type AgentCaller, callerVaults } from './agent.ts';
import { entryCode, entryValue, listEntries } from './contents.ts';
import { VaultError } from './errors.ts';
import type { Vault, VaultCaller } from './vault.ts';
import { ENTRY_PREFIX, type Warden } from './warden.ts';

/** The project whose vaults and accesses a caller reaches: none for a shell. */
const projectOf = (caller: AgentCaller): string | null =>
  caller.sessionId ? caller.projectId : null;

/** The Vaultwarden accesses a caller may use, listed as vaults (`store: 'vaultwarden'`). */
export function callerAccesses(warden: Warden | null, caller: AgentCaller): VaultInfo[] {
  return warden ? warden.accessesFor(projectOf(caller)) : [];
}

/** Every entry of both kinds a caller may use whose name or site holds `q`, by name. */
export async function callerEntries(
  vault: Vault,
  warden: Warden | null,
  caller: AgentCaller,
  q: string | null,
): Promise<{ vaults: VaultInfo[]; entries: VaultEntrySummary[]; notes: string[] }> {
  const vaults = callerVaults(vault, caller);
  const own = listEntries(vault, { q, vaultIds: vaults.map((v) => v.id) });
  const accesses = callerAccesses(warden, caller);
  const far = warden ? await warden.entries(accesses, q) : { entries: [], notes: [] };
  return {
    vaults: [...vaults, ...accesses],
    entries: [...own, ...far.entries].sort((a, b) => a.name.localeCompare(b.name)),
    notes: far.notes,
  };
}

/** The order's rank of an entry: 0 the project's own, 1 the project's Vaultwarden, 2, 3 Global's. */
function rank(entry: VaultEntrySummary, scopes: Map<string, VaultInfo>): number {
  const scope = scopes.get(entry.vaultId);
  return (scope?.global ? 2 : 0) + (entry.store === 'vaultwarden' ? 1 : 0);
}

export type ResolvedAny =
  | { entry: VaultEntrySummary; also: VaultAlsoMatched[] }
  | { matches: { id: string; name: string; vault: string; store: 'vitrine' | 'vaultwarden' }[] };

/**
 * An entry of either kind by its id or its name (any case) among the caller's vaults and accesses.
 * One kind only: as before (one: it; several: all, ambiguous). Both kinds: the order picks the one
 * of the best rank when it is alone there, and names the rest in `also`; else all, ambiguous.
 */
export async function resolveAny(
  vault: Vault,
  warden: Warden | null,
  caller: AgentCaller,
  ref: string,
): Promise<ResolvedAny> {
  const wanted = ref.trim();
  if (!wanted) throw new VaultError('bad-input', 'Name an entry.');
  const vaults = callerVaults(vault, caller);
  const accesses = callerAccesses(warden, caller);
  const scopes = new Map([...vaults, ...accesses].map((v) => [v.id, v]));
  const own = listEntries(vault, { vaultIds: vaults.map((v) => v.id) });
  const byId = own.find((e) => e.id === wanted);
  if (byId) return { entry: byId, also: [] };
  const lower = wanted.toLowerCase();
  const far =
    warden && accesses.length > 0 ? await warden.entries(accesses) : { entries: [], notes: [] };
  if (wanted.startsWith(ENTRY_PREFIX)) {
    const found = far.entries.find((e) => e.id === wanted);
    if (found) return { entry: found, also: [] };
  }
  const named = own.filter((e) => e.name.toLowerCase() === lower);
  const farNamed = far.entries.filter((e) => e.name.toLowerCase() === lower);
  const all = [...named, ...farNamed];
  const name = (e: VaultEntrySummary) => scopes.get(e.vaultId)?.name ?? '';
  const store = (e: VaultEntrySummary) => (e.store === 'vaultwarden' ? 'vaultwarden' : 'vitrine');
  if (all.length === 0) {
    const unread = far.notes.length > 0 ? ` (${far.notes.join(' ')})` : '';
    throw new VaultError(
      'not-found',
      `No entry by that name in the vaults within reach: check the spelling with vitrine vault find <words>.${unread}`,
    );
  }
  const matches = () => ({
    matches: all.map((e) => ({ id: e.id, name: e.name, vault: name(e), store: store(e) })),
  });
  if (farNamed.length === 0 || named.length === 0) {
    const [only] = all;
    return only && all.length === 1 ? { entry: only, also: [] } : matches();
  }
  const best = Math.min(...all.map((e) => rank(e, scopes)));
  const top = all.filter((e) => rank(e, scopes) === best);
  const [picked] = top;
  if (!picked || top.length !== 1) return matches();
  return {
    entry: picked,
    also: all
      .filter((e) => e !== picked)
      .map((e) => ({ id: e.id, name: e.name, vault: name(e), store: store(e) })),
  };
}

/** One value of an entry of either kind, recorded before it is answered. */
export function anyValue(
  vault: Vault,
  warden: Warden | null,
  entry: VaultEntrySummary,
  field: string,
  by: VaultCaller,
  use: { act: 'reveal' | 'run'; note: string },
): Promise<string> {
  if (entry.store === 'vaultwarden') {
    if (!warden) throw new VaultError('not-found');
    return warden.value(entry.id, field, by, use);
  }
  return Promise.resolve(entryValue(vault, entry.id, field, by, use));
}

/** The current one-time code of an entry of either kind, recorded before it is answered. */
export function anyCode(
  vault: Vault,
  warden: Warden | null,
  entry: VaultEntrySummary,
  by: VaultCaller,
  note: string | null,
): Promise<VaultCodeResponse> {
  if (entry.store === 'vaultwarden') {
    if (!warden) throw new VaultError('not-found');
    return warden.code(entry.id, by, note);
  }
  return Promise.resolve(entryCode(vault, entry.id, by, note));
}
