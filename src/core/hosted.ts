// Hosted sessions: the Claude Code sessions the session daemon (src/daemon/) runs, or can run
// again. The store keeps what must outlive the daemon (folder, title, the Claude session to
// resume, state, order); the daemon keeps the processes and screens. Records change through the
// daemon while it runs; `vitrine session import-herdr`, rename, reorder and remove also work on
// the store alone, so they need no daemon.
import { readFileSync } from 'node:fs';
import { and, asc, eq } from 'drizzle-orm';
import { isDefaultStart, readStartOptions } from '../shared/start-options.ts';
import type {
  ArchivedWhy,
  HostedBacking,
  HostedDialog,
  HostedExitReason,
  HostedOrigin,
  HostedSdkState,
  HostedSession,
  HostedSleptWhy,
  HostedStartOptions,
  HostedState,
  SessionStatus,
} from '../shared/types.ts';
import { atomic, type Db } from './db.ts';
import { carryIcon } from './icon-store.ts';
import { runCommand } from './run.ts';
import * as t from './schema.ts';
import { readLive } from './sessions.ts';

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
const EXIT_REASONS: readonly HostedExitReason[] = ['stopped', 'exited', 'crashed', 'untrusted'];
const ORIGINS: readonly HostedOrigin[] = ['new', 'resume', 'herdr'];
const SLEPT: readonly HostedSleptWhy[] = ['idle', 'archived', 'wake-up', 'asked'];
export const ARCHIVED_WHY: readonly ArchivedWhy[] = [
  'owner',
  'untouched',
  'gone',
  'self',
  'routine',
];

/** What a viewer sees of a record; `live` adds what only the daemon and Claude know. */
export function toHosted(
  row: HostedRow,
  live: {
    status?: SessionStatus | null;
    waitingFor?: string | null;
    viewers?: number;
    dialog?: HostedDialog | null;
    dialogText?: string | null;
    wakeAhead?: number | null;
    wakeError?: string | null;
    inputAt?: number | null;
    sdk?: HostedSdkState | null;
  } = {},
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
    promptedAt: row.promptedAt,
    exitReason: EXIT_REASONS.find((r) => r === row.exitReason) ?? null,
    status: live.status ?? null,
    waitingFor: live.waitingFor ?? null,
    viewers: live.viewers ?? 0,
    dialog: live.dialog ?? null,
    dialogText: live.dialogText ?? null,
    ...lifecycleOf(row),
    startOptions: hostedStartOptions(row),
    ...(live.wakeAhead !== undefined ? { wakeAhead: live.wakeAhead } : {}),
    ...(live.wakeError !== undefined ? { wakeError: live.wakeError } : {}),
    ...(live.inputAt !== undefined ? { inputAt: live.inputAt } : {}),
    ...(live.sdk !== undefined ? { sdk: live.sdk } : {}),
  };
}

/** A session with a terminal, whose screen can be read and typed into: not one through the SDK. */
export const hasTerminal = (row: { backing: string }): boolean => row.backing !== 'chat';

/** What an SDK session waits on, in the words of Claude Code's own live file. */
export const SDK_WAITS = 'permission prompt';

/**
 * A session through the Agent SDK as the pages and the rules read one in a terminal: waiting on
 * the owner while a request is held, busy while a turn runs. Its viewers are none: what the daemon
 * counts is this server's own subscription. Any other session is as it came.
 */
export function withSdkStatus(session: HostedSession): HostedSession {
  if (hasTerminal(session) || session.state !== 'running') return session;
  const { sdk } = session;
  if (!sdk) return { ...session, viewers: 0 };
  const waits = sdk.pending > 0;
  const quiet = session.status === 'waiting' ? 'idle' : (session.status ?? 'idle');
  return {
    ...session,
    viewers: 0,
    status: waits ? 'waiting' : sdk.turn ? 'busy' : quiet,
    waitingFor: waits ? (session.waitingFor ?? SDK_WAITS) : null,
  };
}

/** The records of the sessions that run through the Agent SDK now, as the daemon keeps them. */
export function runningSdk(db: Db): HostedRow[] {
  return db
    .select()
    .from(t.hostedSessions)
    .where(and(eq(t.hostedSessions.backing, 'chat'), eq(t.hostedSessions.state, 'running')))
    .all();
}

/** The start options it was made with, as a viewer sees them: null when none. */
export function hostedStartOptions(
  row: Pick<HostedRow, 'startOptions'>,
): HostedStartOptions | null {
  const options = readStartOptions(row.startOptions);
  return isDefaultStart(options) ? null : options;
}

/**
 * The record's life-cycle fields as a viewer sees them (HostedSession). A sleep reason holds only
 * until the session next starts, so one older than its last start is left out (an older daemon
 * never clears it).
 */
export function lifecycleOf(
  row: HostedRow,
): Pick<
  HostedSession,
  | 'keepAwake'
  | 'sleptAt'
  | 'sleptWhy'
  | 'archivedAt'
  | 'archivedWhy'
  | 'restartResumedAt'
  | 'cutBusy'
> {
  const slept =
    row.sleptAt !== null && row.state !== 'running' && row.sleptAt >= (row.startedAt ?? 0);
  // The daemon marks the run it starts after a forced restart with that start's own time.
  const resumed =
    row.state === 'running' &&
    row.restartResumedAt !== null &&
    row.startedAt !== null &&
    row.restartResumedAt >= row.startedAt;
  return {
    keepAwake: row.keepAwake === 1,
    sleptAt: slept ? row.sleptAt : null,
    sleptWhy: slept ? (SLEPT.find((w) => w === row.sleptWhy) ?? null) : null,
    archivedAt: row.archivedAt,
    archivedWhy:
      row.archivedAt === null ? null : (ARCHIVED_WHY.find((w) => w === row.archivedWhy) ?? 'owner'),
    restartResumedAt: resumed ? row.restartResumedAt : null,
    // Until a prompt goes in (Continue, or the owner's own).
    cutBusy: resumed && row.cutBusy === 1 && (row.promptedAt ?? 0) < (row.restartResumedAt ?? 0),
  };
}

export function listHosted(db: Db): HostedRow[] {
  return db
    .select()
    .from(t.hostedSessions)
    .orderBy(asc(t.hostedSessions.position), asc(t.hostedSessions.createdAt))
    .all();
}

/** The ids of the records that run, or last ran, this Claude session. */
export function hostedIdsOf(db: Db, claudeSessionId: string): string[] {
  return db
    .select({ id: t.hostedSessions.id })
    .from(t.hostedSessions)
    .where(eq(t.hostedSessions.claudeSessionId, claudeSessionId))
    .all()
    .map((r) => r.id);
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
  /** What it runs in; absent: a terminal. */
  backing?: HostedBacking;
  cols?: number | null;
  rows?: number | null;
  /** Its start options' record (startOptionsRecord); null or absent when none. */
  startOptions?: string | null;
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
      backing: input.backing ?? 'terminal',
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
      promptedAt: null,
      exitReason: null,
      keepAwake: 0,
      sleptAt: null,
      sleptWhy: null,
      archivedAt: null,
      archivedWhy: null,
      restartResumedAt: null,
      cutBusy: null,
      startOptions: input.startOptions ?? null,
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

/** How a process's parent is found: parentPid, or a test's own map, which may answer at once. */
export type ParentOf = (pid: number) => number | null | Promise<number | null>;

/** The parent of a process, or null when it cannot be read. */
export async function parentPid(pid: number): Promise<number | null> {
  try {
    // Linux: the fourth field of /proc/<pid>/stat (the name in brackets may hold spaces).
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ppid = Number(after[1]);
    if (Number.isInteger(ppid)) return ppid;
  } catch {
    // no /proc: macOS
  }
  const out = await runCommand(['ps', '-o', 'ppid=', '-p', String(pid)], {
    timeoutMs: 5000,
    stderr: 'ignore',
  });
  const ppid = Number(out.out.trim());
  return out.code === 0 && Number.isInteger(ppid) && ppid > 0 ? ppid : null;
}

/**
 * Called by Vitrine's SessionStart hook: when this claude runs in a hosted terminal
 * ($VITRINE_TERMINAL), the record learns its Claude session id, also after /clear, a resume or a
 * fork changed it. Only the terminal's own claude counts: the record's process must be the
 * hook's parent or grandparent (claude runs hooks through a shell), so a claude started from
 * inside the session, which inherits the variable, never takes the record over. Returns whether
 * the record changed.
 */
export async function reportHostedSession(
  db: Db,
  claudeSessionId: string,
  env: Record<string, string | undefined> = process.env,
  parent: number = process.ppid,
  parentOf: ParentOf = parentPid,
  liveOf: (pid: number) => LiveRecord | undefined = livePid,
): Promise<boolean> {
  const id = env[TERMINAL_ENV];
  if (!id) return false;
  const row = getHosted(db, id);
  if (row?.state !== 'running' || row.pid === null) return false;
  if (row.claudeSessionId === claudeSessionId) return false;
  if (parent !== row.pid && (await parentOf(parent)) !== row.pid) return false;
  // A claude started inside the session (claude -p from a tool, run without a shell between)
  // also has the terminal's process as its grandparent; Claude's own file for that process
  // names the session it really runs, and a report naming another one is not believed. (After
  // /clear the file may lag: the daemon reads the new id from it moments later.)
  const live = liveOf(row.pid);
  if (live && live.sessionId !== claudeSessionId) return false;
  updateHosted(db, id, { claudeSessionId });
  carryIcon(db, row.claudeSessionId, claudeSessionId);
  return true;
}

/**
 * Whether the claude a hook runs for was started from inside another Claude Code session: a
 * `claude -p` that a tool call or a subagent ran. Vitrine's hooks say nothing and start nothing
 * there. Found from Claude Code's live session files: some process above the hook's own claude
 * runs another session. The hook's own claude is $CLAUDE_PID when Claude Code sets it, else the
 * hook's parent, or its grandparent when that one's live file names this session (claude may run
 * a hook through a shell). Without $CLAUDE_PID, a session whose live file still names the session
 * before /clear can look nested for a moment.
 */
export async function nestedSession(
  sessionId: string,
  env: Record<string, string | undefined> = process.env,
  parent: number = process.ppid,
  parentOf: ParentOf = parentPid,
  live: Map<string, LiveRecord> = readLive(),
): Promise<boolean> {
  const sessionOf = new Map<number, string>();
  for (const rec of live.values()) sessionOf.set(rec.pid, rec.sessionId);
  if (sessionOf.size === 0) return false;
  const given = Number(env.CLAUDE_PID);
  let own = parent;
  if (Number.isInteger(given) && given > 1) own = given;
  else {
    const above = await parentOf(parent);
    if (above !== null && sessionOf.get(above) === sessionId) own = above;
  }
  let pid = await parentOf(own);
  for (let depth = 0; pid !== null && pid > 1 && depth < 16; depth++) {
    const other = sessionOf.get(pid);
    if (other !== undefined && other !== sessionId) return true;
    pid = await parentOf(pid);
  }
  return false;
}

/** Claude's live record of a process, if it wrote one. */
function livePid(pid: number): LiveRecord | undefined {
  for (const rec of readLive().values()) if (rec.pid === pid) return rec;
  return undefined;
}

// ------------------------------------------------------------ the screen

/** A line of Claude Code's input box border: a run of box-drawing dashes, corners allowed. */
const RULE = /^\s*[╭╰┌└]?[─━]{8,}[╮╯┐┘]?\s*$/;
/** The prompt line inside the box: ❯ or >, alone or after a box side. */
const PROMPT = /^\s*(?:│\s*)?[❯>]/;
/** The line above the box that says Claude is working (a spinner and "esc to interrupt"). */
const SPINNER = /esc to interrupt|\(\d+s\b.*tokens/i;

/**
 * The conversation part of a Claude Code screen: what is above its input box. The box (between
 * its two border lines, or from its top corner), the status lines under it and a working
 * spinner right above it are left out, and so are blank lines at the end. A screen without an
 * input box (a dialog, a shell) comes back as it is.
 */
export function conversationText(screen: string): string {
  const lines = screen.split('\n');
  let bottom = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (RULE.test(lines[i] ?? '')) {
      bottom = i;
      break;
    }
  }
  if (bottom < 0) return screen;
  let top = -1;
  if (/^\s*[╭┌]/.test(lines[bottom] ?? '')) top = bottom;
  for (let i = bottom - 1; top < 0 && i >= Math.max(0, bottom - 12); i--) {
    const line = lines[i] ?? '';
    if (RULE.test(line)) {
      // The box's two borders hold the prompt line between them.
      if (lines.slice(i + 1, bottom).some((l) => PROMPT.test(l))) top = i;
      break;
    }
  }
  if (top < 0) return screen;
  let end = top;
  while (end > 0 && (lines[end - 1] ?? '').trim() === '') end--;
  if (end > 0 && SPINNER.test(lines[end - 1] ?? '')) end--;
  while (end > 0 && (lines[end - 1] ?? '').trim() === '') end--;
  return lines.slice(0, end).join('\n');
}

/**
 * What is typed in Claude Code's input box and not sent yet: the text on its prompt line (and
 * the lines under it inside the box), without the ❯ and without dim characters, which are
 * Claude Code's placeholder or suggested prompt. '' when the box is empty; null when the screen
 * shows no input box (a dialog, a shell, the screen still drawing).
 */
export function promptDraft(rows: readonly { plain: string; bright: string }[]): string | null {
  let bottom = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (RULE.test(rows[i]?.plain ?? '')) {
      bottom = i;
      break;
    }
  }
  if (bottom < 0) return null;
  let first: number;
  let last: number;
  if (/^\s*[╭┌]/.test(rows[bottom]?.plain ?? '')) {
    // Only the box's top shows (its bottom is past the screen): it runs to the screen's end.
    first = bottom + 1;
    last = rows.length - 1;
  } else {
    let top = -1;
    for (let i = bottom - 1; i >= Math.max(0, bottom - 12); i--) {
      if (RULE.test(rows[i]?.plain ?? '')) {
        top = i;
        break;
      }
    }
    if (top < 0) return null;
    first = top + 1;
    last = bottom - 1;
  }
  const inside = rows.slice(first, last + 1);
  const at = inside.findIndex((r) => PROMPT.test(r.plain));
  if (at < 0) return null;
  const lines = inside.slice(at).map((r, i) => {
    let text = r.bright.replace(/^\s*│/, '').replace(/│\s*$/, '');
    if (i === 0) text = text.replace(/^\s*[❯>]/, '');
    return text.trim();
  });
  return lines.join('\n').trim();
}

/** The last line a screen shows with text on it, trimmed and cut at 200 characters; null when none. */
export function lastScreenLine(screen: string): string | null {
  const lines = screen.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines[i] ?? '').trim();
    if (line) return line.length > 200 ? `${line.slice(0, 199)}…` : line;
  }
  return null;
}

/**
 * Whether a screen, read while Claude has no status, shows something other than Claude Code's own
 * UI: text, but neither its input box nor its folder trust dialog. What shows there before Claude
 * is up (a shell's question) may wait on the owner.
 */
export function showsBeforeClaude(screen: string): boolean {
  return (
    lastScreenLine(screen) !== null &&
    conversationText(screen) === screen &&
    readTrustDialog(screen) === null
  );
}

/**
 * The folder trust dialog's question in the known wordings: older Claude Code versions' and
 * 2.1's (to 2.1.336), which may wrap over two lines.
 */
const TRUST_QUESTION =
  /Do you trust the files in this folder\?|Is this a project you created or one you trust\?/i;
/**
 * A question in other words, on one line of its own: it starts with a letter (not a prompt's `>`
 * or a reply's `●`), ends with its question mark and speaks of trusting a folder, project or
 * files ("Trust this folder?", Claude Code 2.1.353).
 */
const TRUST_QUESTION_LINE = /^[A-Za-z][^?]{0,100}\?$/;
const TRUST_WORDS = /\btrust\b/i;
const TRUST_WHAT = /\b(?:folder|project|files)\b/i;
/**
 * One option of the dialog: the pointer when it is the chosen one, a number in older versions,
 * then Yes or No. A box side may stand on either end.
 */
const TRUST_OPTION = /^\s*(?:│\s*)?([❯>])?\s*(?:\d+\.\s+)?((?:Yes|No)\b[^│]*?)\s*(?:│\s*)?$/;
/** How far below the question its options may start. */
const TRUST_OPTIONS_WITHIN = 16;

/** Claude Code's folder trust dialog as a screen shows it. */
export interface TrustDialog {
  /** Its options, top to bottom ("No, exit", "Yes, I trust this folder"). */
  options: string[];
  /** The option the pointer (❯) is on: what Enter takes. */
  chosen: number;
  /** The option that trusts the folder. */
  yes: number;
}

/**
 * Claude Code's folder trust dialog, when a screen shows it: its question ("Do you trust the
 * files in this folder?", 2.1's "Is this a project you created or one you trust?", also wrapped
 * over two lines, or a line of its own asking about trusting a folder, project or files, as
 * 2.1.353's "Trust this folder?"), and below it a list of options with exactly one Yes, exactly
 * one No, and the pointer on exactly one of them. Null for anything else, also for the
 * question's words in a conversation or a screen where the chosen option cannot be told.
 */
export function readTrustDialog(screen: string): TrustDialog | null {
  const lines = screen.split('\n');
  // The question may wrap: look for it in the lines joined, then find the line it ends on.
  const inner = lines.map((line) => line.replace(/^\s*│/, '').replace(/│\s*$/, '').trim());
  const ends: number[] = [];
  let joined = '';
  for (const line of inner) {
    joined += `${line} `;
    ends.push(joined.length);
  }
  let asked = -1;
  for (const match of joined.matchAll(new RegExp(TRUST_QUESTION, 'gi'))) {
    asked = match.index + match[0].length;
  }
  let question = asked < 0 ? -1 : ends.findIndex((end) => end >= asked);
  for (let i = inner.length - 1; i > question; i--) {
    const line = inner[i] ?? '';
    if (TRUST_QUESTION_LINE.test(line) && TRUST_WORDS.test(line) && TRUST_WHAT.test(line)) {
      question = i;
      break;
    }
  }
  if (question < 0) return null;
  let first = -1;
  for (let i = question + 1; i < Math.min(lines.length, question + TRUST_OPTIONS_WITHIN); i++) {
    if (TRUST_OPTION.test(lines[i] ?? '')) {
      first = i;
      break;
    }
  }
  if (first < 0) return null;
  const options: string[] = [];
  const pointed: number[] = [];
  for (let i = first; i < lines.length; i++) {
    const match = TRUST_OPTION.exec(lines[i] ?? '');
    if (!match) break;
    if (match[1]) pointed.push(options.length);
    options.push((match[2] ?? '').trim());
  }
  const yes = options.flatMap((o, i) => (/^Yes\b/.test(o) ? [i] : []));
  const no = options.filter((o) => /^No\b/.test(o));
  const chosen = pointed[0];
  const trusts = yes[0];
  if (yes.length !== 1 || no.length !== 1 || pointed.length !== 1) return null;
  if (chosen === undefined || trusts === undefined) return null;
  return { options, chosen, yes: trusts };
}
