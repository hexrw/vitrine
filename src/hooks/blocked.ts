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
import { hostedFor } from '../core/answers.ts';
import { blockerAtTurnEnd, keepBlocked, openBlockers, standsSince } from '../core/blocked.ts';
import { tellBlocked, tellBlocker, tellRan } from '../core/blocked-notices.ts';
import { missingLogin } from '../core/blocked-steps.ts';
import { tail } from '../core/compact.ts';
import type { Db } from '../core/db.ts';
import { actionParts } from '../shared/blocked-action.ts';
import type { BlockedBy } from '../shared/types.ts';

type Obj = Record<string, unknown>;

/** The end of the transcript that is read: several turns of a session, in a few milliseconds. */
const TAIL_BYTES = 768 << 10;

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
  at: number;
}

export interface TranscriptCalls {
  refused: TranscriptRefusal[];
  /** Calls that ran without an error, oldest first. */
  ran: (Call & { at: number })[];
}

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((part) => str(obj(part).text) ?? '').join('\n')
      : '';

/** Who refused, by what Claude Code writes beside the result; null for a call that was cut off. */
function refuserOf(entry: Obj): BlockedBy | null {
  const kind = str(entry.toolDenialKind) ?? '';
  const decision = obj(entry.permissionDecision);
  const source = str(decision.source) ?? '';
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
  const out: TranscriptCalls = { refused: [], ran: [] };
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
      const call = block.type === 'tool_result' ? calls.get(str(block.tool_use_id) ?? '') : null;
      const at = Date.parse(str(entry.timestamp) ?? '');
      if (!call || Number.isNaN(at)) continue;
      const by = refuserOf(entry);
      if (by === null) {
        if (block.is_error !== true && entry.toolDenialKind === undefined)
          out.ran.push({ ...call, at });
        // Claude Code's own question tool, turned away to Vitrine's: nothing was blocked.
      } else if (
        obj(entry.permissionDecision).decision !== 'accept' &&
        call.tool !== 'AskUserQuestion'
      ) {
        out.refused.push({ ...call, by, reason: reasonIn(by, textOf(block.content)), at });
      }
    }
  }
  return out;
}

const REFUSED = /"toolDenialKind":|"decision":"reject"/;

/** Keeps what the transcript's end says was refused, and lifts what ran after it. */
export function readRefusals(db: Db, sessionId: string, path: string, now = Date.now()): void {
  const read = tail(path, TAIL_BYTES);
  if (!read) return;
  const text = read.text.toString('utf8');
  const waits = standsSince(db, sessionId);
  if (!REFUSED.test(text) && waits === null) return;
  const { refused, ran } = callsIn(text);
  const hostedId = hostedFor(db, sessionId)?.id ?? null;
  let from = waits ?? Number.POSITIVE_INFINITY;
  const fresh = new Set<string>();
  for (const { id: callId, ...call } of refused) {
    const kept = keepBlocked(db, { ...call, sessionId, hostedId, callId }, now);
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
  if (path) readRefusals(db, sessionId, path, now);
  const made = blockerAtTurnEnd(db, sessionId, str(data.last_assistant_message), now);
  if (made) tellBlocker(db, made, undefined, now);
}
