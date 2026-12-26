// What the desktop app asks (docs/desktop.md): before it opens its window, whether a Vitrine is
// here, which one, and whether its session daemon answers; then every few seconds, for its menu bar
// item, what waits on the owner and what is at work (src/core/desktop.ts). Reading only. The app
// waits two seconds in all, so a daemon that does not answer in one counts as down.
//
// Who may: any process of the owner's on this computer, a session's too, as the session list
// (`GET /api/sessions`) says the same of each session. A paired device has no use for it
// (src/server/mac-only.ts). A caller from outside, another account of this computer among them,
// hears the version and the daemon only: part of the rest is the daemon's list, which such a caller
// does not get without the board access token either (src/server/terminals.ts).
import type { Hono } from 'hono';
import packageJson from '../../package.json' with { type: 'json' };
import type { Db } from '../core/db.ts';
import { desktopNow } from '../core/desktop.ts';
import { listHosted, toHosted, withSdkStatus } from '../core/hosted.ts';
import { withLifecycle } from '../daemon/archive.ts';
import { call } from '../daemon/client.ts';
import type { DesktopStatusResponse, HostedSession } from '../shared/types.ts';
import { callerOf } from './gate.ts';

const DAEMON_MS = 1000;

/**
 * The sessions Vitrine runs, asked of the daemon: its answer is also how it is known to be up.
 * Without one, the records alone, on which nothing asks.
 */
async function askDaemon(
  db: Db,
  socket?: string,
): Promise<{ daemon: boolean; hosted: HostedSession[] }> {
  const list = await call('list', {}, { socket, timeoutMs: DAEMON_MS }).catch(() => null);
  return list
    ? { daemon: true, hosted: withLifecycle(db, list).map(withSdkStatus) }
    : { daemon: false, hosted: listHosted(db).map((row) => toHosted(row)) };
}

/** `socket`: the session daemon's, this install's when not given. */
export function desktopRoutes(app: Hono, db: Db, { socket }: { socket?: string } = {}): void {
  app.get('/api/desktop/status', async (c) => {
    const { daemon, hosted } = await askDaemon(db, socket);
    const about = { version: packageJson.version, daemon };
    return c.json(
      (callerOf(c).kind === 'local'
        ? { ...about, ...desktopNow(db, hosted) }
        : about) satisfies DesktopStatusResponse,
    );
  });
}
