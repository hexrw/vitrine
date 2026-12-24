// What a working session has spent beyond what the indexer has read: the replies in the unread end
// of its transcript and its subagents' transcripts, read the way cache.ts brings a prompt cache up
// to date. Each file is followed from where the indexer stopped, at most its last TAIL_BYTES, and
// only bytes written since the last call are read; nothing is stored. A reply whose first lines the
// indexer already counted (the transcript's carried `usage`) counts only what it added since.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { and, inArray } from 'drizzle-orm';
import type { Db } from './db.ts';
import { rateOf } from './prices.ts';
import * as t from './schema.ts';
import { addRow, type Counters, noSpendTotals } from './spend.ts';

/** Bytes read from the end of a file at most: what was written in the last few seconds to minutes. */
export const TAIL_BYTES = 4 << 20;
/** Files followed at once; the least recently asked go first. */
const KEPT_FILES = 200;
const CHUNK = 1 << 20;

export interface TailRow extends Counters {
  sessionId: string;
  /** '' for the session's own transcript. */
  agentId: string;
  model: string;
  rate: string;
}

interface Followed {
  /** The indexer's offset this follow started from; a new one starts over. */
  base: number;
  offset: number;
  inLine: boolean;
  size: number;
  mtimeMs: number;
  /** Per reply id, what has been counted of it (input, output, read, 5m, 1h, searches). */
  counted: Map<string, number[]>;
  rows: Map<string, TailRow>;
  /** Only the lines that hold this. */
  only?: string;
}

const followed = new Map<string, Followed>();

/** Forgets every followed file (tests). */
export function forgetTails(): void {
  followed.clear();
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** The reply the indexer was counting when it stopped, from the transcript's carried state. */
function carried(state: string | null): { id: string; counted: number[] } | null {
  if (!state) return null;
  try {
    const usage = obj(obj(JSON.parse(state))?.usage);
    const id = usage?.id;
    const counted = usage?.counted;
    if (typeof id !== 'string' || !Array.isArray(counted)) return null;
    // [input, output, read, writes, 5m, 1h, searches] as the extractor carries it.
    const c = counted.map(n);
    return { id, counted: [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, c[4] ?? 0, c[5] ?? 0, c[6] ?? 0] };
  } catch {
    return null;
  }
}

function addLine(f: Followed, line: Buffer, sessionId: string, agentId: string): void {
  // Most lines are not replies: skip them unparsed.
  if (line.indexOf('"assistant"') < 0 || line.indexOf('"usage"') < 0) return;
  if (f.only && line.indexOf(f.only) < 0) return;
  let rec: Obj | null;
  try {
    rec = obj(JSON.parse(line.toString('utf8')));
  } catch {
    return;
  }
  if (rec?.type !== 'assistant') return;
  const message = obj(rec.message);
  const model = typeof message?.model === 'string' ? message.model : null;
  const u = obj(message?.usage);
  if (!model || model.startsWith('<') || !u) return;
  const id = typeof message?.id === 'string' ? message.id : `line:${f.offset}`;
  const split = obj(u.cache_creation);
  const writes = n(u.cache_creation_input_tokens);
  const w1h = n(split?.ephemeral_1h_input_tokens);
  const w5m = split ? n(split.ephemeral_5m_input_tokens) : Math.max(0, writes - w1h);
  const now = [
    n(u.input_tokens),
    n(u.output_tokens),
    n(u.cache_read_input_tokens),
    w5m,
    w1h,
    n(obj(u.server_tool_use)?.web_search_requests),
  ];
  const before = f.counted.get(id);
  const add = now.map((v, i) => Math.max(0, v - (before?.[i] ?? 0)));
  f.counted.set(
    id,
    now.map((v, i) => Math.max(v, before?.[i] ?? 0)),
  );
  if (f.counted.size > 2000) f.counted.delete(f.counted.keys().next().value as string);
  const rate = rateOf(model, {
    input: now[0] ?? 0,
    cacheRead: now[2] ?? 0,
    cacheWrite: writes,
    speed: u.speed === 'fast' ? 'fast' : undefined,
    geo: u.inference_geo === 'us' ? 'us' : undefined,
  });
  const key = `${model}\0${rate}`;
  let row = f.rows.get(key);
  if (!row) {
    row = {
      sessionId,
      agentId,
      model,
      rate,
      replies: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      cacheRewrite: 0,
      webSearch: 0,
      toolCalls: 0,
      workMs: 0,
    };
    f.rows.set(key, row);
  }
  if (!before) row.replies++;
  row.input += add[0] ?? 0;
  row.output += add[1] ?? 0;
  row.cacheRead += add[2] ?? 0;
  row.cacheWrite5m += add[3] ?? 0;
  row.cacheWrite1h += add[4] ?? 0;
  row.webSearch += add[5] ?? 0;
}

/** Reads whole lines from `f.offset` to `end`; an unfinished last line waits for the next call. */
function readOn(path: string, f: Followed, end: number, sessionId: string, agentId: string): void {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return;
  }
  const buffer = Buffer.allocUnsafe(Math.min(CHUNK, Math.max(1, end - f.offset)));
  let pos = f.offset;
  let parts: Buffer[] = [];
  try {
    while (pos < end) {
      const got = readSync(fd, buffer, 0, Math.min(buffer.length, end - pos), pos);
      if (got <= 0) break;
      const view = buffer.subarray(0, got);
      let start = 0;
      for (let nl = view.indexOf(10); nl >= 0; nl = view.indexOf(10, start)) {
        const piece = view.subarray(start, nl);
        const line = parts.length > 0 ? Buffer.concat([...parts, piece]) : piece;
        parts = [];
        start = nl + 1;
        f.offset = pos + start;
        if (f.inLine) f.inLine = false;
        else if (line.length > 0) addLine(f, line, sessionId, agentId);
      }
      if (start < got) parts.push(Buffer.from(view.subarray(start, got)));
      pos += got;
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * What the replies a branch copied from its original count for at list price: its transcript holds
 * them with their usage, so its history counts them as the branch's own once it is read. The Agent
 * SDK's copy names the original on each of those lines (`forkedFrom`); what the branch says itself
 * has none. The whole file is read, once, by whoever needs a baseline for the branch's spend.
 */
export function copiedSpendUsd(path: string): number {
  const f: Followed = {
    base: 0,
    offset: 0,
    inLine: false,
    size: -1,
    mtimeMs: -1,
    counted: new Map(),
    rows: new Map(),
    only: '"forkedFrom"',
  };
  readOn(path, f, statSync(path).size, '', '');
  const total = noSpendTotals();
  for (const row of f.rows.values()) addRow(total, row);
  return total.cost;
}

/**
 * The spending in the unread ends of these sessions' transcripts (their own and their
 * subagents'), by session, subagent, model and rate. Files untouched for `freshMs` are left out.
 */
export function freshSpend(
  db: Db,
  sessionIds: readonly string[],
  now = Date.now(),
  freshMs = 2 * 3_600_000,
): TailRow[] {
  if (sessionIds.length === 0) return [];
  const files = db
    .select({
      path: t.transcripts.path,
      sessionId: t.transcripts.sessionId,
      agentId: t.transcripts.agentId,
      byteOffset: t.transcripts.byteOffset,
      state: t.transcripts.state,
    })
    .from(t.transcripts)
    .where(and(inArray(t.transcripts.sessionId, [...sessionIds])))
    .all();
  const out: TailRow[] = [];
  for (const file of files) {
    let size: number;
    let mtimeMs: number;
    try {
      ({ size, mtimeMs } = statSync(file.path));
    } catch {
      followed.delete(file.path);
      continue;
    }
    if (size <= file.byteOffset || mtimeMs < now - freshMs) {
      followed.delete(file.path);
      continue;
    }
    let f = followed.get(file.path);
    if (!f || f.base !== file.byteOffset || f.offset > size || size - f.offset > TAIL_BYTES) {
      const start = Math.max(file.byteOffset, size - TAIL_BYTES);
      const prior = start === file.byteOffset ? carried(file.state) : null;
      f = {
        base: file.byteOffset,
        offset: start,
        inLine: start !== file.byteOffset,
        size: -1,
        mtimeMs: -1,
        counted: new Map(prior ? [[prior.id, prior.counted]] : []),
        rows: new Map(),
      };
    }
    if (f.size !== size || f.mtimeMs !== mtimeMs) {
      readOn(file.path, f, size, file.sessionId, file.agentId ?? '');
      f.size = size;
      f.mtimeMs = mtimeMs;
    }
    followed.delete(file.path);
    followed.set(file.path, f);
    if (followed.size > KEPT_FILES) {
      const oldest = followed.keys().next().value;
      if (oldest !== undefined) followed.delete(oldest);
    }
    out.push(...f.rows.values());
  }
  return out;
}
