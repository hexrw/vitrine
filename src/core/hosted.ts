// Hosted sessions: the Claude Code sessions the session daemon (src/daemon/) runs, or can run
// again. The store keeps what must outlive the daemon (folder, title, the Claude session to
// resume, state, order); the daemon keeps the processes and screens. Records change through the
// daemon while it runs; `vitrine session import-herdr`, rename, reorder and remove also work on
// the store alone, so they need no daemon.
import { readFileSync } from 'node:fs';
import { asc, eq } from 'drizzle-orm';
import type { HostedOrigin, HostedSession, HostedState, SessionStatus } from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import * as t from './schema.ts';
import type { readLive } from './sessions.ts';

export type HostedRow = typeof t.hostedSessions.$inferSelect;

/** A request that cannot be done: the message says why. */
export class HostedError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

/** The environment variable that tells Vitrine's SessionStart hook which record a claude runs in. */
export const TERMINAL_ENV = 'VITRINE_TERMINAL';

const STATES: readonly HostedState[] = ['running', 'exited', 'sleeping'];
const ORIGINS: readonly HostedOrigin[] = ['new', 'resume', 'herdr'];

/** What a viewer sees of a record; `live` adds what only the daemon and Claude know. */
export function toHosted(
  row: HostedRow,
  live: { status?: SessionStatus | null; waitingFor?: string | null; viewers?: number } = {},
): HostedSession {
  return {
    id: row.id,
    title: row.title,
    cwd: row.cwd,
    claudeSessionId: row.claudeSessionId,
    backing: row.backing === 'chat' ? 'chat' : 'terminal',
    state: STATES.find((s) => s === row.state) ?? 'exited',
    position: row.position,
    origin: ORIGINS.find((o) => o === row.origin) ?? 'new',
    originRef: row.originRef,
    pid: row.pid,
    exitCode: row.exitCode,
    cols: row.cols,
    rows: row.rows,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    startedAt: row.startedAt,
    exitedAt: row.exitedAt,
    lastAttachedAt: row.lastAttachedAt,
    status: live.status ?? null,
    waitingFor: live.waitingFor ?? null,
    viewers: live.viewers ?? 0,
  };
}

export function listHosted(db: Db): HostedRow[] {
  return db
    .select()
    .from(t.hostedSessions)
    .orderBy(asc(t.hostedSessions.position), asc(t.hostedSessions.createdAt))
    .all();
}

export function getHosted(db: Db, id: string): HostedRow | null {
  return db.select().from(t.hostedSessions).where(eq(t.hostedSessions.id, id)).get() ?? null;
}

/**
 * The record a person means: its id, a unique prefix of it (4 characters or more), its Claude
 * session id, or a unique prefix of that. Throws HostedError (404) when none or several match.
 */
export function findHosted(db: Db, ref: string): HostedRow {
  const wanted = ref.trim();
  if (!wanted) throw new HostedError('give a session id', 400);
  const rows = listHosted(db);
  const exact = rows.find((r) => r.id === wanted || r.claudeSessionId === wanted);
  if (exact) return exact;
  if (wanted.length >= 4) {
    const matches = rows.filter(
      (r) => r.id.startsWith(wanted) || r.claudeSessionId?.startsWith(wanted),
    );
    if (matches.length === 1 && matches[0]) return matches[0];
    if (matches.length > 1) {
      const ids = matches.map((r) => `${r.id.slice(0, 13)} (${r.title ?? r.cwd})`).join(', ');
      throw new HostedError(`${wanted} matches ${matches.length} sessions: ${ids}`, 404);
    }
  }
  throw new HostedError(`no session ${wanted} (vitrine session list shows them)`, 404);
}

export interface NewHosted {
  cwd: string;
  title?: string | null;
  claudeSessionId?: string | null;
  state: HostedState;
  origin: HostedOrigin;
  originRef?: string | null;
  cols?: number | null;
  rows?: number | null;
}

/** Adds a record at the end of the order. */
export function createHosted(db: Db, input: NewHosted, now = Date.now()): HostedRow {
  return atomic(db, () => {
    const last = db
      .select({ position: t.hostedSessions.position })
      .from(t.hostedSessions)
      .orderBy(asc(t.hostedSessions.position))
      .all()
      .at(-1);
    const row: HostedRow = {
      // Random rather than time-ordered (UUIDv7): people type a short prefix of it, and records
      // made together (an import) would share theirs. The order is `position`.
      id: crypto.randomUUID(),
      title: input.title?.trim() || null,
      cwd: input.cwd,
      claudeSessionId: input.claudeSessionId ?? null,
      backing: 'terminal',
      state: input.state,
      position: (last?.position ?? -1) + 1,
      origin: input.origin,
      originRef: input.originRef ?? null,
      pid: null,
      exitCode: null,
      cols: input.cols ?? null,
      rows: input.rows ?? null,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      exitedAt: null,
      lastAttachedAt: null,
    };
    db.insert(t.hostedSessions).values(row).run();
    return row;
  });
}

export type HostedPatch = Partial<Omit<HostedRow, 'id' | 'createdAt'>>;

/** Changes the given fields (updatedAt too); null when there is no such record. */
export function updateHosted(db: Db, id: string, patch: HostedPatch): HostedRow | null {
  db.update(t.hostedSessions)
    .set({ ...patch, updatedAt: patch.updatedAt ?? Date.now() })
    .where(eq(t.hostedSessions.id, id))
    .run();
  return getHosted(db, id);
}

export function renameHosted(db: Db, ref: string, title: string | null): HostedRow {
  const row = findHosted(db, ref);
  const clean = title?.replace(/\s+/g, ' ').trim().slice(0, 200) || null;
  return updateHosted(db, row.id, { title: clean }) ?? row;
}

/** Puts the given records first, in this order; the others keep theirs after them. */
export function reorderHosted(db: Db, refs: string[]): HostedRow[] {
  return atomic(db, () => {
    const chosen = refs.map((ref) => findHosted(db, ref).id);
    if (new Set(chosen).size !== chosen.length) {
      throw new HostedError('a session is named twice', 400);
    }
    const rest = listHosted(db)
      .map((r) => r.id)
      .filter((id) => !chosen.includes(id));
    [...chosen, ...rest].forEach((id, position) => {
      db.update(t.hostedSessions).set({ position }).where(eq(t.hostedSessions.id, id)).run();
    });
    return listHosted(db);
  });
}

export function deleteHosted(db: Db, id: string): void {
  db.delete(t.hostedSessions).where(eq(t.hostedSessions.id, id)).run();
}

// ------------------------------------------------------- Claude's own status

export type LiveRecord = ReturnType<typeof readLive> extends Map<string, infer R> ? R : never;

/** Claude's live record for a running session: by its process, else by its session id. */
export function liveRecordOf(
  row: HostedRow,
  live: Map<string, LiveRecord>,
): LiveRecord | undefined {
  if (row.state !== 'running') return undefined;
  if (row.pid !== null) {
    for (const rec of live.values()) if (rec.pid === row.pid) return rec;
  }
  return row.claudeSessionId ? live.get(row.claudeSessionId) : undefined;
}

/** busy, waiting or idle from Claude's live file; null without one. */
export function statusOf(rec: LiveRecord | undefined): SessionStatus | null {
  if (!rec) return null;
  if (rec.status === 'waiting' || rec.status === 'idle') return rec.status;
  return 'busy';
}

// ----------------------------------------------------- the SessionStart hook

/** The parent of a process, or null when it cannot be read. */
export function parentPid(pid: number): number | null {
  try {
    // Linux: the fourth field of /proc/<pid>/stat (the name in brackets may hold spaces).
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ppid = Number(after[1]);
    if (Number.isInteger(ppid)) return ppid;
  } catch {
    // no /proc: macOS
  }
  const out = Bun.spawnSync(['ps', '-o', 'ppid=', '-p', String(pid)], {
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const ppid = Number(out.stdout.toString().trim());
  return out.exitCode === 0 && Number.isInteger(ppid) && ppid > 0 ? ppid : null;
}

/**
 * Called by Vitrine's SessionStart hook: when this claude runs in a hosted terminal
 * ($VITRINE_TERMINAL), the record learns its Claude session id, also after /clear, a resume or a
 * fork changed it. Only the terminal's own claude counts: the record's process must be the
 * hook's parent or grandparent (claude runs hooks through a shell), so a claude started from
 * inside the session, which inherits the variable, never takes the record over. Returns whether
 * the record changed.
 */
export function reportHostedSession(
  db: Db,
  claudeSessionId: string,
  env: Record<string, string | undefined> = process.env,
  parent: number = process.ppid,
  parentOf: (pid: number) => number | null = parentPid,
): boolean {
  const id = env[TERMINAL_ENV];
  if (!id) return false;
  const row = getHosted(db, id);
  if (row?.state !== 'running' || row.pid === null) return false;
  if (row.claudeSessionId === claudeSessionId) return false;
  if (parent !== row.pid && parentOf(parent) !== row.pid) return false;
  updateHosted(db, id, { claudeSessionId });
  return true;
}
