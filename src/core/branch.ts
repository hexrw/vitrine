// The copy a branch starts from (docs/sessions.md, "Branch"): the Agent SDK's forkSession writes a
// session's conversation into a transcript of its own, under a new session id beside the
// original's, up to and including a message when one is named. The original's file is only read.
// Here: how the SDK is loaded for that, and where a session in the middle of a turn is cut.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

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

/** The last finished reply in the transcript at `path`; null when it has none. */
export function finishedReply(path: string, tail = TAIL): FinishedReply | null {
  const end = lastLines(path, tail);
  if (!end) return null;
  const found = finishedReplyIn(end.lines);
  if (found || end.whole) return found;
  return finishedReplyIn(lastLines(path, Number.POSITIVE_INFINITY)?.lines ?? []);
}
