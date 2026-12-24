// The copy a branch starts from (docs/sessions.md, "Branch"): the Agent SDK's forkSession writes a
// session's conversation into a transcript of its own, under a new session id beside the
// original's, up to and including a message when one is named. The original's file is only read.
// Here: how the SDK is loaded for that, and where a session in the middle of a turn is cut.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { withoutPasteMarks } from '../shared/chat.ts';
import { lineOf } from './transcript.ts';

type SdkModule = typeof import('@anthropic-ai/claude-agent-sdk');
export type ForkSession = SdkModule['forkSession'];

/** The SDK's own copy; loaded on the first branch, so a server that makes none never parses it. */
export const loadFork = async (): Promise<ForkSession> =>
  (await import('@anthropic-ai/claude-agent-sdk')).forkSession;

export interface FinishedReply {
  /** The transcript line a copy ends at. */
  uuid: string;
  /** Nothing of a later turn comes after it. */
  last: boolean;
}

/** Read from the transcript's end first; the whole file only when no finished reply is there. */
const TAIL = 4 << 20;

type Json = Record<string, unknown>;

const record = (value: unknown): Json | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** The ids of a kind of block in a message: the tool calls it makes, or the results it brings. */
function toolIds(message: Json | null, type: 'tool_use' | 'tool_result'): string[] {
  if (!message || !Array.isArray(message.content)) return [];
  const key = type === 'tool_use' ? 'id' : 'tool_use_id';
  return message.content.flatMap((block: unknown) => {
    const rec = record(block);
    return rec?.type === type ? [text(rec[key]) ?? ''] : [];
  });
}

const MARKS = ['"type":"assistant"', '"type":"user"', '"turn_duration"'] as const;

/** Whether a message of the reply still waits for a tool's result. */
const callsTool = (message: Json): boolean =>
  Array.isArray(message.content) &&
  message.content.some((block: unknown) => record(block)?.type === 'tool_use');

/**
 * The last reply that ended its turn: one whose stop reason says so, or, in a transcript without
 * stop reasons, one that Claude Code measured the turn of or that the next prompt follows. An
 * error in place of a reply (`<synthetic>`) ends none. Null when no turn has finished.
 */
export function finishedReplyIn(lines: readonly string[]): FinishedReply | null {
  let found: FinishedReply | null = null;
  let reply: string | null = null;
  for (const line of lines) {
    if (!MARKS.some((mark) => line.includes(mark))) continue;
    let rec: Json | null = null;
    try {
      rec = record(JSON.parse(line));
    } catch {
      continue;
    }
    if (!rec || rec.isSidechain === true) continue;
    if (rec.type === 'system') {
      if (rec.subtype === 'turn_duration' && reply) found = { uuid: reply, last: true };
      continue;
    }
    if (rec.type === 'user') {
      if (rec.isMeta === true) continue;
      // Words with no tool call after them, then the next prompt: they ended their turn.
      if (reply) found = { uuid: reply, last: false };
      else if (found) found = { ...found, last: false };
      reply = null;
      continue;
    }
    const message = record(rec.message);
    if (rec.type !== 'assistant' || !message || message.model === '<synthetic>') continue;
    const uuid = text(rec.uuid);
    const stop = text(message.stop_reason);
    const waits = callsTool(message) || stop === 'tool_use' || stop === 'pause_turn';
    reply = waits ? null : uuid;
    if (uuid && !waits && stop) found = { uuid, last: true };
    else if (found) found = { ...found, last: false };
  }
  return found;
}

/** Whether the lines end in a tool call without its result: a session stopped in the middle of one. */
export function endsInToolCall(lines: readonly string[]): boolean {
  const open = new Set<string>();
  for (const line of lines) {
    if (!line.includes('"tool_use"') && !line.includes('"type":"user"')) continue;
    let rec: Json | null = null;
    try {
      rec = record(JSON.parse(line));
    } catch {
      continue;
    }
    if (!rec || rec.isSidechain === true || rec.isMeta === true) continue;
    const message = record(rec.message);
    if (rec.type === 'assistant') for (const id of toolIds(message, 'tool_use')) open.add(id);
    if (rec.type !== 'user') continue;
    const results = toolIds(message, 'tool_result');
    for (const id of results) open.delete(id);
    // The conversation went on with another prompt: what was left open before it is behind it.
    if (results.length === 0) open.clear();
  }
  return open.size > 0;
}

/**
 * What the transcript says of a message a copy is asked to end at: a prompt or a reply's words
 * (`message`), another line of it, as a tool's call or result (`other`), or nothing (`none`).
 */
export function messageAt(path: string, uuid: string): 'message' | 'other' | 'none' {
  for (const line of lastLines(path, Number.POSITIVE_INFINITY)?.lines ?? []) {
    if (!line.includes(uuid)) continue;
    let rec: Json | null = null;
    try {
      rec = record(JSON.parse(line));
    } catch {
      continue;
    }
    if (rec?.uuid !== uuid) continue;
    if (rec.isSidechain === true) return 'other';
    // A prompt queued during a turn is kept as an attachment.
    if (record(rec.attachment)?.type === 'queued_command') return 'message';
    const message = record(rec.message);
    if (!message) return 'other';
    if (rec.type === 'assistant') return callsTool(message) ? 'other' : 'message';
    if (rec.type !== 'user') return 'other';
    return toolIds(message, 'tool_result').length > 0 ? 'other' : 'message';
  }
  return 'none';
}

export interface BeforePrompt {
  /** The last message before the prompt: where a copy that leaves it out ends. */
  at: string;
  /** The prompt as it was typed, whole. */
  text: string;
  /** Images it held, which stay in the original. */
  images: number;
}

/**
 * What comes before one of the owner's prompts, for a copy that ends there: its parents followed
 * back to the last message. `none`: the transcript has no such line; `other`: it is no prompt that
 * began a turn; `first`: Claude had said nothing before it.
 */
export function beforePrompt(
  path: string,
  uuid: string,
): BeforePrompt | 'none' | 'other' | 'first' {
  const lines = lastLines(path, Number.POSITIVE_INFINITY)?.lines ?? [];
  let want = uuid;
  let prompt: Pick<BeforePrompt, 'text' | 'images'> | null = null;
  let at: string | null = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] as string;
    if (!line.includes(want)) continue;
    let rec: Json | null = null;
    try {
      rec = record(JSON.parse(line));
    } catch {
      continue;
    }
    if (rec?.uuid !== want) continue;
    const message = record(rec.message);
    if (prompt === null) {
      if (rec.type !== 'user' || rec.isSidechain === true || rec.isMeta === true) return 'other';
      const records = lineOf(rec)?.records ?? [];
      const said = records.find((r) => r.kind === 'prompt');
      const command = records.find((r) => r.kind === 'command');
      const content = Array.isArray(message?.content) ? message.content : [];
      const images = content.filter((b: unknown) => record(b)?.type === 'image').length;
      if (!said && !command && images === 0) return 'other';
      const typed = said ? withoutPasteMarks(said.text) : command ? `/${command.name}` : '';
      prompt = { text: typed, images };
    } else {
      if (at === null && (rec.type === 'user' || rec.type === 'assistant')) at = want;
      if (at !== null && rec.type === 'assistant' && message?.model !== '<synthetic>') {
        return { at, ...prompt };
      }
    }
    // Over a compaction: its line names what came before it in the other field.
    const parent = text(rec.parentUuid) ?? text(rec.logicalParentUuid);
    if (!parent) break;
    want = parent;
  }
  return prompt === null ? 'none' : 'first';
}

/** The transcript's last lines, at most `bytes` of it; `whole` when that is all of it. */
function lastLines(path: string, bytes: number): { lines: string[]; whole: boolean } | null {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return null;
  }
  try {
    const { size } = fstatSync(fd);
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    let got = 0;
    while (got < buffer.length) {
      const n = readSync(fd, buffer, got, buffer.length - got, start + got);
      if (n <= 0) break;
      got += n;
    }
    const lines = buffer.subarray(0, got).toString('utf8').split('\n');
    // Read from the middle of the file, the first line is a piece of one.
    if (start > 0) lines.shift();
    return { lines, whole: start === 0 };
  } finally {
    closeSync(fd);
  }
}

/** Whether the transcript at `path` ends in a tool call without its result. */
export const stoppedInToolCall = (path: string, tail = TAIL): boolean =>
  endsInToolCall(lastLines(path, tail)?.lines ?? []);

/** The last finished reply in the transcript at `path`; null when it has none. */
export function finishedReply(path: string, tail = TAIL): FinishedReply | null {
  const end = lastLines(path, tail);
  if (!end) return null;
  const found = finishedReplyIn(end.lines);
  if (found || end.whole) return found;
  return finishedReplyIn(lastLines(path, Number.POSITIVE_INFINITY)?.lines ?? []);
}
