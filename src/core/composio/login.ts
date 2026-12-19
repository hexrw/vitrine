// The Composio login as a Connection (docs/composio.md): what a request to add or test one may
// carry, the key kinds refused, the Composio user Vitrine acts as, whether the `composio` setting
// is on, and the doctor's line. The login itself is kept by connections.ts, in connections.json.
import { randomBytes } from 'node:crypto';
import type { ConnectField, StoredComposioLogin } from '../connections.ts';
import type { Db } from '../db.ts';
import { getSettings } from '../settings.ts';
import { type ComposioRegion, isRegion, REGION_NAME, regionHost } from './client.ts';

/** Whether the `composio` setting is on: off (the default), nothing of Composio runs. */
export const composioOn = (db: Db | null): boolean => !!db && getSettings(db).composio === true;

/** What a person reads while it is off, and how to turn it on. */
export const COMPOSIO_OFF =
  'Composio is off: turn it on in Settings, Composio, or with vitrine settings set composio true.';

/**
 * Key kinds refused before anything is sent, by the prefix Composio's documentation gives
 * ("Authenticating to Composio"). A user key reaches "Every project the user can reach across
 * your organization", and sent as x-api-key "gets its own 401". An organisation key has no
 * documented prefix (it goes in x-org-api-key, which Vitrine never sends): Composio answers it
 * with 401, said as a wrong key. A prefix found later is one more line here.
 */
export const REFUSED_KEYS: readonly { prefix: string; why: string }[] = [
  {
    prefix: 'uak_',
    why: 'That is a Composio user key (it starts with uak_), which reaches every project of your organisation. Make a project API key instead: Settings → Project Settings → API Keys.',
  },
];

/** A Composio user id Vitrine acts as: vitrine_ and 12 random hex digits, never an address. */
export const newUserId = () => `vitrine_${randomBytes(6).toString('hex')}`;

/** The first and last two characters of a key, and nothing between; nothing of a short one. */
export const keyHint = (key: string): string =>
  key.length >= 16 ? `${key.slice(0, 2)}…${key.slice(-2)}` : '…';

export interface ComposioLoginInput {
  region: ComposioRegion;
  key: string;
  userId: string;
  /** The key is the one kept (none was typed). */
  keptKey: boolean;
}

/**
 * The region, key and user id of a request, checked for form. `region` (or `site`, as the other
 * connections send it) is us or eu, the kept login's when empty, else us. An empty key is the
 * kept one (Test and Edit). The user id is the kept one, or a new vitrine_… one.
 */
export function composioLoginInput(
  body: Record<string, unknown>,
  kept: StoredComposioLogin | null,
): { login: ComposioLoginInput } | { problem: string; field: ConnectField } {
  const typedRegion = [body.region, body.site].find((v) => typeof v === 'string' && v.trim());
  const region =
    typeof typedRegion === 'string' ? typedRegion.trim().toLowerCase() : (kept?.region ?? 'us');
  if (!isRegion(region)) {
    return { problem: 'Choose the region the key was made in: us or eu.', field: 'site' };
  }
  const typed = typeof body.token === 'string' ? body.token.replace(/\s+/g, '') : '';
  const key = typed || kept?.key || '';
  if (!key) {
    return {
      problem:
        "Paste a project API key from Composio's dashboard: Settings → Project Settings → API Keys.",
      field: 'token',
    };
  }
  const refused = REFUSED_KEYS.find((r) => key.startsWith(r.prefix));
  if (refused) return { problem: refused.why, field: 'token' };
  if (key.length > 2000 || !/^[\x21-\x7e]+$/.test(key)) {
    return { problem: 'That is not an API key: copy it again from Composio.', field: 'token' };
  }
  const given = typeof body.userId === 'string' ? body.userId.trim() : '';
  const userId = given || kept?.userId || newUserId();
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(userId)) {
    return {
      problem:
        'The Composio user id is letters, digits, _ . : or -, up to 64: never an email address.',
      field: 'token',
    };
  }
  return { login: { region, key, userId, keptKey: !typed } };
}

/** The host a Composio login is listed under: its region's API host. */
export const composioHost = (region: ComposioRegion) => regionHost(region);

/**
 * The doctor's line: off; on with no key; on, what the last test found and, when given, how many
 * apps were connected when last read (src/core/composio/apps.ts, never asked of Composio here).
 */
export function composioDoctorLine(
  on: boolean,
  kept: StoredComposioLogin | null,
  apps: number | null = null,
): string {
  if (!on) {
    return kept
      ? `off (a key is kept for the ${REGION_NAME[kept.region]} region; vitrine settings set composio true)`
      : 'off (vitrine settings set composio true)';
  }
  if (!kept) return 'on, no key (Settings, Composio)';
  const where = `${REGION_NAME[kept.region]} region, user ${kept.userId}`;
  const at = kept.checkedAt ? new Date(kept.checkedAt).toISOString() : null;
  const counted = apps === null ? '' : `; ${apps} app${apps === 1 ? '' : 's'} connected`;
  if (kept.problem)
    return `on, ${where}; the last test failed${at ? ` at ${at}` : ''}: ${kept.problem}${counted}`;
  if (!at)
    return `on, ${where}; added as ${kept.account ?? 'its project'}, not tested since${counted}`;
  return `on, ${where}; key answered as ${kept.account ?? 'its project'} at the last test (${at})${counted}`;
}
