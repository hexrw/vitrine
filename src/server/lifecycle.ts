// The web server's part of the sessions' life cycle (docs/sessions.md, "Life cycle"), on methods
// every session daemon has (list, read, stop, prompt) plus queueWake where the daemon has it:
//
//   A  opening a session: brought back when archived, and its wake queued (POST .../:id/open);
//   B  the sweep puts a running session to sleep when long idle (sleepIdle): the daemon stops it
//      the way it stops every session when it restarts, and the record says sleeping, with why;
//   C  Continue: the short prompt for a session a forced restart cut off in the middle of a turn;
//   D  archive and bring back, hosted or board sessions, from the Sessions page and the board
//      (archiveSessions in src/daemon/archive.ts, which the command shares), what archiving
//      leaves open (leftovers), and the sweep's own archiving (archiveUntouched).
//
// The rules themselves are plain functions in src/core/lifecycle.ts. Rule B lives here rather
// than in the daemon: it needs the board's knowledge (the transcript's last write, what runs in
// the background) that the server reads anyway, and it takes effect with a web deploy. It needs a
// daemon that reports the input box's unsent text (`read` answers `draft`): with an older one the
// draft is unknown and nothing is put to sleep.
import { inArray } from 'drizzle-orm';
import type { Hono } from 'hono';
import { sessionNow } from '../core/calls.ts';
import { openRequest } from '../core/compact-store.ts';
import type { Db } from '../core/db.ts';
import {
  findHosted,
  getHosted,
  HostedError,
  type HostedRow,
  hasTerminal,
  listHosted,
  toHosted,
  withSdkStatus,
} from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import {
  archive,
  archiveFacts,
  autoArchive,
  backgroundCommand,
  HOUR_MS,
  type IdleVerdict,
  idleRule,
  type LeftoverTarget,
  leftovers,
  type ProcessLine,
  parseProcesses,
  setKeepAwake,
  unarchive,
} from '../core/lifecycle.ts';
import { setLimitSwitch } from '../core/limit-wake.ts';
import { goingHosted } from '../core/long/keep-store.ts';
import { openedAt } from '../core/read-marks.ts';
import { previewRemoval, removeSessions } from '../core/removal.ts';
import { runCommand } from '../core/run.ts';
import * as t from '../core/schema.ts';
import { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import {
  archiveSessions,
  type LifecycleOptions,
  putToSleep,
  withLifecycle,
} from '../daemon/archive.ts';
import { call, DaemonError, DaemonUnavailable } from '../daemon/client.ts';
import { CONTINUE_PROMPT } from '../daemon/restart.ts';
import {
  type CompactBlock,
  compactBlock,
  compactCommand,
  compactFocus,
} from '../shared/compact-now.ts';
import type {
  ArchivedWhy,
  HostedArchiveResponse,
  HostedSession,
  HostedSessionResponse,
  SessionLeftoversResponse,
  SessionRemovalResponse,
} from '../shared/types.ts';
import { callerOf } from './gate.ts';

export type { LifecycleOptions };

const isUnknownMethod = (error: unknown) =>
  error instanceof DaemonError && /unknown method/.test(error.message);

/** The daemon's view of every record, or the records alone when no daemon answers. */
async function hostedViews(db: Db, opts: LifecycleOptions): Promise<HostedSession[]> {
  try {
    return withLifecycle(db, await call('list', {}, opts)).map(withSdkStatus);
  } catch (error) {
    if (!(error instanceof DaemonUnavailable)) throw error;
    return listHosted(db).map((row) => toHosted(row));
  }
}

// ------------------------------------------------------------------ A: open

/**
 * A deliberate open of a hosted session (a click or Enter on its row, a link, its page loaded in a
 * visible tab): one that does not run gets its wake queued. The page never asks it for an archived
 * one (showing it is not asking for it, `wakeDelay`); one asked anyway is brought back. An older
 * daemon without the queue wakes it at once.
 */
export async function openSession(
  db: Db,
  ref: string,
  size: { cols?: number; rows?: number },
  opts: LifecycleOptions = {},
): Promise<HostedSession> {
  const row = findHosted(db, ref);
  if (row.archivedAt !== null) unarchive(db, [row.id]);
  const view = withLifecycle(db, [await call('get', { id: row.id }, opts)])[0];
  if (!view || view.state === 'running') return view ?? toHosted(row);
  try {
    return withLifecycle(db, [await call('queueWake', { id: row.id, ...size }, opts)])[0] ?? view;
  } catch (error) {
    if (!isUnknownMethod(error)) throw error;
    return withLifecycle(db, [await call('wake', { id: row.id, ...size }, opts)])[0] ?? view;
  }
}

// -------------------------------------------------------------- B: idle sleep

export interface IdleSweepOptions extends LifecycleOptions {
  now?: number;
  /** How long idle before sleeping; sessionSleepAfterHours when not given. */
  limitMs?: number;
  /** Every process (`ps`), asked once per sweep and only when a session needs it. */
  processes?: () => Promise<ProcessLine[]>;
  /** Background work Claude Code keeps for a Claude session: running tasks plus scheduled ones. */
  background?: (claudeSessionId: string, cwd: string) => number;
}

export async function allProcesses(): Promise<ProcessLine[]> {
  const ran = await runCommand(['ps', '-A', '-o', 'pid=,ppid=,args='], {
    timeoutMs: 10_000,
    stderr: 'ignore',
  });
  return ran.code === 0 ? parseProcesses(ran.out) : [];
}

/** Background commands, monitors, subagents and things scheduled, as the Activity panel reads them. */
export function stateBackground(claudeSessionId: string, cwd: string): number {
  const live = readLive().get(claudeSessionId);
  const now = sessionNow(claudeSessionId, () => locateTranscript(claudeSessionId, cwd), {
    waitingFor: live?.waitingFor ?? null,
    cwd: live?.cwd ?? cwd,
  });
  const marks = now?.marks;
  return marks ? marks.background + marks.scheduled : 0;
}

/** When each Claude session last wrote: its transcript as the board read it, its status change. */
function outputTimes(db: Db, claudeIds: string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (claudeIds.length === 0) return out;
  const later = (id: string, at: number | null) => {
    if (at !== null && at > (out.get(id) ?? 0)) out.set(id, at);
  };
  for (const r of db
    .select({ id: t.activity.sessionId, at: t.activity.endedAt })
    .from(t.activity)
    .where(inArray(t.activity.sessionId, claudeIds))
    .all())
    later(r.id, r.at);
  for (const r of db
    .select({ id: t.sessions.id, at: t.sessions.statusAt })
    .from(t.sessions)
    .where(inArray(t.sessions.id, claudeIds))
    .all())
    later(r.id, r.at);
  return out;
}

/**
 * What a running session would lose if its process ended now, beside a turn or a prompt that waits:
 * text typed in its box and not sent, and what it runs in the background. Costly to read, so asked
 * last; the processes are listed once for all the sessions one reader is asked about.
 */
export function looseEndsOf(
  options: IdleSweepOptions = {},
): (s: HostedSession) => Promise<{ draft: string | null | undefined; background: string | null }> {
  let processes: Promise<ProcessLine[]> | null = null;
  return async (s) => {
    // An older daemon does not say what is typed: undefined, and the idle rule keeps it awake.
    // One without a terminal has no box to type in.
    const draft = hasTerminal(s)
      ? (await call('read', { id: s.id, lines: 1 }, options)).draft
      : null;
    let background: string | null = null;
    if (s.sdk?.background) background = `${s.sdk.background} background tasks`;
    if (!background && s.claudeSessionId) {
      const tasks = (options.background ?? stateBackground)(s.claudeSessionId, s.cwd);
      if (tasks > 0) background = `${tasks} background tasks`;
    }
    if (!background && s.pid) {
      processes ??= (options.processes ?? allProcesses)();
      background = backgroundCommand(await processes, s.pid);
    }
    return { draft, background };
  };
}

/**
 * Rule B: every running session that both the owner and Claude have left alone for the limit,
 * and that has nothing waiting, typed or running in the background, and no Keep awake, goes to
 * sleep. Returns what it decided for each running session.
 */
export async function sleepIdle(
  db: Db,
  options: IdleSweepOptions = {},
): Promise<{ id: string; verdict: IdleVerdict }[]> {
  const now = options.now ?? Date.now();
  const limitMs = options.limitMs ?? (getSettings(db).sessionSleepAfterHours ?? 6) * HOUR_MS;
  if (limitMs <= 0) return [];
  let sessions: HostedSession[];
  try {
    // One through the Agent SDK that works, or waits on the owner, reads as one in a terminal.
    sessions = (await call('list', {}, options))
      .filter((s) => s.state === 'running')
      .map(withSdkStatus);
  } catch (error) {
    if (error instanceof DaemonUnavailable) return [];
    throw error;
  }
  const rows = new Map<string, HostedRow>(listHosted(db).map((r) => [r.id, r]));
  const output = outputTimes(
    db,
    sessions.flatMap((s) => (s.claudeSessionId ? [s.claudeSessionId] : [])),
  );
  const goesOn = goingHosted(db);
  const looseEnds = looseEndsOf(options);
  const out: { id: string; verdict: IdleVerdict }[] = [];
  for (const s of sessions) {
    const row = rows.get(s.id);
    if (!row) continue;
    const facts = {
      state: s.state,
      status: s.status,
      keepAwake: row.keepAwake === 1,
      goesOn: goesOn.has(s.id),
      archived: row.archivedAt !== null,
      touchedAt: Math.max(
        row.startedAt ?? 0,
        openedAt(db, row),
        row.promptedAt ?? 0,
        s.inputAt ?? 0,
      ),
      outputAt: s.claudeSessionId ? (output.get(s.claudeSessionId) ?? null) : null,
    };
    let verdict = idleRule({ ...facts, draft: undefined, background: undefined }, now, limitMs);
    if (!verdict.sleep && verdict.why === 'unknown') {
      const { draft, background } = await looseEnds(s);
      verdict = idleRule({ ...facts, draft, background }, now, limitMs);
    }
    if (verdict.sleep) await putToSleep(db, s.id, 'idle', options);
    out.push({ id: s.id, verdict });
  }
  return out;
}

// ------------------------------------------------------------------ D: archive

/**
 * Rule D by itself: what nobody touched for sessionArchiveAfterDays (except what has an open
 * question or action item for the owner), and ended sessions whose temporary folder is gone
 * (`autoArchive`; `rules` replaces the folder check and the batch size in tests).
 */
export function archiveUntouched(
  db: Db,
  now = Date.now(),
  activeAt: (id: string) => number | undefined = () => undefined,
  rules: { gone?: (cwd: string) => boolean; perSweep?: number } = {},
): { id: string; why: ArchivedWhy }[] {
  const days = getSettings(db).sessionArchiveAfterDays ?? 30;
  const chosen = autoArchive(archiveFacts(db, activeAt), now, days, rules.gone, rules.perSweep);
  for (const why of ['untouched', 'gone'] as const) {
    const ids = chosen.filter((c) => c.why === why).map((c) => c.id);
    if (ids.length > 0) archive(db, ids, why, now);
  }
  return chosen;
}

/** What archiving these sessions leaves open (hosted ids or Claude session ids). */
export async function sessionLeftovers(
  db: Db,
  ids: readonly string[],
  opts: LifecycleOptions = {},
): Promise<SessionLeftoversResponse> {
  const views = new Map((await hostedViews(db, opts)).map((s) => [s.id, s]));
  const targets: LeftoverTarget[] = [];
  for (const id of ids) {
    const hosted = views.get(id);
    if (hosted) {
      targets.push({
        id,
        title: hosted.title ?? hosted.cwd,
        cwd: hosted.cwd,
        claudeSessionId: hosted.claudeSessionId,
        working: hosted.state === 'running' && hosted.status === 'busy',
      });
      continue;
    }
    const board = db
      .select({ name: t.sessions.name, cwd: t.sessions.cwd, status: t.sessions.status })
      .from(t.sessions)
      .where(inArray(t.sessions.id, [id]))
      .get();
    if (!board) continue;
    targets.push({
      id,
      title: board.name ?? id,
      cwd: board.cwd,
      claudeSessionId: id,
      working: board.status === 'busy',
    });
  }
  return { sessions: await leftovers(db, targets) };
}

// ------------------------------------------------------------------ the sweep

export interface SweepResult {
  slept: string[];
  archived: { id: string; why: ArchivedWhy }[];
}

/** Rules B and D, as the server runs them every few minutes. */
export async function lifecycleSweep(db: Db, options: IdleSweepOptions = {}): Promise<SweepResult> {
  const now = options.now ?? Date.now();
  const verdicts = await sleepIdle(db, { ...options, now });
  const archived = archiveUntouched(db, now);
  return { slept: verdicts.filter((v) => v.verdict.sleep).map((v) => v.id), archived };
}

/** What the endpoint answers when a session cannot be compacted now. */
const COMPACT_REFUSED: Record<CompactBlock, string> = {
  asleep: 'it does not run: wake it first',
  working: 'it is working: compact it once it is idle',
  waits: 'it waits on you: answer it first',
  scheduled: 'a compaction of it is already scheduled',
};

// ------------------------------------------------------------------ routes

const PREFIX = '/api/hosted-sessions';

/**
 * The life cycle's endpoints, on the terminals bridge's app (so they get its checks). Each
 * answers with the hosted records as the list does; `facts` adds the board's facts.
 */
export function lifecycleRoutes(
  app: Hono,
  db: Db,
  opts: LifecycleOptions,
  body: (req: Request) => Promise<Record<string, unknown>>,
  facts: (sessions: HostedSession[]) => HostedSession[],
  notify: (sessions?: readonly string[]) => void,
): void {
  const ids = (value: unknown): string[] | null =>
    Array.isArray(value) && value.every((x) => typeof x === 'string') && value.length <= 500
      ? (value as string[])
      : null;

  app.post(`${PREFIX}/archive`, async (c) => {
    const b = await body(c.req.raw);
    const chosen = ids(b.ids);
    if (!chosen || typeof b.archived !== 'boolean') {
      return c.json({ error: 'expected { ids: string[], archived: boolean }' }, 400);
    }
    const done = await archiveSessions(db, chosen, b.archived, 'owner', opts);
    notify(done.claude);
    const wanted = new Set(done.hosted);
    const sessions = (await hostedViews(db, opts)).filter((s) => wanted.has(s.id));
    return c.json({ sessions: facts(sessions) } satisfies HostedArchiveResponse);
  });

  // Remove for good (docs/sessions.md, "Removing for good"; Mac-only): what would go, which may
  // not and why, and the removal itself. Only ended, archived sessions go, each with the
  // conversations before its rewinds unless `keepBefore` is true.
  app.post(`${PREFIX}/remove-preview`, async (c) => {
    const b = await body(c.req.raw);
    const chosen = ids(b.ids);
    if (!chosen) return c.json({ error: 'expected { ids: string[] }' }, 400);
    const keepBefore = b.keepBefore === true;
    return c.json(previewRemoval(db, chosen, { keepBefore }) satisfies SessionRemovalResponse);
  });

  app.post(`${PREFIX}/remove`, async (c) => {
    const b = await body(c.req.raw);
    const chosen = ids(b.ids);
    if (!chosen) return c.json({ error: 'expected { ids: string[] }' }, 400);
    const done = await removeForGood(db, chosen, opts, { keepBefore: b.keepBefore === true });
    notify(done.sessions);
    return c.json(done satisfies SessionRemovalResponse);
  });

  app.get(`${PREFIX}/leftovers`, async (c) => {
    const chosen = (c.req.query('ids') ?? '').split(',').filter(Boolean).slice(0, 100);
    return c.json(await sessionLeftovers(db, chosen, opts));
  });

  app.post(`${PREFIX}/:id/open`, async (c) => {
    const b = await body(c.req.raw).catch(() => ({}) as Record<string, unknown>);
    // A paired device never sizes the Mac's terminal (as on its WebSocket, terminals.ts), nor does
    // one paired with a linked computer: its wake starts the session at the size the daemon keeps.
    const caller = callerOf(c);
    const device = caller.kind === 'device' || (caller.kind === 'computer' && caller.device);
    const size = (key: string) =>
      !device && typeof b[key] === 'number' ? (b[key] as number) : undefined;
    const session = await openSession(
      db,
      c.req.param('id'),
      { cols: size('cols'), rows: size('rows') },
      opts,
    );
    if (session.claudeSessionId) notify([session.claudeSessionId]);
    return c.json({ session: facts([session])[0] ?? session } satisfies HostedSessionResponse);
  });

  app.post(`${PREFIX}/:id/keep-awake`, async (c) => {
    const b = await body(c.req.raw);
    if (typeof b.on !== 'boolean') return c.json({ error: 'expected { on: boolean }' }, 400);
    const row = getHosted(db, c.req.param('id'));
    if (!row) return c.json({ error: 'no such session' }, 404);
    setKeepAwake(db, row.id, b.on);
    const [session] = (await hostedViews(db, opts)).filter((s) => s.id === row.id);
    notify();
    return c.json({ session: facts([session ?? toHosted(row)])[0] } as HostedSessionResponse);
  });

  // Carry on after a limit (docs/scheduling.md, "After a plan limit"): this session's own switch,
  // over the setting limitCarryOn. The scheduler's next tick acts on it.
  app.post(`${PREFIX}/:id/carry-on-after-limit`, async (c) => {
    const b = await body(c.req.raw);
    if (typeof b.on !== 'boolean') return c.json({ error: 'expected { on: boolean }' }, 400);
    const row = getHosted(db, c.req.param('id'));
    if (!row) return c.json({ error: 'no such session' }, 404);
    setLimitSwitch(db, row.id, b.on);
    const [session] = (await hostedViews(db, opts)).filter((s) => s.id === row.id);
    notify();
    return c.json({ session: facts([session ?? toHosted(row)])[0] } as HostedSessionResponse);
  });

  // Continue after a forced restart cut the session off in the middle of a turn.
  app.post(`${PREFIX}/:id/continue`, async (c) => {
    const session = await call('prompt', { id: c.req.param('id'), text: CONTINUE_PROMPT }, opts);
    return c.json({ session: facts(withLifecycle(db, [session]))[0] } as HostedSessionResponse);
  });

  // Compact from the session's menu: `/compact <focus>` through the daemon's prompt call, as
  // `vitrine compact` types it, but now, so only while Claude is idle (docs/compaction.md).
  app.post(`${PREFIX}/:id/compact`, async (c) => {
    const b = await body(c.req.raw).catch(() => ({}) as Record<string, unknown>);
    if (b.focus !== undefined && b.focus !== null && typeof b.focus !== 'string') {
      return c.json({ error: 'expected { focus?: string }' }, 400);
    }
    const focus = compactFocus(typeof b.focus === 'string' ? b.focus : '');
    if (focus === null) {
      return c.json({ error: 'the focus is one line of at most 500 characters' }, 400);
    }
    const session = await compactSession(db, c.req.param('id'), focus, opts);
    if (session.claudeSessionId) notify([session.claudeSessionId]);
    return c.json({ session: facts(withLifecycle(db, [session]))[0] } as HostedSessionResponse);
  });
}

/**
 * Removes ended, archived sessions for good (src/core/removal.ts), then has the session daemon
 * forget the hosted records that went with them: their screens and what it holds in memory. No
 * daemon: nothing of them runs, and the screens went with the rest of their files.
 */
export async function removeForGood(
  db: Db,
  chosen: readonly string[],
  opts: LifecycleOptions,
  { keepBefore = false }: { keepBefore?: boolean } = {},
): Promise<SessionRemovalResponse> {
  const done = removeSessions(db, chosen, Date.now(), { keepBefore });
  for (const id of done.hosted) {
    try {
      await call('remove', { id }, opts);
    } catch (error) {
      if (error instanceof DaemonUnavailable) break;
      console.warn(`vitrine: the session daemon kept ${id}: ${(error as Error).message}`);
    }
  }
  return done;
}

/**
 * Compacts a hosted session now: `/compact <focus>` typed through the daemon's prompt call, only
 * while Claude is idle and nothing else is scheduled (src/shared/compact-now.ts). Refused in words
 * (HostedError 409) otherwise; 404 for no such session. Its menu and the master both come here.
 */
export async function compactSession(
  db: Db,
  id: string,
  focus: string,
  opts: LifecycleOptions,
): Promise<HostedSession> {
  const row = getHosted(db, id);
  if (!row) throw new HostedError('no such session', 404);
  const view = (await hostedViews(db, opts)).find((s) => s.id === row.id) ?? toHosted(row);
  const sid = view.claudeSessionId;
  const blocked = compactBlock(view, sid !== null && openRequest(db, sid) !== null);
  if (blocked) throw new HostedError(COMPACT_REFUSED[blocked], 409);
  return call('prompt', { id: row.id, text: compactCommand(focus) }, opts);
}
