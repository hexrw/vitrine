// After a forced restart (docs/sessions.md, "Life cycle", rule C): which sessions the session
// daemon resumes by itself when it starts, and how it tells a stop on purpose from a forced one.
//
// The daemon keeps <data>/terminals/lifecycle.json (DaemonRecord): its pid, when it was last
// alive (written every minute and whenever a session starts, ends, or starts or stops working),
// the sessions running then and which of them were in the middle of a turn, and, once it stops
// cleanly, how it stopped. A stop is on purpose when whoever stopped it said so first, by writing
// <data>/terminals/stop-intent (install.sh before it restarts or removes the daemon, `vitrine
// session daemon --stop`, Ctrl+C on a daemon run by hand). Anything else is forced: a crash,
// `kill`, a power loss, or the machine shutting down, where launchd (or systemd) sends the same
// SIGTERM a deploy does (and SIGKILL after its exit timeout) but no intent was written. A daemon
// that died without stopping leaves a record with no stop at all: it was cut off when it was last
// alive.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { CacheStatus } from '../shared/types.ts';
import { terminalsDir, writePrivate } from './paths.ts';

/** What the daemon leaves for the next one. */
export interface DaemonRecord {
  pid: number;
  startedAt: number;
  /** When it was last known to run. */
  aliveAt: number;
  /** The sessions running then; `busy` while Claude was in the middle of a turn. */
  running: { id: string; busy: boolean }[];
  /** How it stopped; absent while it runs or when it died without stopping. */
  stop?: { at: number; onPurpose: boolean; by: string | null };
}

/** An intent older than this is not about the stop that follows: it is ignored. */
export const INTENT_FRESH_MS = 10 * 60_000;
/** A continue prompt sent to a session cut off while working (Continue, or by itself). */
export const CONTINUE_PROMPT =
  'Vitrine was restarted while you were working, which cut off your last turn. Continue where you left off.';

export const recordPath = () => join(terminalsDir(), 'lifecycle.json');
export const intentPath = () => join(terminalsDir(), 'stop-intent');

export function readRecord(path = recordPath()): DaemonRecord | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const pid = num(r.pid);
    const startedAt = num(r.startedAt);
    const aliveAt = num(r.aliveAt);
    if (pid === null || startedAt === null || aliveAt === null) return null;
    const running = Array.isArray(r.running)
      ? r.running.flatMap((x) => {
          const e = x as Record<string, unknown> | null;
          return e && typeof e.id === 'string' ? [{ id: e.id, busy: e.busy === true }] : [];
        })
      : [];
    const s = r.stop as Record<string, unknown> | undefined;
    const stopAt = s ? num(s.at) : null;
    const stop =
      s && stopAt !== null
        ? {
            at: stopAt,
            onPurpose: s.onPurpose === true,
            by: typeof s.by === 'string' ? s.by : null,
          }
        : undefined;
    return { pid, startedAt, aliveAt, running, ...(stop ? { stop } : {}) };
  } catch {
    return null;
  }
}

/** Whole or not at all (a temp file and a rename): a power loss mid-write leaves the last one. */
export function writeRecord(record: DaemonRecord, path = recordPath()): void {
  writePrivate(path, `${JSON.stringify(record)}\n`);
}

/** Says the daemon's next stop is on purpose (by: install, command, interrupt). */
export function writeIntent(by: string, now = Date.now(), path = intentPath()): void {
  writePrivate(path, `${JSON.stringify({ by, at: now })}\n`);
}

/** The intent written for this stop, when there is a fresh one. */
export function readIntent(now = Date.now(), path = intentPath()): { by: string } | null {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { by?: unknown; at?: unknown };
    const at = typeof raw.at === 'number' ? raw.at : 0;
    if (now - at > INTENT_FRESH_MS || at > now + 60_000) return null;
    return { by: typeof raw.by === 'string' ? raw.by : 'unknown' };
  } catch {
    return null;
  }
}

export function clearIntent(path = intentPath()): void {
  rmSync(path, { force: true });
}

/** A session that was running when the last daemon went, as the new one finds it. */
export interface RestartCandidate {
  id: string;
  /** Its record now: gone (removed), archived, or stopped by the owner since are not resumed. */
  state: 'running' | 'exited' | 'sleeping' | 'gone';
  archived: boolean;
  /** Its Claude session's prompt cache, when known. */
  cache: CacheStatus | null;
}

export type RestartSkip =
  | 'on-purpose'
  | 'unknown'
  | 'too-old'
  | 'off'
  | 'gone'
  | 'archived'
  | 'stopped'
  | 'no-cache'
  | 'expired'
  | 'limit';

export interface RestartPlan {
  /** The last daemon was cut off rather than stopped on purpose. */
  forced: boolean;
  /** When it was cut off: its stop, else when it was last alive. */
  cutAt: number | null;
  /** In the order they resume, with whether each was cut off in the middle of a turn. */
  resume: { id: string; busy: boolean }[];
  skipped: { id: string; why: RestartSkip }[];
}

export interface RestartSettings {
  /** How many may resume (sessionEagerResume); 0: none. */
  limit: number;
  /** Cut off longer ago than this: none resume (sessionRestartWithinHours, at most 24). */
  withinMs: number;
}

/**
 * Which sessions resume when a daemon starts: only after a forced stop, cut off less than
 * `withinMs` ago, among those running then, still hosted, not archived nor stopped since, whose
 * prompt cache is still alive; those cut off in the middle of a turn first, then the caches that
 * expire soonest; at most `limit`.
 */
export function planRestart(
  previous: DaemonRecord | null,
  candidate: (id: string) => RestartCandidate,
  settings: RestartSettings,
  now: number,
): RestartPlan {
  const ids = previous?.running ?? [];
  const skip = (why: RestartSkip) => ids.map((r) => ({ id: r.id, why }));
  if (!previous) return { forced: false, cutAt: null, resume: [], skipped: skip('unknown') };
  if (previous.stop?.onPurpose) {
    return { forced: false, cutAt: previous.stop.at, resume: [], skipped: skip('on-purpose') };
  }
  const cutAt = previous.stop?.at ?? previous.aliveAt;
  const base = { forced: true, cutAt };
  const within = Math.min(settings.withinMs, 24 * 3_600_000);
  if (settings.limit <= 0) return { ...base, resume: [], skipped: skip('off') };
  if (now - cutAt > within) return { ...base, resume: [], skipped: skip('too-old') };
  const skipped: RestartPlan['skipped'] = [];
  const able: { id: string; busy: boolean; expiresAt: number }[] = [];
  for (const run of ids) {
    const c = candidate(run.id);
    if (c.state === 'gone') skipped.push({ id: run.id, why: 'gone' });
    else if (c.archived) skipped.push({ id: run.id, why: 'archived' });
    else if (c.state === 'exited') skipped.push({ id: run.id, why: 'stopped' });
    else if (!c.cache || c.cache.lifetimeMs <= 0) skipped.push({ id: run.id, why: 'no-cache' });
    else if (c.cache.expiresAt <= now) skipped.push({ id: run.id, why: 'expired' });
    else able.push({ id: run.id, busy: run.busy, expiresAt: c.cache.expiresAt });
  }
  able.sort((a, b) => Number(b.busy) - Number(a.busy) || a.expiresAt - b.expiresAt);
  const limit = Math.min(10, Math.floor(settings.limit));
  for (const late of able.slice(limit)) skipped.push({ id: late.id, why: 'limit' });
  return {
    ...base,
    resume: able.slice(0, limit).map(({ id, busy }) => ({ id, busy })),
    skipped,
  };
}
