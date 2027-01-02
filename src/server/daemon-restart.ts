// The restart of the session daemon that waits for a quiet moment (docs/sessions.md, "Restarting the
// daemon when nothing works"). The request is a row of the store (src/core/daemon-restart-store.ts); here,
// on the scheduler's tick, it is looked at what works now (src/core/daemon-quiet.ts), and once
// nothing has for a minute the daemon is restarted the way the owner's own restart does it
// (src/daemon/service.ts). A stop on purpose resumes nothing by itself, so the sessions a forced
// restart would resume (planRestart, the same settings) are woken from here.
//
// The tick waits for the whole of it, so nothing else of the scheduler's starts a session meanwhile.
// No daemon change: it is asked what every daemon answers, and told to stop.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { sessionCaches } from '../core/cache.ts';
import { type QuietSession, quietSince, SETTLE_MS, waitsFor } from '../core/daemon-quiet.ts';
import {
  type Asker,
  askRestart,
  beginRestart,
  cancelRestart,
  daemonRestart,
  endRestart,
} from '../core/daemon-restart-store.ts';
import { noticeKey, RESTART_ABOUT, tellCalledOff } from '../core/daemon-restart-told.ts';
import type { Db } from '../core/db.ts';
import { getHosted, listHosted, updateHosted, withSdkStatus } from '../core/hosted.ts';
import { withBoardFacts } from '../core/hosted-rows.ts';
import { raiseQuietly, rewordNotification } from '../core/inbox.ts';
import { lastLoad } from '../core/load-file.ts';
import { underWay } from '../core/moves.ts';
import { rootDir } from '../core/paths.ts';
import { timePrefs } from '../core/reminders.ts';
import { openRoutineRuns } from '../core/routines.ts';
import { startDueAt } from '../core/schedule-store.ts';
import { getSettings } from '../core/settings.ts';
import { call, hello } from '../daemon/client.ts';
import { FEATURES } from '../daemon/daemon.ts';
import type { Hello } from '../daemon/protocol.ts';
import { planRestart } from '../daemon/restart.ts';
import {
  lookCommand,
  NO_DAEMON,
  NOT_SERVED,
  type Restarted,
  restartRunning,
  serviceOf,
} from '../daemon/service.ts';
import { doneLine, pendingLine, RESTART_WAIT_MS, waitWords } from '../shared/daemon-restart.ts';
import { titleGiven } from '../shared/session-title.ts';
import { clockText } from '../shared/time-format.ts';
import type {
  DaemonRestartEnd,
  DaemonRestartRequest,
  DaemonRestartResponse,
  DaemonWait,
  HostedSession,
} from '../shared/types.ts';
import { looseEndsOf } from './lifecycle.ts';

/** With "Restart anyway": how long past the latest moment it still goes, as after a short sleep. */
const ANYWAY_LATE_MS = 10 * 60_000;
/** A page or a command that asks gets the last look while it is this fresh. */
const LOOK_FRESH_MS = 5_000;

/** What is asked of the session daemon and of the service that runs it. */
export interface RestartDaemon {
  hello(): Promise<Hello | null>;
  /** The sessions, one through the Agent SDK as one in a terminal (withSdkStatus). */
  list(): Promise<HostedSession[]>;
  /** What a session would lose besides a turn: one reader per look. */
  looseEnds(): ReturnType<typeof looseEndsOf>;
  /** Resumes one, in its turn in the daemon's queue; settles once it has started. */
  wake(id: string): Promise<unknown>;
  /** Whether a service runs it, which starts it again after a stop. */
  served(pid: number): Promise<boolean>;
  restart(pid: number): Promise<Restarted>;
}

export const restartDaemon = (): RestartDaemon => ({
  hello: () => hello(),
  list: async () => (await call('list', {}, { timeoutMs: 10_000 })).map(withSdkStatus),
  looseEnds: () => looseEndsOf(),
  wake: (id) => call('wake', { id }, { timeoutMs: 300_000 }),
  served: async (pid) => (await serviceOf(pid)) !== null,
  restart: (pid) => restartRunning(pid, 'when-idle'),
});

export interface DaemonRestartOptions {
  db: Db;
  /** The pages are told. */
  notify?: () => void;
  daemon?: RestartDaemon;
  /** Whether this machine is critically loaded; default as the load watch wrote it last. */
  critical?: (now: number) => boolean;
  /** When the installed build was made; null when there is none (from source). */
  builtAt?: () => number | null;
  now?: () => number;
}

const installedAt = (): number | null => {
  try {
    return statSync(join(rootDir(), 'dist', 'vitrine')).mtimeMs;
  } catch {
    return null;
  }
};

const nameOf = (s: HostedSession): string =>
  titleGiven(s, s.boardTitle ?? null, s.claudeTitle ?? null)?.trim() ||
  s.claudeTitle?.trim() ||
  s.cwd.split('/').filter(Boolean).at(-1) ||
  s.id.slice(0, 8);

export class DaemonRestart {
  readonly #db: Db;
  readonly #notify: () => void;
  readonly #daemon: RestartDaemon;
  readonly #critical: (now: number) => boolean;
  readonly #builtAt: () => number | null;
  readonly #now: () => number;
  /** The request the look below is about. */
  #about: string | null = null;
  #waits: DaemonWait[] = [];
  #lookedAt = 0;
  #quiet: number | null = null;
  /** What the notice says of it now. */
  #said = '';
  /** The daemon a service was found to run. */
  #served: number | null = null;
  #going = false;

  constructor(options: DaemonRestartOptions) {
    this.#db = options.db;
    this.#notify = options.notify ?? (() => {});
    this.#daemon = options.daemon ?? restartDaemon();
    this.#critical = options.critical ?? ((now) => lastLoad(now)?.level === 'critical');
    this.#builtAt = options.builtAt ?? installedAt;
    this.#now = options.now ?? Date.now;
  }

  /**
   * One look, on the scheduler's tick: `settled` false on a tick that saw a gap in the clock, after
   * which the quiet minute begins anew. True when something the pages show changed.
   */
  async tick(now = this.#now(), settled = true): Promise<boolean> {
    if (this.#going) return false;
    const { request } = daemonRestart(this.#db);
    if (!request) {
      this.#about = null;
      return false;
    }
    if (request.id !== this.#about) this.#forget(request.id);
    const daemon = await this.#daemon.hello();
    // A server that ended in the middle of a restart finds the next daemon, or none.
    if (daemon && daemon.startedAt > (request.goingAt ?? request.askedAt)) {
      return this.#end(request, { at: now, how: request.goingAt ? 'done' : 'other' }, daemon);
    }
    if (request.goingAt !== undefined) {
      if (now - request.goingAt < 2 * 60_000) return false;
      return this.#fail(request, 'the server ended in the middle of it', now);
    }
    if (daemon && !(await this.#isServed(daemon.pid))) return this.#fail(request, NOT_SERVED, now);
    await this.#look(now, daemon);
    this.#quiet = settled ? quietSince(this.#quiet, this.#waits, now) : null;
    if (daemon && this.#quiet !== null && now - this.#quiet >= SETTLE_MS) {
      return this.#go(request, daemon, now, false);
    }
    if (now >= request.until) {
      const anyway = request.by === 'owner' && getSettings(this.#db).daemonRestartAnyway === true;
      if (anyway && daemon && now - request.until < ANYWAY_LATE_MS) {
        return this.#go(request, daemon, now, true);
      }
      return this.#expire(request, now);
    }
    return this.#reword(request, now);
  }

  /** Why none can be asked for now, in words; null when one can. */
  async refusal(): Promise<string | null> {
    const daemon = await this.#daemon.hello();
    if (!daemon) return NO_DAEMON;
    return (await this.#isServed(daemon.pid)) ? null : NOT_SERVED;
  }

  async #isServed(pid: number): Promise<boolean> {
    if (this.#served !== pid && (await this.#daemon.served(pid))) this.#served = pid;
    return this.#served === pid;
  }

  /** As it stands, for the page and the command; looked at now when the last look is not fresh. */
  async view(now = this.#now()): Promise<DaemonRestartResponse> {
    const daemon = await this.#daemon.hello();
    const { request, last } = daemonRestart(this.#db);
    if (request && !this.#going) {
      if (request.id !== this.#about) this.#forget(request.id);
      if (now - this.#lookedAt > LOOK_FRESH_MS) await this.#look(now, daemon);
    }
    const built = this.#builtAt();
    const state = !request
      ? null
      : this.#going || request.goingAt !== undefined
        ? 'restarting'
        : this.#waits.length > 0
          ? 'waits'
          : 'quiet';
    return {
      daemon: daemon && {
        startedAt: daemon.startedAt,
        older: built !== null && built > daemon.startedAt,
        lacks: FEATURES.filter((f) => !daemon.features?.includes(f)),
      },
      request,
      state,
      waits: state === 'waits' ? this.#waits : [],
      last,
    };
  }

  #forget(id: string): void {
    this.#about = id;
    this.#waits = [];
    this.#lookedAt = 0;
    this.#quiet = null;
    this.#said = '';
  }

  async #sessions(): Promise<HostedSession[]> {
    const running = (await this.#daemon.list()).filter((s) => s.state === 'running');
    return withBoardFacts(this.#db, running);
  }

  /** What the list itself says of each. */
  #quietOf(running: HostedSession[]): QuietSession[] {
    const moving = underWay(this.#db);
    return running.map((s) => ({
      name: nameOf(s),
      status: s.status,
      startedAt: s.startedAt,
      typedAt: Math.max(s.inputAt ?? 0, s.promptedAt ?? 0) || null,
      moving: s.claudeSessionId !== null && moving.has(s.claudeSessionId),
    }));
  }

  /** What a restart waits for now. What costs more to read is read only when nothing else waits. */
  async #look(now: number, daemon: Hello | null): Promise<void> {
    const facts = {
      routines: openRoutineRuns(this.#db).filter((r) => r.outcome === 'running').length,
      dueAt: startDueAt(this.#db, now, 3 * 60_000),
      critical: this.#critical(now),
    };
    let waits: DaemonWait[];
    try {
      const running = daemon ? await this.#sessions() : null;
      const sessions = running && this.#quietOf(running);
      waits = waitsFor({ ...facts, sessions }, now);
      if (waits.length === 0 && running && sessions) {
        const ends = this.#daemon.looseEnds();
        const whole: QuietSession[] = [];
        for (const [i, s] of running.entries()) {
          const base = sessions[i];
          if (base) whole.push({ ...base, ...(await ends(s)) });
        }
        waits = waitsFor({ ...facts, sessions: whole }, now);
      }
    } catch (error) {
      // It went between the two questions, or would not say: nothing is restarted on a guess.
      console.error('vitrine: what the session daemon’s restart waits for:', error);
      waits = waitsFor({ ...facts, sessions: null }, now);
    }
    this.#waits = waits;
    this.#lookedAt = now;
  }

  /** `anyway`: also while something works, which the owner alone asks for. */
  async #go(
    request: DaemonRestartRequest,
    daemon: Hello,
    now: number,
    anyway: boolean,
  ): Promise<boolean> {
    const listed = await this.#sessions().catch(() => null);
    if (!anyway) {
      // The look read each session's screen, which takes a while: one may have begun a turn since.
      const sessions = listed && this.#quietOf(listed);
      const waits = waitsFor({ sessions, routines: 0, dueAt: null, critical: false }, now);
      if (waits.length > 0) {
        this.#waits = waits;
        this.#quiet = null;
        return this.#reword(request, now);
      }
    }
    const running = (listed ?? []).map((s) => ({ id: s.id, busy: s.status === 'busy' }));
    if (!beginRestart(this.#db, request, now)) return true;
    this.#going = true;
    this.#notify();
    try {
      const done = await this.#daemon.restart(daemon.pid);
      if ('failed' in done) return this.#fail(request, done.failed, this.#now());
      const resumed = this.#resume(running, now);
      const end: DaemonRestartEnd = {
        at: now,
        how: 'done',
        resumed,
        asleep: running.length - resumed,
        features: (done.daemon.features ?? []).filter((f) => !daemon.features?.includes(f)),
      };
      return this.#end(request, end, done.daemon);
    } catch (error) {
      console.error('vitrine: restarting the session daemon:', error);
      const why = error instanceof Error ? error.message : String(error);
      return this.#fail(request, why, this.#now());
    } finally {
      this.#going = false;
    }
  }

  /**
   * Wakes the sessions a forced restart would resume: those whose prompt cache is alive, as many as
   * the setting says, marked as those are. The rest sleep until opened. How many.
   */
  #resume(running: { id: string; busy: boolean }[], now: number): number {
    const settings = getSettings(this.#db);
    const rows = new Map(listHosted(this.#db).map((r) => [r.id, r]));
    const claudeIds = running.flatMap((r) => rows.get(r.id)?.claudeSessionId ?? []);
    const caches = sessionCaches(this.#db, claudeIds, claudeIds, now);
    const plan = planRestart(
      { pid: 0, startedAt: 0, aliveAt: now, running },
      (id) => {
        const row = rows.get(id);
        return {
          id,
          state: !row ? 'gone' : row.state === 'exited' ? 'exited' : 'sleeping',
          archived: row?.archivedAt != null,
          cache: row?.claudeSessionId ? (caches.get(row.claudeSessionId) ?? null) : null,
        };
      },
      { limit: settings.sessionEagerResume ?? 3, withinMs: 3_600_000 },
      now,
    );
    for (const { id, busy } of plan.resume) {
      // Cut off in the middle of a turn, with "Restart anyway": its page offers Continue.
      updateHosted(this.#db, id, { cutBusy: busy ? 1 : 0 });
      // One at a time in the daemon's queue, which the tick does not wait for.
      this.#daemon
        .wake(id)
        .then(() => {
          const startedAt = getHosted(this.#db, id)?.startedAt ?? now;
          updateHosted(this.#db, id, { restartResumedAt: startedAt });
          this.#notify();
        })
        .catch((error: unknown) =>
          console.error(`vitrine: waking ${id} after the session daemon’s restart:`, error),
        );
    }
    return plan.resume.length;
  }

  #clock(at: number): string {
    return clockText(at, timePrefs(getSettings(this.#db)));
  }

  /** It was restarted: the Inbox says when, and what came of it. */
  #end(request: DaemonRestartRequest, end: DaemonRestartEnd, daemon: Hello): boolean {
    if (!endRestart(this.#db, request.id, end)) return true;
    const at = this.#clock(daemon.startedAt);
    if (end.how === 'other') {
      // Restarted some other way: whoever did it knows, and the notice that it waits is settled.
      rewordNotification(this.#db, noticeKey(request.id), {
        title: `The session daemon was restarted at ${at}`,
        body: 'It was restarted another way, so the restart that waited is no longer needed.',
      });
      return true;
    }
    const counted = end.resumed !== undefined;
    const idle = counted && this.#waits.length === 0;
    raiseQuietly(
      this.#db,
      {
        kind: 'daemon-restart',
        title: `The session daemon was restarted at ${at}${idle ? ' while nothing worked' : ''}`,
        body: counted ? `${doneLine(end)}.` : 'The sessions that ran sleep until you open them.',
        about: RESTART_ABOUT,
        key: noticeKey(request.id),
      },
      { goesOn: true },
    );
    return true;
  }

  #fail(request: DaemonRestartRequest, why: string, now: number): boolean {
    if (!endRestart(this.#db, request.id, { at: now, how: 'failed', why })) return true;
    raiseQuietly(
      this.#db,
      {
        kind: 'daemon-restart',
        severity: 'warning',
        title: 'The session daemon could not be restarted',
        body: `${why.charAt(0).toUpperCase()}${why.slice(1)}. Look with: vitrine session daemon --check, then ${lookCommand()}`,
        about: RESTART_ABOUT,
        key: noticeKey(request.id),
      },
      { goesOn: true },
    );
    return true;
  }

  #expire(request: DaemonRestartRequest, now: number): boolean {
    if (!endRestart(this.#db, request.id, { at: now, how: 'expired' })) return true;
    const held = this.#waits.map(waitWords).join(', ');
    const at = this.#clock(now);
    raiseQuietly(
      this.#db,
      {
        kind: 'daemon-restart',
        severity: 'notice',
        title: 'The session daemon was not restarted: no quiet moment came',
        body: `${held ? `At ${at}, the latest moment, ${held}` : `The latest moment came at ${at}`}. Ask again, or restart it yourself.`,
        about: RESTART_ABOUT,
        key: noticeKey(request.id),
      },
      { goesOn: true },
    );
    return true;
  }

  /** The notice of a session's request says what it waits for now, without a new sound. */
  #reword(request: DaemonRestartRequest, now: number): boolean {
    const state = this.#waits.length > 0 ? 'waits' : 'quiet';
    const prefs = timePrefs(getSettings(this.#db));
    const body = `${pendingLine({ request, state, waits: this.#waits }, now, prefs)}.`;
    if (body === this.#said) return false;
    this.#said = body;
    rewordNotification(this.#db, noticeKey(request.id), { body });
    return true;
  }
}

export const DAEMON_PREFIX = '/api/session-daemon';
const RESTART_PATH = `${DAEMON_PREFIX}/restart`;
const OWNER: Asker = { by: 'owner' };

/**
 * The owner's asking, calling off and reading (the gate's tables hold who may). A session asks with
 * the command, which writes the store in its own name.
 */
export function daemonRestartRoutes(
  app: Hono,
  db: Db,
  restart: Pick<DaemonRestart, 'view' | 'refusal'>,
  body: (req: Request) => Promise<Record<string, unknown>>,
  notify: () => void,
): void {
  app.get(DAEMON_PREFIX, async (c) =>
    c.json((await restart.view()) satisfies DaemonRestartResponse),
  );

  app.post(RESTART_PATH, async (c) => {
    const { byMs = RESTART_WAIT_MS } = await body(c.req.raw);
    if (typeof byMs !== 'number') return c.json({ error: 'expected { byMs?: number }' }, 400);
    const refused = await restart.refusal();
    if (refused) return c.json({ error: refused }, 409);
    const asked = askRestart(db, OWNER, byMs);
    if ('refused' in asked) return c.json({ error: asked.refused }, 400);
    if (asked.outcome === 'going') return c.json({ error: 'it restarts at this moment' }, 409);
    notify();
    return c.json(await restart.view());
  });

  app.delete(RESTART_PATH, async (c) => {
    const done = cancelRestart(db, OWNER);
    if ('refused' in done) {
      return done.refused === 'going'
        ? c.json({ error: 'it restarts at this moment' }, 409)
        : c.json({ error: 'no restart of the session daemon waits' }, 404);
    }
    tellCalledOff(db, done.cancelled);
    notify();
    return c.json(await restart.view());
  });
}
