// What the hooks tell of refusals (docs/blocked.md, "How Vitrine sees them"). Each is written to the
// store by the command the hook runs, so that it is kept with the server down; nothing here fails a
// call, and nothing it finds is said to the session.
//
//   PermissionDenied    the automatic check of auto mode refused a call, in its own words
//   PostToolUse         a call ran: what was refused of the same action is lifted
//   PostToolUseFailure  a command failed: a missing login, where the program says so plainly
//   Stop, and the next prompt   the transcript's end: what a permission rule, another hook or the
//                       person at a prompt refused, which no hook is told of; then whether the turn
//                       ended because of a refusal
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { hostedFor } from '../core/answers.ts';
import {
  blockerAtTurnEnd,
  keepBlocked,
  noteRead,
  openBlockers,
  readTo,
  standsSince,
} from '../core/blocked.ts';
import { tellBlocked, tellBlocker, tellRan } from '../core/blocked-notices.ts';
import { missingLogin } from '../core/blocked-steps.ts';
import type { Db } from '../core/db.ts';
import { actionParts } from '../shared/blocked-action.ts';
import type { BlockedBy } from '../shared/types.ts';

type Obj = Record<string, unknown>;

/** The end of a transcript never read before, and how far before the new part a call is looked for. */
const TAIL_BYTES = 768 << 10;
/** The most that is read at once of what was written since the last time. */
const NEW_BYTES = 16 << 20;

const obj = (v: unknown): Obj =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** PermissionDenied. */
export function checkRefused(db: Db, data: Obj, now = Date.now()): void {
  const sessionId = str(data.session_id);
  const tool = str(data.tool_name);
  if (!sessionId || !tool) return;
  tellBlocked(
    db,
    {
      sessionId,
      hostedId: hostedFor(db, sessionId)?.id ?? null,
      tool,
      input: obj(data.tool_input),
      by: 'auto',
      reason: str(data.reason),
      callId: str(data.tool_use_id),
      cwd: str(data.cwd),
    },
    undefined,
    now,
  );
}

/** PostToolUse, and PostToolUseFailure with `failed`. */
export function callRan(db: Db, data: Obj, { failed = false, now = Date.now() } = {}): void {
  const sessionId = str(data.session_id);
  const tool = str(data.tool_name);
  if (!sessionId || !tool || data.is_interrupt === true) return;
  const input = obj(data.tool_input);
  tellRan(db, { sessionId, tool, input }, { failed, now });
  if (!failed) return;
  const said = str(data.error) ?? '';
  const sign = missingLogin(actionParts(tool, input, null), said);
  if (!sign) return;
  const line = said.split('\n').find((l) => sign.says.test(l)) ?? said.slice(0, 300);
  tellBlocked(
    db,
    {
      sessionId,
      hostedId: hostedFor(db, sessionId)?.id ?? null,
      tool,
      input,
      by: 'login',
      reason: `${sign.name}: ${line.trim()}`,
      callId: str(data.tool_use_id),
      cwd: str(data.cwd),
    },
    undefined,
    now,
  );
}

// --------------------------------------------------------------- the transcript

interface Call {
  id: string;
  tool: string;
  input: Obj;
}

export interface TranscriptRefusal extends Call {
  by: BlockedBy;
  reason: string | null;
  /** The kind of danger auto mode's check named; null when it named none. */
  category: string | null;
  at: number;
}

export interface TranscriptCalls {
  refused: TranscriptRefusal[];
  /** Calls that ran without an error, oldest first. */
  ran: (Call & { at: number })[];
  /** Something was refused whose call is not in this text: it was written before it. */
  cut: boolean;
}

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((part) => str(obj(part).text) ?? '').join('\n')
      : '';

/**
 * Who refused, by what Claude Code writes beside the result; null for a call that was allowed or that
 * the person cut off. The source comes before the kind: another hook's refusal is written with the
 * kind `permission-rule` as well.
 */
function refuserOf(entry: Obj): BlockedBy | null {
  const kind = str(entry.toolDenialKind) ?? '';
  const decision = obj(entry.permissionDecision);
  const source = str(decision.source) ?? '';
  if (decision.decision === 'accept' || source === 'user_abort') return null;
  if (kind === 'interrupted' || kind === 'cancelled') return null;
  if (source === 'hook' || decision.reasonType === 'hook') return 'hook';
  if (kind.startsWith('automode-')) return 'auto';
  if (kind === 'permission-rule') return 'rule';
  if (kind === 'user-rejected' || source === 'user_reject') return 'owner';
  return null;
}

/** The refuser's words without what Claude Code adds for the model. */
function reasonIn(by: BlockedBy, output: string): string | null {
  const text = output.trim();
  if (by === 'owner') return /the user said:\s*([\s\S]+)$/i.exec(text)?.[1]?.trim() || null;
  const after = by === 'auto' ? /\bReason:\s*([^\n]+)/.exec(text)?.[1] : null;
  const line = after ?? text.split('\n').find((l) => l.trim()) ?? '';
  return line.replace(/\s+If you have other tasks[\s\S]*$/, '').trim() || null;
}

/** What was refused and what ran in the end of a transcript. Lines that are no JSON are skipped. */
export function callsIn(text: string): TranscriptCalls {
  const out: TranscriptCalls = { refused: [], ran: [], cut: false };
  const calls = new Map<string, Call>();
  for (const line of text.split('\n')) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) continue;
    let entry: Obj;
    try {
      entry = obj(JSON.parse(line));
    } catch {
      continue;
    }
    const content = obj(entry.message).content;
    for (const part of Array.isArray(content) ? content : []) {
      const block = obj(part);
      if (block.type === 'tool_use') {
        const [id, tool] = [str(block.id), str(block.name)];
        if (id && tool) calls.set(id, { id, tool, input: obj(block.input) });
        continue;
      }
      if (block.type !== 'tool_result') continue;
      const call = calls.get(str(block.tool_use_id) ?? '');
      const at = Date.parse(str(entry.timestamp) ?? '');
      const by = refuserOf(entry);
      if (!call) out.cut ||= by !== null;
      if (!call || Number.isNaN(at)) continue;
      if (by === null) {
        if (block.is_error !== true && entry.toolDenialKind === undefined)
          out.ran.push({ ...call, at });
        // Claude Code's own question tool, turned away to Vitrine's: nothing was blocked.
      } else if (call.tool !== 'AskUserQuestion') {
        const category = str(obj(entry.permissionDecision).classifierCategory);
        const reason = reasonIn(by, textOf(block.content));
        out.refused.push({ ...call, by, reason, category, at });
      }
    }
  }
  return out;
}

const REFUSED = /"toolDenialKind":|"decision":"reject"/;

/** The bytes of a file from `from` to `to`, or to its end when that comes first. */
function slice(fd: number, from: number, to: number): Buffer {
  const bytes = Buffer.alloc(Math.max(0, to - from));
  let got = 0;
  while (got < bytes.length) {
    const count = readSync(fd, bytes, got, bytes.length - got, from + got);
    if (count <= 0) break;
    got += count;
  }
  return bytes.subarray(0, got);
}

interface NewLines {
  calls: TranscriptCalls | null;
  /** How many bytes were read for it. */
  bytes: number;
  /** The byte after the last whole line, to note once what was refused is kept. */
  to: number | null;
}

/**
 * The whole lines written since this transcript was last read, or its end when it never was: a long
 * session's has a hundred megabytes and more. `calls` is null when there is nothing to do with them.
 */
function newLines(db: Db, sessionId: string, path: string, waits: boolean): NewLines {
  const nothing = { calls: null, bytes: 0, to: null };
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    // A session's first prompt comes before its transcript: all of its first turn is new.
    return readTo(db, sessionId, path) === null ? { ...nothing, to: 0 } : nothing;
  }
  try {
    const { size } = fstatSync(fd);
    const before = readTo(db, sessionId, path);
    const from =
      before !== null && before <= size
        ? Math.max(before, size - NEW_BYTES)
        : Math.max(0, size - TAIL_BYTES);
    if (from === size) return nothing;
    const read = slice(fd, from, size);
    const whole = read.subarray(0, read.lastIndexOf(10) + 1);
    if (whole.length === 0) return { ...nothing, bytes: read.length };
    const to = from + whole.length;
    const text = whole.toString('utf8');
    if (!waits && !REFUSED.test(text)) return { calls: null, bytes: read.length, to };
    const calls = callsIn(text);
    if (!calls.cut || from === 0) return { calls, bytes: read.length, to };
    const earlier = slice(fd, Math.max(0, from - TAIL_BYTES), from);
    return {
      calls: callsIn(earlier.toString('utf8') + text),
      bytes: read.length + earlier.length,
      to,
    };
  } finally {
    closeSync(fd);
  }
}

/**
 * Keeps what the new part of a transcript says was refused, and lifts what ran after it. Returns how
 * many bytes it read.
 */
export function readRefusals(
  db: Db,
  sessionId: string,
  path: string,
  now = Date.now(),
  cwd: string | null = null,
): number {
  const waits = standsSince(db, sessionId);
  const { calls, bytes, to } = newLines(db, sessionId, path, waits !== null);
  if (calls) keepCalls(db, sessionId, calls, waits, now, cwd);
  if (to !== null) noteRead(db, sessionId, path, to);
  return bytes;
}

function keepCalls(
  db: Db,
  sessionId: string,
  { refused, ran }: TranscriptCalls,
  waits: number | null,
  now: number,
  cwd: string | null,
): void {
  const hostedId = hostedFor(db, sessionId)?.id ?? null;
  let from = waits ?? Number.POSITIVE_INFINITY;
  const fresh = new Set<string>();
  for (const { id: callId, ...call } of refused) {
    const kept = keepBlocked(db, { ...call, sessionId, hostedId, callId, cwd }, now);
    if (!kept) continue;
    from = Math.min(from, call.at);
    if (kept.fresh && kept.blocker) fresh.add(kept.blocker.id);
  }
  for (const { tool, input, at } of ran) {
    if (at > from) tellRan(db, { sessionId, tool, input }, { now: at });
  }
  // Told only now: one whose action went through a moment later never stood.
  for (const b of openBlockers(db, sessionId)) {
    if (fresh.has(b.id)) tellBlocker(db, b, undefined, now);
  }
}

/** Stop: the transcript, then whether the turn ended because of a refusal. */
export function turnEnded(db: Db, data: Obj, now = Date.now()): void {
  const sessionId = str(data.session_id);
  if (!sessionId) return;
  const path = str(data.transcript_path);
  const cwd = str(data.cwd);
  if (path) readRefusals(db, sessionId, path, now, cwd);
  const made = blockerAtTurnEnd(db, sessionId, str(data.last_assistant_message), now, cwd);
  if (made) tellBlocker(db, made, undefined, now);
}
