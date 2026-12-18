// The settings' endpoints (src/shared/types.ts, settings): read them all, change one or several,
// put some or all back to their defaults, and the registry that describes every one.
//
// A write must name this server in its Host header (a page that rebinds its own name to
// 127.0.0.1 cannot), come from this server's own pages (Origin, when sent, is this server; a
// browser's Sec-Fetch-Site is not cross-site), and come from this machine directly (a loopback
// peer, no proxy headers) or carry the board access token, as the terminals' endpoints require.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { secret } from '../core/secrets.ts';
import {
  getSettings,
  parseResetKeys,
  parseSettingsPatch,
  resetSettings,
  SettingsError,
  setSettings,
} from '../core/settings.ts';
import { sameToken } from '../daemon/paths.ts';
import { followSettings } from '../hooks/follow-settings.ts';
import { SETTING_GROUPS, SETTINGS } from '../shared/settings-registry.ts';
import type { SettingsRegistryResponse, SettingsResponse } from '../shared/types.ts';
import { isLoopback, PROXY_HEADERS } from './gate.ts';
import { peerOf, refused } from './skill-routes.ts';

export interface SettingsRouteOptions {
  /** Tells every open page that something changed. */
  notify: () => void;
  /** The board access token; the secrets' when not given. */
  boardToken?: () => string | undefined;
}

/**
 * Why a change is refused, or null: its own pages or no browser (Host is the gate's,
 * src/server/gate.ts), and this machine or the board access token. The Inbox's raise route takes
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
  const peer = peerOf(c);
  if (peer !== null && isLoopback(peer) && !PROXY_HEADERS.some((h) => req.headers.has(h))) {
    return null;
  }
  const board = boardToken();
  const given =
    req.headers.get('x-vitrine-board-token') ??
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ??
    null;
  if (board && sameToken(given, board)) return null;
  return `${what} only from this machine, or with the board access token`;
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

export function settingsRoutes(
  app: Hono,
  db: Db,
  { notify, boardToken = () => secret('boardToken') }: SettingsRouteOptions,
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

  /** Runs a change; bad input answers 400 with what the setting takes. */
  const change = async (c: Context, run: () => Promise<SettingsResponse>) => {
    try {
      const answer = await run();
      notify();
      return c.json(answer);
    } catch (error) {
      if (error instanceof SettingsError) return c.json({ error: error.message }, 400);
      throw error;
    }
  };

  app.get('/api/settings', (c) => c.json({ settings: getSettings(db) } satisfies SettingsResponse));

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
      return followed(() => setSettings(db, patch));
    }),
  );

  app.post('/api/settings/reset', (c) =>
    change(c, async () => {
      const keys = parseResetKeys(await body(c));
      return followed(() => resetSettings(db, keys));
    }),
  );
}
