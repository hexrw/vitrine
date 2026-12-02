// The long-running server: HTTP plus change detection.
//
// Change detection costs next to nothing while nobody looks: a file watcher on
// Claude Code's sessions folder and a sweep every 15 s for processes that died.
// Only while a browser holds the event stream open does the server also poll
// SQLite's data_version once a second, to notice writes made by the CLI.
import { existsSync, type FSWatcher, watch } from 'node:fs';
import { join } from 'node:path';
import { type Db, dataVersion, open } from '../core/db.ts';
import { claudeDir, homeDir, listenHost, listenPort } from '../core/paths.ts';
import { syncLive } from '../core/sessions.ts';
import { ChangeHub, createApp } from './app.ts';

export interface WatchOptions {
  db: Db;
  hub: ChangeHub;
  /** How often to check for writes by other processes while a client listens. */
  pollMs?: number;
  /** How often to look for sessions whose process died without a file change. */
  sweepMs?: number;
  /** How long the sessions folder must be quiet before it is read. */
  debounceMs?: number;
}

/** Starts change detection; returns a function that stops it. */
export function watchChanges({
  db,
  hub,
  pollMs = 1000,
  sweepMs = 15_000,
  debounceMs = 250,
}: WatchOptions): () => void {
  const sync = () => {
    try {
      if (syncLive(db)) hub.notify();
    } catch (error) {
      console.error('vitrine: session sync failed:', error);
    }
  };

  let watcher: FSWatcher | null = null;
  let pending: ReturnType<typeof setTimeout> | null = null;
  const watchSessions = () => {
    const dir = join(claudeDir(), 'sessions');
    if (watcher || !existsSync(dir)) return;
    try {
      watcher = watch(dir, () => {
        if (pending) clearTimeout(pending);
        pending = setTimeout(() => {
          pending = null;
          sync();
        }, debounceMs);
      });
      watcher.on('error', () => {
        watcher?.close();
        watcher = null; // the next sweep tries again
      });
    } catch {
      watcher = null;
    }
  };

  const sweep = setInterval(() => {
    watchSessions();
    sync();
  }, sweepMs);
  watchSessions();
  sync();

  let poll: ReturnType<typeof setInterval> | null = null;
  let seen = dataVersion(db);
  const onClients = (clients: number) => {
    if (clients > 0 && !poll) {
      seen = dataVersion(db);
      poll = setInterval(() => {
        const version = dataVersion(db);
        if (version !== seen) {
          seen = version;
          hub.notify();
        }
      }, pollMs);
    } else if (clients === 0 && poll) {
      clearInterval(poll);
      poll = null;
    }
  };
  const stopWatchingClients = hub.onClients(onClients);
  onClients(hub.clients);

  return () => {
    clearInterval(sweep);
    if (pending) clearTimeout(pending);
    if (poll) clearInterval(poll);
    poll = null;
    stopWatchingClients();
    watcher?.close();
    watcher = null;
  };
}

export interface ServeOptions {
  host?: string;
  port?: number;
}

export interface Running {
  server: ReturnType<typeof Bun.serve>;
  url: string;
  stop(): Promise<void>;
}

export function serve({ host = listenHost(), port = listenPort() }: ServeOptions = {}): Running {
  const db = open();
  const hub = new ChangeHub();
  const app = createApp({ db, hub });
  const server = Bun.serve({
    hostname: host,
    port,
    fetch(req, srv) {
      // The event stream is quiet between changes; keep Bun from closing it.
      if (new URL(req.url).pathname === '/api/events') srv.timeout(req, 0);
      return app.fetch(req);
    },
  });
  const stopWatching = watchChanges({ db, hub });
  const url = `http://${host}:${server.port}`;
  console.log(`vitrine on ${url}  data: ${homeDir()}`);
  return {
    server,
    url,
    async stop() {
      stopWatching();
      hub.close();
      await server.stop(true);
      db.sqlite.close();
    },
  };
}

if (import.meta.main) {
  const running = serve();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      running.stop().finally(() => process.exit(0));
    });
  }
}
