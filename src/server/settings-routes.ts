// The settings' endpoints (src/shared/types.ts, settings): read them all, change one or several,
// put some or all back to their defaults, and the registry that describes every one.
//
// A write must name this server in its Host header (a page that rebinds its own name to
// 127.0.0.1 cannot), come from this server's own pages (Origin, when sent, is this server; a
// browser's Sec-Fetch-Site is not cross-site), and come from this machine directly (a loopback
// peer, no proxy headers) or carry the board access token, as the terminals' endpoints require.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { AWAKE_OFF } from '../core/keep-awake.ts';
import { secret } from '../core/secrets.ts';
import {
  getSettings,
  parseResetKeys,
  parseSettingsPatch,
  resetSettings,
  SettingsError,
  setSettings,
} from '../core/settings.ts';
import { type FindSession, sessionByProcess } from '../core/vault/caller.ts';
import { followSettings } from '../hooks/follow-settings.ts';
import { SETTING_GROUPS, SETTINGS } from '../shared/settings-registry.ts';
import type {
  KeepAwakeResponse,
  KeepAwakeState,
  SettingsRegistryResponse,
  SettingsResponse,
} from '../shared/types.ts';
import { boardTokenHeld, type Caller, callerOf, refusalFor } from './gate.ts';
import { MAC_ONLY_SETTINGS, macOnlyRoute, sessionMayChange } from './mac-only.ts';
import { CALLER_GONE, CALLER_GONE_STATUS } from './peers.ts';
import { tracedTo } from './remote/own-page.ts';
import { refused } from './skill-routes.ts';

export interface SettingsRouteOptions {
  /** Tells every open page that something changed. */
  notify: () => void;
  /** The board access token; the secrets' when not given. */
  boardToken?: () => string | undefined;
  /**
   * Keep this Mac awake's keeper (src/server/awake/keeper.ts): what it does now, for GET
   * /api/settings/keep-awake, and told at once when a setting changed.
   */
  awake?: { state(): KeepAwakeState; changed(): void };
  /** How the session behind a connection is found; tests hand their own. */
  findSession?: FindSession;
}

/**
 * Why a change is refused, or null: its own pages or no browser (Host is the gate's,
 * src/server/gate.ts), and this machine, a paired device (not on a Mac-only route: the gate
 * refused it before this) or, from outside, the board access token. The Inbox's raise route takes
 * the same check, and so do the data and the backup (app.ts).
 */
export function writeRefused(
  c: Context,
  boardToken: () => string | undefined,
  what = 'settings change',
): string | null {
  const req = c.req.raw;
  const why = refused(req);
  if (why) return why;
  const caller = callerOf(c);
  if (caller.kind === 'local') return null;
  if (caller.kind === 'device' && !macOnlyRoute(req.method, new URL(req.url).pathname)) return null;
  if (caller.kind === 'outside' && boardTokenHeld(req, boardToken())) return null;
  return refusalFor(caller, `${what} only from this machine, or with the board access token`);
}

/** Why a device may not change these settings (the Mac-only list), or null. */
export function macOnlySettingsRefused(caller: Caller, keys: readonly string[]): string | null {
  if (caller.kind !== 'device') return null;
  const named = keys.filter((key) => (MAC_ONLY_SETTINGS as ReadonlySet<string>).has(key));
  return named.length > 0 ? `${named.join(', ')} change only on this machine` : null;
}

async function body(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new SettingsError('expected JSON');
  }
}

/** Who asks may not change it: a device a Mac-only setting, a session one that holds sessions. */
class NotTheirs extends Error {
  readonly status: 403 | typeof CALLER_GONE_STATUS;
  constructor(why: string) {
    super(why);
    this.status = why === CALLER_GONE ? CALLER_GONE_STATUS : 403;
  }
}

/** Why a session's request changes none of these settings; no names: every setting at once. */
export const noSessionSets = (keys: readonly string[]): string =>
  `A Claude Code session asked for this. Only the owner ${
    keys.length > 0 ? `changes ${keys.join(', ')}` : 'puts every setting back at once'
  }: ask them to, in Settings, or with vitrine settings in their own terminal.`;

export function settingsRoutes(
  app: Hono,
  db: Db,
  {
    notify,
    boardToken = () => secret('boardToken'),
    awake,
    findSession = sessionByProcess,
  }: SettingsRouteOptions,
): void {
  for (const path of ['/api/settings', '/api/settings/*']) {
    app.use(path, async (c, next) => {
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
        const no = writeRefused(c, boardToken);
        if (no) return c.json({ error: no }, 403);
      }
      await next();
    });
  }

  /**
   * Why a session's request, or one whose caller is gone, may not change these (null: every one),
   * or null. The caller is traced only for a setting that holds sessions, so a change of looks
   * costs no walk.
   */
  const sessionRefused = async (
    c: Context,
    keys: readonly string[] | null,
  ): Promise<string | null> => {
    const theirs = SETTINGS.filter((def) => keys?.includes(def.key) && !sessionMayChange(def));
    if ((keys !== null && theirs.length === 0) || callerOf(c).kind === 'device') return null;
    const by = await tracedTo(c, findSession);
    if (by === 'gone') return CALLER_GONE;
    return by === 'session' ? noSessionSets(theirs.map((d) => d.key)) : null;
  };

  /** Runs a change; bad input answers 400 with what the setting takes. */
  const change = async (c: Context, run: () => Promise<SettingsResponse>) => {
    try {
      const answer = await run();
      notify();
      awake?.changed();
      return c.json(answer);
    } catch (error) {
      if (error instanceof SettingsError) return c.json({ error: error.message }, 400);
      if (error instanceof NotTheirs) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };

  app.get('/api/settings', (c) => c.json({ settings: getSettings(db) } satisfies SettingsResponse));

  // What Keep this Mac awake does now: a paired device may read it (src/server/mac-only.ts), as it
  // explains a Mac that cannot be reached; with no keeper (a test's app), off.
  app.get('/api/settings/keep-awake', (c) =>
    c.json({ keepAwake: awake?.state() ?? AWAKE_OFF } satisfies KeepAwakeResponse),
  );

  app.get('/api/settings/registry', (c) =>
    c.json({ groups: SETTING_GROUPS, settings: SETTINGS } satisfies SettingsRegistryResponse),
  );

  /** A change, then what follows it outside the store (the vault's rule and sentences). */
  const followed = (write: () => SettingsResponse['settings']): SettingsResponse => {
    const before = getSettings(db);
    const settings = write();
    for (const line of followSettings(before, settings)) console.log(`vitrine: ${line}`);
    return { settings };
  };

  app.patch('/api/settings', (c) =>
    change(c, async () => {
      const patch = parseSettingsPatch(await body(c));
      const no =
        macOnlySettingsRefused(callerOf(c), Object.keys(patch)) ??
        (await sessionRefused(c, Object.keys(patch)));
      if (no) throw new NotTheirs(no);
      return followed(() => setSettings(db, patch));
    }),
  );

  app.post('/api/settings/reset', (c) =>
    change(c, async () => {
      const keys = parseResetKeys(await body(c));
      // Every setting, when no keys are named: the Mac-only ones among them.
      const no =
        macOnlySettingsRefused(callerOf(c), keys ?? [...MAC_ONLY_SETTINGS]) ??
        (await sessionRefused(c, keys));
      if (no) throw new NotTheirs(no);
      return followed(() => resetSettings(db, keys));
    }),
  );
}
