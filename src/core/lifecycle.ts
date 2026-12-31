// The sessions' life cycle (docs/sessions.md, "Life cycle"): running, sleeping, archived,
// removed. What is decided here, as plain rules over what the store and the daemon say:
//
//   B  a running hosted session goes to sleep when long idle (idleRule), unless it works, waits
//      on the owner, has unsent text, runs something in the background or has Keep awake on;
//   D  archiving: a hosted session and its Claude session's board card together (archive,
//      unarchive), what archiving leaves open (leftovers), and the sessions that archive by
//      themselves (autoArchive): untouched for sessionArchiveAfterDays, or ended in a temporary
//      folder that is gone.
//
// Rule A (wake on open) is the page's and the daemon's wake queue's; rule C (resume after a
// forced restart) is the daemon's (src/daemon/restart.ts). The server's sweep that applies B and
// D, and the endpoints that archive, are src/server/lifecycle.ts.
import { existsSync } from 'node:fs';
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import type {
  ArchivedWhy,
  HostedSession,
  HostedSleptWhy,
  SessionLeftovers,
  SessionStatus,
} from '../shared/types.ts';
import { sessionCaches } from './cache.ts';
import { atomic, type Db } from './db.ts';
import { gitRead, gitTreeEnv, SUBMODULES_SHUT } from './git.ts';
import { getHosted, type HostedRow, listHosted } from './hosted.ts';
import { throwawayFolder } from './projects.ts';
import { dropOpenTodos, SESSION_ARCHIVED, SESSION_REMOVED } from './records.ts';
import { sessionRefs } from './refs.ts';
import { runCommand } from './run.ts';
import { cancelForHosted, openWakes } from './schedule-store.ts';
import * as t from './schema.ts';

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

// ------------------------------------------------------------- B: idle sleep

/** What the idle rule looks at for one running session. */
export interface IdleFacts {
  state: HostedSession['state'];
  /** Claude's own status; null before it has one (starting, a dialog, a shell). */
  status: SessionStatus | null;
  keepAwake: boolean;
  /** A long-living session that is about to go on by itself. */
  goesOn?: boolean;
  archived: boolean;
  /** The owner's last touch: a prompt, a key typed into it, opening it, its start. */
  touchedAt: number;
  /** Its own last output: its transcript last written (null: not known). */
  outputAt: number | null;
  /** Text typed in its input box and not sent; null when not read (yet) or not readable. */
  draft: string | null | undefined;
  /** What it runs in the background, in a few words; null when nothing. */
  background: string | null | undefined;
}

/** Why a session stays awake. */
export type KeepAwakeWhy =
  | 'off'
  | 'not-running'
  | 'archived'
  | 'keep-awake'
  | 'goes-on'
  | 'working'
  | 'waits'
  | 'touched'
  | 'output'
  | 'draft'
  | 'background'
  | 'unknown';

export type IdleVerdict = { sleep: true } | { sleep: false; why: KeepAwakeWhy };

/**
 * Rule B: whether a running session goes to sleep now. Both the owner's last touch and its own
 * last output must be older than `limitMs` (0: never). The draft and background facts are
 * expensive, so they are asked for last: `undefined` means "not looked at yet", and the verdict
 * is then 'unknown' when everything else says sleep.
 */
export function idleRule(f: IdleFacts, now: number, limitMs: number): IdleVerdict {
  const keep = (why: KeepAwakeWhy): IdleVerdict => ({ sleep: false, why });
  if (limitMs <= 0) return keep('off');
  if (f.state !== 'running') return keep('not-running');
  if (f.archived) return keep('archived');
  if (f.keepAwake) return keep('keep-awake');
  if (f.goesOn) return keep('goes-on');
  if (f.status === 'busy') return keep('working');
  // Waiting on a question, or no status yet: a dialog or a shell may wait on the owner.
  if (f.status !== 'idle') return keep('waits');
  if (now - f.touchedAt < limitMs) return keep('touched');
  if (f.outputAt !== null && now - f.outputAt < limitMs) return keep('output');
  if (f.draft === undefined || f.background === undefined) return keep('unknown');
  if (f.draft === null || f.draft !== '') return keep('draft');
  if (f.background) return keep('background');
  return { sleep: true };
}

/** One process: its parent and command line (`ps -A -o pid=,ppid=,args=`). */
export interface ProcessLine {
  pid: number;
  ppid: number;
  args: string;
}

export function parseProcesses(out: string): ProcessLine[] {
  return out.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), args: m[3] ?? '' }] : [];
  });
}

/**
 * A command Claude Code runs for the session in the background: a child of its process that is
 * one of its shell commands (Claude Code runs every Bash and Monitor command through a shell that
 * sources its shell snapshot). Tool servers (MCP servers) and caffeinate are its children too,
 * and are not work. Null when none runs.
 */
export function backgroundCommand(processes: readonly ProcessLine[], pid: number): string | null {
  for (const p of processes) {
    if (p.ppid !== pid) continue;
    if (/shell-snapshots\/snapshot-/.test(p.args)) {
      const command = /eval '(.*?)'(?:\s|$)/.exec(p.args)?.[1] ?? p.args;
      return command.length > 80 ? `${command.slice(0, 79)}…` : command;
    }
  }
  return null;
}

// --------------------------------------------------------------- D: archive

/** The hosted records and board sessions one archive touches, found from either side. */
function linked(db: Db, ids: readonly string[]): { hosted: HostedRow[]; claude: string[] } {
  const all = listHosted(db);
  const wanted = new Set(ids);
  const hosted = all.filter(
    (r) => wanted.has(r.id) || (r.claudeSessionId && wanted.has(r.claudeSessionId)),
  );
  const claude = new Set<string>();
  for (const id of ids) if (!all.some((r) => r.id === id)) claude.add(id);
  for (const r of hosted) if (r.claudeSessionId) claude.add(r.claudeSessionId);
  // A board session id also brings along every record that hosts it.
  for (const r of all) {
    if (r.claudeSessionId && claude.has(r.claudeSessionId) && !hosted.includes(r)) hosted.push(r);
  }
  return { hosted, claude: [...claude] };
}

/**
 * Archives sessions: hosted records (by id) and board sessions (by their Claude session id),
 * each together with the other side of it. Nothing is deleted. Returns the hosted records that
 * run now, which the caller puts to sleep (the daemon is not reached from here).
 */
export function archive(
  db: Db,
  ids: readonly string[],
  why: ArchivedWhy,
  now = Date.now(),
): { hosted: string[]; claude: string[]; running: string[] } {
  return atomic(db, () => {
    const { hosted, claude } = linked(db, ids);
    for (const r of hosted) {
      if (r.archivedAt !== null) continue;
      db.update(t.hostedSessions)
        .set({ archivedAt: now, archivedWhy: why, updatedAt: now })
        .where(eq(t.hostedSessions.id, r.id))
        .run();
    }
    if (claude.length > 0) {
      db.update(t.sessions)
        .set({ archived: 1, archivedAt: now, archivedWhy: why })
        .where(and(inArray(t.sessions.id, claude), eq(t.sessions.archived, 0)))
        .run();
    }
    // Nobody answers an archived session's questions any more: they are dropped, with why
    // (unarchiving leaves them closed; the owner can reopen one).
    dropOpenTodos(db, claude, SESSION_ARCHIVED, now);
    // Archiving cancels what the sessions asked to be woken for (docs/scheduling.md).
    cancelForHosted(
      db,
      hosted.map((r) => r.id),
      'archived',
      now,
    );
    return {
      hosted: hosted.map((r) => r.id),
      claude,
      running: hosted.filter((r) => r.state === 'running').map((r) => r.id),
    };
  });
}

/**
 * A hosted session removed for good: its Claude session's open questions and action items are
 * dropped (SESSION_REMOVED), unless another record still hosts it. Called once the record is
 * gone. Returns the sessions whose records changed.
 */
export function dropForRemoved(db: Db, claudeSessionId: string | null, now = Date.now()): string[] {
  if (!claudeSessionId) return [];
  if (listHosted(db).some((r) => r.claudeSessionId === claudeSessionId)) return [];
  return dropOpenTodos(db, [claudeSessionId], SESSION_REMOVED, now);
}

/** Brings archived sessions back (hosted ids or Claude session ids, each with its other side). */
export function unarchive(db: Db, ids: readonly string[]): { hosted: string[]; claude: string[] } {
  return atomic(db, () => {
    const { hosted, claude } = linked(db, ids);
    const now = Date.now();
    for (const r of hosted) {
      if (r.archivedAt === null) continue;
      db.update(t.hostedSessions)
        .set({ archivedAt: null, archivedWhy: null, updatedAt: now })
        .where(eq(t.hostedSessions.id, r.id))
        .run();
    }
    if (claude.length > 0) {
      db.update(t.sessions)
        .set({ archived: 0, archivedAt: null, archivedWhy: null })
        .where(inArray(t.sessions.id, claude))
        .run();
    }
    return { hosted: hosted.map((r) => r.id), claude };
  });
}

/**
 * Records that a session the daemon has just stopped went to sleep, and why: it sleeps (as after a
 * daemon restart) rather than having ended, and resumes where it was when opened. A session that
 * runs again meanwhile is left alone.
 */
export function markSlept(db: Db, id: string, why: HostedSleptWhy, now = Date.now()): void {
  db.update(t.hostedSessions)
    .set({ state: 'sleeping', sleptAt: now, sleptWhy: why, updatedAt: now })
    .where(and(eq(t.hostedSessions.id, id), ne(t.hostedSessions.state, 'running')))
    .run();
}

export function setKeepAwake(db: Db, id: string, on: boolean): HostedRow | null {
  db.update(t.hostedSessions)
    .set({ keepAwake: on ? 1 : 0, updatedAt: Date.now() })
    .where(eq(t.hostedSessions.id, id))
    .run();
  return getHosted(db, id);
}

/** Claude sessions with an open question or action item for the owner. */
export function withOpenItems(db: Db, claudeIds: readonly string[]): Set<string> {
  if (claudeIds.length === 0) return new Set();
  const rows = db
    .select({ sessionId: t.workRecords.sessionId })
    .from(t.workRecords)
    .where(
      and(
        inArray(t.workRecords.sessionId, [...claudeIds]),
        inArray(t.workRecords.kind, ['action', 'question']),
        isNull(t.workRecords.closedAt),
      ),
    )
    .all();
  return new Set(rows.map((r) => r.sessionId));
}

/** What the archive rules need of a session; `touchedAt` is its latest sign of use. */
export interface ArchiveFacts {
  /** A hosted record's id, or a board session's (Claude session) id. */
  id: string;
  hosted: boolean;
  running: boolean;
  archived: boolean;
  pinned: boolean;
  /** Its folder, for the temporary-folder rule. */
  cwd: string | null;
  touchedAt: number;
  /** An open question or action item for the owner. */
  openItems: boolean;
}

/** How many sessions the temporary-folder rule archives in one sweep; the next takes the rest. */
export const GONE_PER_SWEEP = 200;

/**
 * Rule D, by itself: archive what nobody touched for `days` days (0: never), except what runs,
 * is pinned or has an open question or action item for the owner; and a session (hosted or only
 * on the board) that is not running, has nothing open for the owner and whose temporary folder
 * is gone, whatever its age, at most `perSweep` of them. `gone` tells whether a folder no longer
 * exists.
 */
export function autoArchive(
  sessions: readonly ArchiveFacts[],
  now: number,
  days: number,
  gone: (cwd: string) => boolean = (cwd) => !existsSync(cwd),
  perSweep = GONE_PER_SWEEP,
): { id: string; why: ArchivedWhy }[] {
  const out: { id: string; why: ArchivedWhy }[] = [];
  let goneCount = 0;
  for (const s of sessions) {
    if (s.archived || s.running) continue;
    const cwd = s.cwd;
    if (cwd && !s.openItems && goneCount < perSweep && throwawayFolder(cwd) && gone(cwd)) {
      out.push({ id: s.id, why: 'gone' });
      goneCount++;
      continue;
    }
    if (days <= 0 || s.pinned || s.openItems) continue;
    if (now - s.touchedAt > days * DAY_MS) out.push({ id: s.id, why: 'untouched' });
  }
  return out;
}

/**
 * The facts autoArchive needs: every hosted record, and every board session that is not hosted
 * and has ended. A hosted record is touched by its own use and by its Claude session's.
 */
export function archiveFacts(db: Db, activeAt: (id: string) => number | undefined): ArchiveFacts[] {
  const hosted = listHosted(db);
  const hostedClaude = new Set(
    hosted.flatMap((r) => (r.claudeSessionId ? [r.claudeSessionId] : [])),
  );
  const board = db
    .select({
      id: t.sessions.id,
      status: t.sessions.status,
      archived: t.sessions.archived,
      pinnedAt: t.sessions.pinnedAt,
      updatedAt: t.sessions.updatedAt,
      endedAt: t.sessions.endedAt,
      startedAt: t.sessions.startedAt,
      viewedAt: t.sessions.viewedAt,
      cwd: t.sessions.cwd,
    })
    .from(t.sessions)
    .all();
  const boardById = new Map(board.map((b) => [b.id, b]));
  const open = withOpenItems(db, [...hostedClaude, ...board.map((b) => b.id)]);
  const boardTouched = (b: (typeof board)[number]) =>
    Math.max(b.updatedAt ?? 0, b.endedAt ?? 0, b.startedAt ?? 0, b.viewedAt ?? 0);
  const out: ArchiveFacts[] = hosted.map((r) => {
    const b = r.claudeSessionId ? boardById.get(r.claudeSessionId) : undefined;
    return {
      id: r.id,
      hosted: true,
      running: r.state === 'running',
      archived: r.archivedAt !== null,
      pinned: b?.pinnedAt != null,
      cwd: r.cwd,
      touchedAt: Math.max(
        activeAt(r.id) ?? 0,
        r.createdAt,
        r.startedAt ?? 0,
        r.lastAttachedAt ?? 0,
        r.promptedAt ?? 0,
        b ? boardTouched(b) : 0,
      ),
      openItems: r.claudeSessionId ? open.has(r.claudeSessionId) : false,
    };
  });
  for (const b of board) {
    if (hostedClaude.has(b.id) || b.status !== 'ended') continue;
    out.push({
      id: b.id,
      hosted: false,
      running: false,
      archived: b.archived === 1,
      pinned: b.pinnedAt !== null,
      cwd: b.cwd,
      touchedAt: boardTouched(b),
      openItems: open.has(b.id),
    });
  }
  return out;
}

// ---------------------------------------------------------- D: what stays open

/**
 * `git status --porcelain` of a folder, read-only, its first `limit` lines; null when not a
 * repository. Of a submodule only another commit counts, not what changed inside it.
 */
export async function uncommitted(
  cwd: string,
  limit = 20,
): Promise<{ lines: string[]; count: number } | null> {
  if (!existsSync(cwd)) return null;
  const env = await gitTreeEnv(cwd);
  if (env === null) return null;
  const out = await runCommand(
    gitRead(['status', '--porcelain', '--untracked-files=normal', SUBMODULES_SHUT]),
    { cwd, env, timeoutMs: 5000, stderr: 'ignore' },
  );
  if (out.code !== 0) return null;
  const lines = out.out.split('\n').filter((l) => l.trim() !== '');
  return { lines: lines.slice(0, limit), count: lines.length };
}

export interface LeftoverTarget {
  id: string;
  title: string;
  cwd: string | null;
  claudeSessionId: string | null;
  working: boolean;
}

/**
 * What archiving each session leaves open, as warnings: its pull request not merged, uncommitted
 * changes in its folder, its open questions and action items, a prompt cache still alive, and
 * that it is working now.
 */
export async function leftovers(
  db: Db,
  targets: readonly LeftoverTarget[],
  now = Date.now(),
): Promise<SessionLeftovers[]> {
  const claudeIds = targets.flatMap((s) => (s.claudeSessionId ? [s.claudeSessionId] : []));
  const refs = claudeIds.length > 0 ? sessionRefs(db, claudeIds, true) : new Map();
  const caches = claudeIds.length > 0 ? sessionCaches(db, claudeIds, claudeIds, now) : new Map();
  const records =
    claudeIds.length === 0
      ? []
      : db
          .select({
            sessionId: t.workRecords.sessionId,
            kind: t.workRecords.kind,
            text: t.workRecords.text,
          })
          .from(t.workRecords)
          .where(
            and(
              inArray(t.workRecords.sessionId, claudeIds),
              inArray(t.workRecords.kind, ['action', 'question']),
              isNull(t.workRecords.closedAt),
            ),
          )
          .all();
  // One folder's status is read once, however many sessions share it.
  const folders = new Map<string, Promise<{ lines: string[]; count: number } | null>>();
  return Promise.all(
    targets.map(async (s): Promise<SessionLeftovers> => {
      const id = s.claudeSessionId;
      const pr = id ? refs.get(id)?.pullRequests[0] : undefined;
      const open = pr && pr.state !== 'merged' && pr.state !== 'closed';
      let git: { lines: string[]; count: number } | null = null;
      if (s.cwd) {
        if (!folders.has(s.cwd)) folders.set(s.cwd, uncommitted(s.cwd));
        git = (await folders.get(s.cwd)) ?? null;
      }
      const cache = id ? (caches.get(id) ?? null) : null;
      let pullRequest: SessionLeftovers['pullRequest'] = null;
      if (open && pr) {
        const { link: _link, ...rest } = pr;
        pullRequest = rest;
      }
      return {
        id: s.id,
        title: s.title,
        working: s.working,
        pullRequest,
        uncommitted: git?.lines ?? [],
        uncommittedCount: git?.count ?? 0,
        openRecords: records
          .filter((r) => r.sessionId === id)
          .map((r) => ({ kind: r.kind === 'question' ? 'question' : 'action', text: r.text })),
        cache: cache && cache.expiresAt > now && cache.lifetimeMs > 0 ? cache : null,
        // A hosted session's pending wake-ups (by its record id): archiving cancels them.
        wakeUps: openWakes(db, [s.id]).map((w) => ({ at: w.nextAt ?? 0, note: w.note ?? '' })),
      };
    }),
  );
}
