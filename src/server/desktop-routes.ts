// What the desktop app asks before it opens its window (docs/desktop.md): whether a Vitrine is here,
// which one, and whether its session daemon answers. Reading only and nothing private, so any
// caller on this computer may; a paired device has no use for it (src/server/mac-only.ts). The app
// waits two seconds in all, so a daemon that does not answer in one counts as down.
import type { Hono } from 'hono';
import packageJson from '../../package.json' with { type: 'json' };
import { call } from '../daemon/client.ts';
import type { DesktopStatusResponse } from '../shared/types.ts';

const DAEMON_MS = 1000;

/** Whether the session daemon answers; `socket`: this install's when not given. */
const daemonAnswers = (socket?: string): Promise<boolean> =>
  call('hello', {}, { socket, timeoutMs: DAEMON_MS }).then(
    () => true,
    () => false,
  );

export function desktopRoutes(app: Hono, { socket }: { socket?: string } = {}): void {
  app.get('/api/desktop/status', async (c) =>
    c.json({
      version: packageJson.version,
      daemon: await daemonAnswers(socket),
    } satisfies DesktopStatusResponse),
  );
}
