// Where a session's conversation was copied from, read from the head of its transcript.
//
// Claude Code writes a branch's file with the copied lines first, and marks them in one of two
// ways: the Agent SDK's forkSession puts `forkedFrom: { sessionId, messageUuid }` on every copied
// line; the command line (--fork-session) puts `requestSessionId`, the session that made the
// reply, on each copied reply. Read line by line, the last mark before the first reply the
// session made itself names the parent: a branch of a branch still carries the marks of the
// first copy on its earliest replies. Both are internal to Claude Code, so a head without them
// means "not known to be a branch", never an error.

import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

export interface Lineage {
  /** The Claude session it was copied from. */
  parentId: string;
  /** The last message copied; null when the reading stopped before the end of the copy. */
  atUuid: string | null;
  /** When it was branched, ms: its own first reply, else the file's last change. */
  branchedAt: number;
}

export interface HeadRead {
  lineage: Lineage | null;
  /**
   * Whether reading again could not say more: the session's own first reply was reached, or the
   * bound. False while the file ends before that (a session with no reply yet).
   */
  settled: boolean;
}

/** As far as a head is read. */
const MAX_BYTES = 3 << 20;
const PIECE = 1 << 16;

/** Only these lines are parsed; every other one is passed over. */
const MARKS = ['"forkedFrom"', '"requestSessionId"', '"type":"assistant"'] as const;

const SESSION_ID = /^[\w-]{1,128}$/;

type Json = Record<string, unknown>;

const record = (value: unknown): Json | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** Another session's id, or null for anything else, this session's own included. */
function otherSession(value: unknown, sessionId: string): string | null {
  const id = text(value);
  return id !== null && id !== sessionId && SESSION_ID.test(id) ? id : null;
}

type Mark = { is: 'copied'; parentId: string; atUuid: string | null } | { is: 'own'; at: number };

/** What one line says: copied from another session, a reply of its own, or nothing (null). */
export function lineMark(line: string, sessionId: string): Mark | null {
  if (!MARKS.some((mark) => line.includes(mark))) return null;
  let rec: Json | null = null;
  try {
    rec = record(JSON.parse(line));
  } catch {
    return null;
  }
  if (!rec) return null;
  const from = record(rec.forkedFrom);
  const forked = from ? otherSession(from.sessionId, sessionId) : null;
  if (from && forked) return { is: 'copied', parentId: forked, atUuid: text(from.messageUuid) };
  if (rec.type !== 'assistant') return null;
  const made = otherSession(rec.requestSessionId, sessionId);
  if (made) return { is: 'copied', parentId: made, atUuid: text(rec.uuid) };
  const at = Date.parse(text(rec.timestamp) ?? '');
  return { is: 'own', at: Number.isFinite(at) ? at : 0 };
}

/** Whether a transcript's line, parsed, was copied into `sessionId` from another session. */
export const copiedLine = (rec: Json, sessionId: string): boolean =>
  otherSession(record(rec.forkedFrom)?.sessionId, sessionId) !== null ||
  (rec.type === 'assistant' && otherSession(rec.requestSessionId, sessionId) !== null);

/** Reads the head of `path`, the transcript of `sessionId`, for what it was branched from. */
export function readLineage(path: string, sessionId: string, maxBytes = MAX_BYTES): HeadRead {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return { lineage: null, settled: false };
  }
  let found: { parentId: string; atUuid: string | null } | null = null;
  let own: number | null = null;
  let changedAt = Date.now();
  let cut = false;
  /** Takes one line; true once the session's own first reply is reached. */
  const take = (line: string): boolean => {
    const mark = lineMark(line, sessionId);
    if (mark?.is === 'own') {
      own = mark.at;
      return true;
    }
    if (mark) found = { parentId: mark.parentId, atUuid: mark.atUuid };
    return false;
  };
  try {
    changedAt = Math.trunc(fstatSync(fd).mtimeMs);
    const buffer = Buffer.alloc(PIECE);
    const decoder = new TextDecoder();
    let pending = '';
    let read = 0;
    let done = false;
    for (let n = readSync(fd, buffer); n > 0 && !done; n = readSync(fd, buffer)) {
      read += n;
      const piece = decoder.decode(buffer.subarray(0, n), { stream: true });
      if (piece.includes('\n')) {
        const parts = (pending + piece).split('\n');
        pending = parts.pop() ?? '';
        done = parts.some(take);
      } else pending += piece;
      if (!done && read >= maxBytes) {
        cut = true;
        break;
      }
    }
    // The last line may still be being written: it does not parse then, and says nothing.
    if (!done && !cut && pending) take(pending);
  } catch {
    // a file that cannot be read to the end adds what was found so far
  } finally {
    closeSync(fd);
  }
  return conclude(found, own, cut, changedAt);
}

function conclude(
  found: { parentId: string; atUuid: string | null } | null,
  own: number | null,
  cut: boolean,
  changedAt: number,
): HeadRead {
  const settled = cut || own !== null;
  if (!found) return { lineage: null, settled };
  return {
    lineage: {
      parentId: found.parentId,
      atUuid: cut ? null : found.atUuid,
      branchedAt: own || changedAt,
    },
    settled,
  };
}
