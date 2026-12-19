// Composio's entry in Settings (docs/composio.md), as rules and words: the login in the
// Connections list, what the entry shows (off, no key, a key kept), who the key answered as, the
// request Test and Save send, the key kind refused before anything is sent, and the palette's
// entry. No DOM: tested in composio.test.ts and menus.test.ts.
import type { Connection, ConnectRequest } from '@shared/types';
import { COMPOSIO } from './glossary-composio';
import type { SettingsSearch } from './route-search';

/** The palette's entry: Settings, searched to the Composio group (docs/web.md). */
export const COMPOSIO_PALETTE = {
  id: 'composio',
  label: COMPOSIO.title,
  words: 'apps gmail outlook mail api key region connection connections login settings',
  search: { q: COMPOSIO.title },
} as const satisfies {
  id: string;
  label: string;
  words: string;
  search: SettingsSearch & { q: string };
};

export type ComposioRegion = 'us' | 'eu';

export const COMPOSIO_REGIONS: readonly ComposioRegion[] = ['us', 'eu'];

export const isComposioRegion = (v: unknown): v is ComposioRegion => v === 'us' || v === 'eu';

/** The Composio login in the Connections list, if one is kept. */
export const composioOf = (connections: readonly Connection[]): Connection | null =>
  connections.find((c) => c.provider === 'composio') ?? null;

export type ComposioView =
  /** The setting is off: nothing runs; a kept key can still be removed. */
  | { kind: 'off'; kept: Connection | null }
  /** On, no key yet: the form. */
  | { kind: 'none' }
  /** On, a key kept: its line, Test, Change key and Remove. */
  | { kind: 'kept'; kept: Connection };

export function composioView(on: boolean, kept: Connection | null): ComposioView {
  if (!on) return { kind: 'off', kept };
  return kept ? { kind: 'kept', kept } : { kind: 'none' };
}

/** The kept key in one line: region, the user Vitrine acts as, the key's ends. */
export function keptLine(c: Pick<Connection, 'region' | 'userId' | 'keyHint'>): string {
  return COMPOSIO.kept(COMPOSIO.regions[c.region ?? 'us'], c.userId ?? '?', c.keyHint ?? '…');
}

/** Who the key is: why the last test failed, who it answered as, or not tested since added. */
export function composioWho(c: Pick<Connection, 'account' | 'problem' | 'testedAt'>): {
  text: string;
  failed: boolean;
} {
  if (c.problem) return { text: COMPOSIO.lastFailed(c.problem), failed: true };
  if (c.account) return { text: COMPOSIO.as(c.account), failed: false };
  return { text: COMPOSIO.notTested, failed: false };
}

/** Test's and Save's request: the key typed (empty: the kept one) and the region. */
export function composioRequest(key: string, region: ComposioRegion): ConnectRequest {
  return { site: region, region, token: key.replace(/\s+/g, '') };
}

/** Why a typed key is refused before it is sent: a user key. The server refuses it too. */
export function composioKeyProblem(key: string): string | null {
  return key.trim().startsWith('uak_') ? COMPOSIO.userKey : null;
}

/** Whether Test and Save can go: a key typed and not refused, or the kept one in its region. */
export function composioReady(
  key: string,
  region: ComposioRegion,
  kept: Pick<Connection, 'region'> | null,
): boolean {
  if (key.trim() !== '') return composioKeyProblem(key) === null;
  return kept !== null && (kept.region ?? 'us') === region;
}
