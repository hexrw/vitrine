// What `vitrine vault` needs of the open vault beyond the page's acts (docs/vault.md, "For
// sessions"): the caller as the routes found it, the vaults it may use (a session: Global and its
// project's, as the owner decided; a caller found as no session: Global alone, since a session can
// hide from the process walk on purpose), an entry named by its name or id within those, and a
// password made here so it never travels in a request.
import { randomInt } from 'node:crypto';
import type { VaultCallerFoundBy, VaultEntrySummary, VaultInfo } from '../../shared/types.ts';
import { listEntries, vaultsFor } from './contents.ts';
import { VaultError } from './errors.ts';
import type { Vault, VaultCaller } from './vault.ts';

/** The caller of a command's route. */
export interface AgentCaller {
  /** The Claude session; null for a shell outside any session. */
  sessionId: string | null;
  hostedId: string | null;
  projectId: string | null;
  foundBy: VaultCallerFoundBy;
}

/** How the caller was found, as the record's detail says it. */
export const FOUND_BY: Record<VaultCallerFoundBy, string> = {
  process: 'session found by its process',
  sent: 'session by the id the command sent',
  shell: 'a shell outside any session',
};

export function vaultCallerOf(caller: AgentCaller): VaultCaller {
  return caller.sessionId
    ? { who: 'session', sessionId: caller.sessionId, hostedId: caller.hostedId }
    : { who: 'shell' };
}

/**
 * The vaults a caller may use: a session, Global and its project's; a caller found as no session,
 * Global alone. "No session" only means the process walk and the sent id found none, which a
 * session can bring about (a command left to run outside its process tree, no id sent), so it
 * gets the narrowest scope; the owner has every vault on the Vault page.
 */
export function callerVaults(vault: Vault, caller: AgentCaller): VaultInfo[] {
  return vaultsFor(vault, callerProject(caller));
}

/** The project whose vaults and Vaultwarden accesses a caller reaches: none for a shell. */
export function callerProject(caller: AgentCaller): string | null {
  return caller.sessionId ? caller.projectId : null;
}

export type Resolved =
  | { entry: VaultEntrySummary }
  | { matches: { id: string; name: string; vault: string }[] };

/** An entry by its id or its name (any case) among the given vaults; several by that name: all. */
export function resolveEntry(vault: Vault, ref: string, vaults: VaultInfo[]): Resolved {
  const wanted = ref.trim();
  if (!wanted) throw new VaultError('bad-input', 'Name an entry.');
  const entries = listEntries(vault, { vaultIds: vaults.map((v) => v.id) });
  const byId = entries.find((e) => e.id === wanted);
  if (byId) return { entry: byId };
  const lower = wanted.toLowerCase();
  const named = entries.filter((e) => e.name.toLowerCase() === lower);
  const [only] = named;
  if (only && named.length === 1) return { entry: only };
  if (named.length === 0) {
    throw new VaultError(
      'not-found',
      'No entry by that name in the vaults within reach: check the spelling with vitrine vault find <words>.',
    );
  }
  const vaultName = new Map(vaults.map((v) => [v.id, v.name]));
  return {
    matches: named.map((e) => ({ id: e.id, name: e.name, vault: vaultName.get(e.vaultId) ?? '' })),
  };
}

/**
 * Where a command's new entry goes: `global`, `project` (the caller's project's vault, the first by
 * name when it has several) or a vault's name; by default its project's, else Global.
 */
export function targetVault(vaults: VaultInfo[], wanted: string | null): VaultInfo {
  const global = vaults.find((v) => v.global);
  if (!global) throw new VaultError('damaged');
  const project = vaults.find((v) => !v.global);
  const key = wanted?.trim().toLowerCase() ?? '';
  if (key === '') return project ?? global;
  if (key === 'global') return global;
  if (key === 'project') {
    if (!project) {
      throw new VaultError(
        'not-found',
        'This session has no project vault: the owner adds one on the Vault page. Use --vault global.',
      );
    }
    return project;
  }
  const named = vaults.find((v) => v.name.toLowerCase() === key);
  if (!named) throw new VaultError('not-found', 'No such vault among those this session may use.');
  return named;
}

export const GENERATED_LENGTH = 24;
const MIN_GENERATED = 12;
const MAX_GENERATED = 128;
const CLASSES = [
  'ABCDEFGHJKLMNPQRSTUVWXYZ',
  'abcdefghijkmnopqrstuvwxyz',
  '23456789',
  '-_.!@#%+=',
] as const;
const ALPHABET = CLASSES.join('');

/** A random password with a letter of each case, a digit and a sign; 12 to 128 characters. */
export function generatePassword(length: number = GENERATED_LENGTH): string {
  if (!Number.isInteger(length) || length < MIN_GENERATED || length > MAX_GENERATED) {
    throw new VaultError(
      'bad-input',
      `A generated password has ${MIN_GENERATED} to ${MAX_GENERATED} characters.`,
    );
  }
  for (;;) {
    let out = '';
    for (let i = 0; i < length; i++) out += ALPHABET.charAt(randomInt(ALPHABET.length));
    if (CLASSES.every((set) => [...set].some((ch) => out.includes(ch)))) return out;
  }
}
