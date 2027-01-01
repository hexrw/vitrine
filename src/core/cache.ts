// A session's prompt cache: when its main conversation last refreshed it, for how long it lives,
// and how much context it holds, read from what the transcript records (see transcript.ts).
//
// What the API and Claude Code document (prompt caching, 2026-12):
// - A cache entry lives five minutes, or an hour when written with the one-hour lifetime. Every
//   request that reads it refreshes it at no cost, with the lifetime it was written with; the
//   lifetime counts from the start of the request, not the end of its answer.
// - Claude Code asks for one hour for the main conversation on a subscription within its plan,
//   five minutes once it draws on usage credits, with an API key or a cloud provider, and for
//   subagents, compaction and other side requests everywhere, unless settings say otherwise.
// - A subagent's requests build a cache of their own; they never refresh the main one.
// - Compaction replaces the conversation, so the next request writes it anew; /clear starts a new
//   session (a new transcript) with nothing cached.
//
// So for each reply of the main conversation (an assistant line that is not a subagent's, from a
// real model) the tracker notes when its request was sent (its api-request line, else its first
// line), the tokens it read from and wrote to the cache, and the lifetime: the one its writes
// used, else the one Claude Code asked for, else, for a request that only read, the last write's;
// five minutes when nothing says. A request that touched no cache refreshes nothing. The indexer
// stores the newest mark in `activity`; sessionCaches brings it up to date from a transcript's
// unread end for the sessions that may have moved on since.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { CacheLifetimeFrom, CacheStatus } from '../shared/types.ts';
import type { Db } from './db.ts';
import * as t from './schema.ts';
import { type AssistantRecord, type Line, parseLine, requestHead } from './transcript.ts';

export const FIVE_MINUTES = 5 * 60_000;
export const ONE_HOUR = 60 * 60_000;
const LIFETIME = { '5m': FIVE_MINUTES, '1h': ONE_HOUR } as const;
/** When the transcript does not say: the API's default lifetime. */
export const DEFAULT_LIFETIME = FIVE_MINUTES;

/** The main conversation's cache as of the last line read. */
export interface CacheMark {
  /** When it was last refreshed (ms): its last request's start, or the compaction after it. */
  at: number;
  lifetimeMs: number;
  from: CacheLifetimeFrom;
  tokens: number;
}

/** What the tracker carries from one read of a transcript to the next (in its stored state). */
export interface CacheCarry {
  /** Recent requests sent: api-request id and time, oldest first. */
  requests: [string, number][];
  /** The reply counted last: its message id, its request's start and its tokens. */
  reply: { id: string; at: number; tokens: number } | null;
  /** The lifetime of the newest cache write, for a request that only reads. */
  written: number | null;
  mark: CacheMark | null;
}

const KEPT_REQUESTS = 16;

export const newCarry = (): CacheCarry => ({
  requests: [],
  reply: null,
  written: null,
  mark: null,
});

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A carried state read back from storage; anything unusable starts fresh. */
export function loadCarry(value: unknown): CacheCarry {
  if (!value || typeof value !== 'object') return newCarry();
  const v = value as Partial<Record<keyof CacheCarry, unknown>>;
  const requests = Array.isArray(v.requests)
    ? v.requests.filter(
        (r): r is [string, number] => Array.isArray(r) && typeof r[0] === 'string' && finite(r[1]),
      )
    : [];
  const reply = v.reply as CacheCarry['reply'];
  const mark = v.mark as CacheMark | null;
  return {
    requests,
    reply:
      reply && typeof reply.id === 'string' && finite(reply.at) && finite(reply.tokens)
        ? reply
        : null,
    written: finite(v.written) ? v.written : null,
    mark:
      mark && finite(mark.at) && finite(mark.lifetimeMs) && finite(mark.tokens) && mark.from
        ? mark
        : null,
  };
}

/** Follows the main conversation's cache through a transcript's lines, in order. */
export class CacheTracker {
  /** Whether the mark moved since the tracker was made. */
  changed = false;

  constructor(readonly carry: CacheCarry = newCarry()) {}

  get mark(): CacheMark | null {
    return this.carry.mark;
  }

  /** An api-request line: a request was sent at `at`. */
  request(id: string, at: number | null): void {
    if (at === null) return;
    const requests = this.carry.requests;
    requests.push([id, at]);
    if (requests.length > KEPT_REQUESTS) requests.splice(0, requests.length - KEPT_REQUESTS);
  }

  /** A parsed line of the session's own transcript; a subagent's lines are passed over. */
  line(line: Line): void {
    if (line.sidechain) return;
    for (const record of line.records) {
      if (record.kind === 'assistant') this.reply(record, line.at);
      else if (record.kind === 'compact') this.compact(line.at, record.tokens);
    }
  }

  /** One line of a reply (lines of one reply share its message id and repeat its usage). */
  reply(record: AssistantRecord, lineAt: number | null): void {
    const usage = record.usage;
    if (!usage || !record.model || record.model.startsWith('<')) return;
    const tokens = usage.cacheRead + usage.cacheWrite;
    const prior = this.carry.reply;
    const same = prior !== null && record.messageId !== null && prior.id === record.messageId;
    const sent = record.requestRef
      ? (this.carry.requests.findLast(([id]) => id === record.requestRef)?.[1] ?? null)
      : null;
    const at = same ? prior.at : (sent ?? lineAt);
    if (at === null || (!same && tokens === 0)) return;

    const w5 = usage.cacheWrite5m ?? 0;
    const w1 = usage.cacheWrite1h ?? 0;
    let lifetimeMs: number;
    let from: CacheLifetimeFrom;
    // A request that wrote with both lifetimes put the five-minute entry last: it goes first.
    if (w5 > 0) [lifetimeMs, from] = [FIVE_MINUTES, 'written'];
    else if (w1 > 0) [lifetimeMs, from] = [ONE_HOUR, 'written'];
    else if (usage.cacheWrite > 0 && record.cacheTtl)
      [lifetimeMs, from] = [LIFETIME[record.cacheTtl], 'requested'];
    else if (usage.cacheWrite === 0 && this.carry.written !== null)
      [lifetimeMs, from] = [this.carry.written, 'carried'];
    else if (record.cacheTtl) [lifetimeMs, from] = [LIFETIME[record.cacheTtl], 'requested'];
    else [lifetimeMs, from] = [DEFAULT_LIFETIME, 'default'];
    if (usage.cacheWrite > 0 && from !== 'default') this.carry.written = lifetimeMs;

    const counted = same ? Math.max(prior.tokens, tokens) : tokens;
    this.carry.reply = record.messageId ? { id: record.messageId, at, tokens: counted } : null;
    this.carry.mark = { at, lifetimeMs, from, tokens: counted };
    this.changed = true;
  }

  /** The conversation was compacted at `at`: nothing cached before is read again. */
  compact(at: number | null, tokens: number | null): void {
    if (at === null) return;
    const before = this.carry.mark;
    if (before && before.at > at) return;
    this.carry.mark = {
      at,
      lifetimeMs: 0,
      from: 'compacted',
      tokens: tokens ?? before?.tokens ?? 0,
    };
    this.carry.reply = null;
    this.changed = true;
  }

  /** One raw transcript line: only api-request heads, replies and compactions are parsed. */
  raw(line: Buffer): void {
    const request = requestHead(line);
    if (request) {
      this.request(request.id, request.at);
      return;
    }
    if (!line.includes('"type":"assistant"') && !line.includes('"compact_boundary"')) return;
    const parsed = parseLine(line.toString('utf8'));
    if (parsed) this.line(parsed);
  }
}

/** The cache as the API sends it; null when nothing is cached or nothing says. */
export function cacheStatus(mark: CacheMark | null | undefined): CacheStatus | null {
  if (!mark || mark.tokens <= 0) return null;
  return {
    refreshedAt: mark.at,
    expiresAt: mark.at + mark.lifetimeMs,
    lifetimeMs: mark.lifetimeMs,
    lifetimeFrom: mark.from,
    tokens: mark.tokens,
  };
}

// ------------------------------------------------------- up to date from the tail

/**
 * A transcript last written longer ago than this has nothing unread that could make its cache
 * live again (the longest lifetime is an hour): its stored mark stands.
 */
export const FRESH_WINDOW_MS = 2 * ONE_HOUR;
/** At most this much of a transcript's unread end is read for it. */
export const TAIL_BYTES = 4 << 20;
const CHUNK = 1 << 20;
/** As many sessions as a list may name at once (the same in compact.ts). */
const KEPT_FILES = 2000;

interface Followed {
  /** The indexer's offset when this began: once it moves on, the stored state is newer. */
  base: number;
  /** Read up to here (the end of the last whole line). */
  offset: number;
  /** The read began inside a line: its end is not a line of its own. */
  inLine: boolean;
  size: number;
  mtimeMs: number;
  carry: CacheCarry;
}

const followed = new Map<string, Followed>();

/** Forgets what was read of transcripts' ends (tests). */
export function forgetTails(): void {
  followed.clear();
}

interface MainTranscript {
  sessionId: string;
  path: string;
  byteOffset: number;
}

/** The carried cache state the indexer stored for a transcript. */
function storedCarry(db: Db, path: string): CacheCarry {
  const row = db
    .select({ state: t.transcripts.state })
    .from(t.transcripts)
    .where(eq(t.transcripts.path, path))
    .get();
  if (!row?.state) return newCarry();
  try {
    return loadCarry((JSON.parse(row.state) as { cache?: unknown } | null)?.cache);
  } catch {
    return newCarry();
  }
}

/** A carry that starts from a stored mark alone (its reads began past the indexer's offset). */
function fromMark(mark: CacheMark | undefined): CacheCarry {
  const wrote = mark && mark.from !== 'default' && mark.from !== 'compacted';
  return { ...newCarry(), mark: mark ?? null, written: wrote ? mark.lifetimeMs : null };
}

/**
 * The mark brought up to date with the lines the indexer has not read yet, when the transcript
 * changed lately; undefined when there is nothing newer than what it stored. Only the bytes
 * written since the last call are read.
 */
function tailMark(
  db: Db,
  file: MainTranscript,
  stored: CacheMark | undefined,
  now: number,
): CacheMark | undefined {
  let size: number;
  let mtimeMs: number;
  try {
    ({ size, mtimeMs } = statSync(file.path));
  } catch {
    return undefined;
  }
  // Nothing stored though the indexer has read the file: it was read before caches were followed
  // (or holds no request yet). Its end is read once, so a cache alive then shows at once.
  const unmarked = stored === undefined && file.byteOffset > 0;
  if ((size <= file.byteOffset && !unmarked) || mtimeMs < now - FRESH_WINDOW_MS) {
    followed.delete(file.path);
    return undefined;
  }
  let f = followed.get(file.path);
  if (!f || f.base !== file.byteOffset || f.offset > size || size - f.offset > TAIL_BYTES) {
    const start = Math.max(unmarked ? 0 : file.byteOffset, size - TAIL_BYTES);
    const whole = start === file.byteOffset && !unmarked;
    f = {
      base: file.byteOffset,
      offset: start,
      // Offsets the indexer stopped at, and the file's start, begin a line.
      inLine: start !== file.byteOffset && start !== 0,
      size: -1,
      mtimeMs: -1,
      carry: whole ? storedCarry(db, file.path) : fromMark(stored),
    };
  }
  if (f.size !== size || f.mtimeMs !== mtimeMs) {
    const tracker = new CacheTracker(f.carry);
    const read = readLines(file.path, f.offset, size, f.inLine, (line) => tracker.raw(line));
    if (read > f.offset) f.inLine = false;
    f.offset = read;
    f.size = size;
    f.mtimeMs = mtimeMs;
  }
  followed.delete(file.path);
  followed.set(file.path, f);
  if (followed.size > KEPT_FILES) {
    const oldest = followed.keys().next().value;
    if (oldest !== undefined) followed.delete(oldest);
  }
  return f.carry.mark ?? undefined;
}

/**
 * Hands each whole line between `from` and `end` to `each` (the first one left out when `inLine`:
 * the read starts inside it), and returns the offset after the last whole one: an unfinished last
 * line is left for later.
 */
function readLines(
  path: string,
  from: number,
  end: number,
  inLine: boolean,
  each: (line: Buffer) => void,
): number {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return from;
  }
  const buffer = Buffer.allocUnsafe(Math.min(CHUNK, Math.max(1, end - from)));
  let skip = inLine;
  let consumed = from;
  let pos = from;
  let parts: Buffer[] = [];
  try {
    while (pos < end) {
      const n = readSync(fd, buffer, 0, Math.min(buffer.length, end - pos), pos);
      if (n <= 0) break;
      const view = buffer.subarray(0, n);
      let lineStart = 0;
      for (let nl = view.indexOf(10); nl >= 0; nl = view.indexOf(10, lineStart)) {
        const piece = view.subarray(lineStart, nl);
        const line = parts.length > 0 ? Buffer.concat([...parts, piece]) : piece;
        parts = [];
        lineStart = nl + 1;
        consumed = pos + lineStart;
        if (skip) skip = false;
        else if (line.length > 0) each(line);
      }
      if (lineStart < n && !skip) parts.push(Buffer.from(view.subarray(lineStart, n)));
      pos += n;
    }
  } finally {
    closeSync(fd);
  }
  return consumed;
}

/**
 * A transcript's prompt cache read from its own end, with nothing stored: for a command running in
 * the session (`vitrine wake`) before the indexer has read it. Null when it holds no request.
 */
export function transcriptCache(path: string | null): CacheStatus | null {
  if (!path) return null;
  let size: number;
  try {
    ({ size } = statSync(path));
  } catch {
    return null;
  }
  const start = Math.max(0, size - TAIL_BYTES);
  const tracker = new CacheTracker();
  readLines(path, start, size, start !== 0, (line) => tracker.raw(line));
  return cacheStatus(tracker.mark);
}

/**
 * The prompt cache of each session, by id: the mark the indexer stored, brought up to date from
 * the unread end of the transcripts of the sessions in `fresh` (those that may be working now).
 * Sessions with nothing to go on are left out. `ids` null: every session with a mark.
 */
export function sessionCaches(
  db: Db,
  ids: readonly string[] | null,
  fresh: Iterable<string> = ids ?? [],
  now = Date.now(),
): Map<string, CacheStatus> {
  const marks = new Map<string, CacheMark>();
  if (ids !== null && ids.length === 0) return new Map();
  const rows = db
    .select({
      sessionId: t.activity.sessionId,
      at: t.activity.cacheAt,
      lifetimeMs: t.activity.cacheLifetime,
      from: t.activity.cacheFrom,
      tokens: t.activity.cacheTokens,
    })
    .from(t.activity)
    .where(
      and(
        isNotNull(t.activity.cacheAt),
        ids === null ? undefined : inArray(t.activity.sessionId, [...ids]),
      ),
    )
    .all();
  for (const r of rows) {
    if (r.at === null) continue;
    marks.set(r.sessionId, {
      at: r.at,
      lifetimeMs: r.lifetimeMs ?? DEFAULT_LIFETIME,
      from: (r.from as CacheLifetimeFrom | null) ?? 'default',
      tokens: r.tokens ?? 0,
    });
  }
  const wanted = [...new Set(fresh)];
  if (wanted.length > 0) {
    const files = db
      .select({
        sessionId: t.transcripts.sessionId,
        path: t.transcripts.path,
        byteOffset: t.transcripts.byteOffset,
      })
      .from(t.transcripts)
      .where(and(inArray(t.transcripts.sessionId, wanted), isNull(t.transcripts.agentId)))
      .all();
    for (const file of files) {
      const mark = tailMark(db, file, marks.get(file.sessionId), now);
      if (mark) marks.set(file.sessionId, mark);
    }
  }
  const out = new Map<string, CacheStatus>();
  for (const [id, mark] of marks) {
    const status = cacheStatus(mark);
    if (status) out.set(id, status);
  }
  return out;
}
