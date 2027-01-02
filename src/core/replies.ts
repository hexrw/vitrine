// The latest replies of a hosted session's Claude session, read from the end of its transcript as
// the request comes, for copying what Claude wrote (the Sessions page's Copy panel and its clean
// copy of a selection). It does not wait for the indexer: a reply is here once Claude Code has
// written its line. The Claude session is the one the terminal runs now: Claude's live file for the
// terminal's process names it at once after /clear, resume or fork; the record's id otherwise.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import type { HostedRepliesResponse, HostedReply } from '../shared/types.ts';
import type { Db } from './db.ts';
import { findHosted, getHosted, liveRecordOf } from './hosted.ts';
import { locateTranscript } from './indexer.ts';
import { readLive } from './sessions.ts';
import { parseLine } from './transcript.ts';

/** How much of a transcript's end is read: replies further back are not offered. */
export const TAIL_BYTES = 4 << 20;
/** Replies sent at most, and by default. */
export const MAX_REPLIES = 50;
export const DEFAULT_REPLIES = 20;
const PROMPT_CHARS = 300;

export interface RepliesRead {
  /** Newest first. */
  replies: HostedReply[];
  /** The part read did not start at the file's beginning, so earlier replies may exist. */
  cut: boolean;
}

/** The replies in transcript lines, oldest first: text blocks grouped by message, with their prompt. */
export function repliesIn(lines: readonly string[]): HostedReply[] {
  const out: HostedReply[] = [];
  const byId = new Map<string, HostedReply>();
  let prompt: string | null = null;
  let n = 0;
  for (const text of lines) {
    // Only user and assistant lines matter; the rest (tool output aside) is skipped unparsed.
    if (!text.includes('"assistant"') && !text.includes('"user"')) continue;
    const line = parseLine(text);
    if (!line || line.sidechain) continue;
    for (const rec of line.records) {
      if (rec.kind === 'prompt') {
        prompt = rec.text.length > PROMPT_CHARS ? `${rec.text.slice(0, PROMPT_CHARS)}…` : rec.text;
      } else if (rec.kind === 'text') {
        const key = rec.messageId ?? `line-${n++}`;
        const seen = byId.get(key);
        if (seen) {
          seen.text = `${seen.text}\n\n${rec.text}`;
          seen.at = line.at ?? seen.at;
        } else {
          const reply: HostedReply = { id: key, at: line.at, text: rec.text, prompt };
          byId.set(key, reply);
          out.push(reply);
        }
      }
    }
  }
  return out;
}

const cache = new Map<string, { size: number; mtimeMs: number; tail: number; read: RepliesRead }>();
const CACHED_FILES = 16;

/** The replies in the last `tailBytes` of a transcript, newest first; kept while the file stays the same. */
export function readReplies(path: string, tailBytes = TAIL_BYTES): RepliesRead {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return { replies: [], cut: false };
  }
  try {
    const stat = fstatSync(fd);
    const known = cache.get(path);
    if (
      known &&
      known.size === stat.size &&
      known.mtimeMs === stat.mtimeMs &&
      known.tail === tailBytes
    ) {
      return known.read;
    }
    const start = Math.max(0, stat.size - tailBytes);
    const buffer = Buffer.alloc(stat.size - start);
    let got = 0;
    while (got < buffer.length) {
      const n = readSync(fd, buffer, got, buffer.length - got, start + got);
      if (n <= 0) break;
      got += n;
    }
    const lines = buffer.subarray(0, got).toString('utf8').split('\n');
    // Read from the middle of the file, the first line is a piece of one.
    if (start > 0) lines.shift();
    const read: RepliesRead = { replies: repliesIn(lines).reverse(), cut: start > 0 };
    cache.delete(path);
    cache.set(path, { size: stat.size, mtimeMs: stat.mtimeMs, tail: tailBytes, read });
    if (cache.size > CACHED_FILES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return read;
  } finally {
    closeSync(fd);
  }
}

/** The line that sums a reply up is at most this many characters. */
export const RESULT_CHARS = 200;

/** One line of Markdown as plain text: no quote, heading, list or emphasis marks; a link as its text. */
export function plainLine(line: string): string {
  // Code keeps the marks inside it: set aside, and put back once the rest is plain.
  const code: string[] = [];
  return line
    .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+)?(?:(?:[-*+]|\d{1,3}[.)])\s+)?(?:\[[ xX]\]\s+)?/, '')
    .replace(
      /(`+)(.+?)\1(?!`)/g,
      (_m, _ticks, inner: string) => `\uE000${code.push(inner) - 1}\uE001`,
    )
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|~~)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(^|[^\w])__(?=\S)(.*?\S)__(?!\w)/g, '$1$2')
    .replace(/(^|[^\w*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, '$1$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1')
    .replace(/\uE000(\d+)\uE001/g, (_m, at: string) => code[Number(at)] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The line that sums a reply up: the last one that starts "Result:", without that word, else the
 * first with words in it. Plain text of at most RESULT_CHARS characters; null when the reply holds
 * no words.
 */
export function resultLine(text: string): string | null {
  const lines = text
    .split('\n')
    // A code block's fence names a language, which says nothing.
    .filter((line) => !/^\s*(?:>\s*)*(?:`{3,}|~{3,})/.test(line))
    .map(plainLine)
    .filter((line) => /[\p{L}\p{N}]/u.test(line));
  const results = lines
    .map((line) => /^result:\s*(.*)$/i.exec(line)?.[1] ?? '')
    .filter((rest) => rest !== '');
  const line = results.at(-1) ?? lines[0];
  if (line === undefined) return null;
  const chars = [...line];
  return chars.length > RESULT_CHARS
    ? `${chars
        .slice(0, RESULT_CHARS - 1)
        .join('')
        .trimEnd()}…`
    : line;
}

/** A hosted session's latest replies, from the Claude session its terminal runs now. */
export function hostedReplies(db: Db, ref: string, limit = DEFAULT_REPLIES): HostedRepliesResponse {
  const row = findHosted(db, ref);
  const live = liveRecordOf(row, readLive());
  const claudeSessionId = live?.sessionId ?? row.claudeSessionId;
  const path = claudeSessionId ? locateTranscript(claudeSessionId, live?.cwd ?? row.cwd) : null;
  const read = path ? readReplies(path) : { replies: [], cut: false };
  const wanted = Math.max(1, Math.min(MAX_REPLIES, Math.floor(limit) || DEFAULT_REPLIES));
  return {
    id: row.id,
    claudeSessionId,
    replies: read.replies.slice(0, wanted),
    more: read.cut || read.replies.length > wanted,
  };
}

/**
 * The replies of the hosted session whose id is `id`, or, when no session has that id (any more),
 * none and `gone`. A page that shows a session asks once more as the news of its removal comes in
 * (the change event makes its replies stale before its list says the session is gone): that is an
 * answer, not an error, so nothing is logged and the page shows the session removed.
 */
export function repliesOf(db: Db, id: string, limit?: number): HostedRepliesResponse {
  if (!getHosted(db, id))
    return { id, claudeSessionId: null, replies: [], more: false, gone: true };
  return hostedReplies(db, id, limit);
}
