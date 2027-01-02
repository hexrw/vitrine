// A session's tool calls as they happen: read from the end of its transcript and of its
// subagents' transcripts as a page asks, for the Activity panel, the "now" line and the browser
// mark (docs/sessions.md, "Activity").
//
// Nothing is stored. Each session asked about keeps, in memory, a cursor per transcript file and
// its newest calls (at most MAX_CALLS): a request reads only the bytes written since the last
// one. The first read of a file starts near its end (MAIN_TAIL, AGENT_TAIL), so a session of
// hundreds of megabytes opens as fast as a small one; what came before is left out (`cut`).
// Sessions nobody asked about for IDLE_MS are let go. Past MAX_SESSIONS the least recently asked
// go too, but never one asked within IN_USE_MS: the now line asks about every live session every
// few seconds, and with more live sessions than the cap each walk let go of the ones it was about
// to ask again, reading every one of them anew from its tails (seconds of work on each walk).
//
// Shapes read (Claude Code 2.1.33x):
//   assistant   message.content blocks {type: tool_use, id, name, input}
//   user        message.content blocks {type: tool_result, tool_use_id, is_error, content}, content
//               a string or blocks of text and {type: image, source: {type: base64, media_type,
//               data}}; toolUseResult {agentId, status: async_launched | teammate_spawned} for an
//               Agent call whose subagent runs on in the background
//   subagents   <session>/subagents/agent-<id>.jsonl beside agent-<id>.meta.json {toolUseId (the
//               Agent call), description, agentType, name, finished}
//   api-request, api-request-blob and other internal lines repeat tool blocks: skipped by type.
// The same lines of the session's own transcript also feed what Claude Code keeps for it (its
// goal, plan, modes, background work, schedules...): src/core/session-state.ts.
import {
  closeSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import type {
  CallAgent,
  SessionAsking,
  SessionCallsResponse,
  SessionCompactionMark,
  SessionNow,
  SessionState,
  ToolCall,
  ToolCallState,
} from '../shared/types.ts';
import { browserStep, snapshotLabels } from './browser-use.ts';
import { claudeDir } from './paths.ts';
import { clip, excerpt, redact } from './redact.ts';
import {
  type AgentWork,
  marksOf,
  replyMeta,
  STATE_HEADS,
  StateReader,
  stateLineKind,
  userLineMatters,
} from './session-state.ts';
import { part } from './timed.ts';
import { toolAction } from './transcript.ts';

/** Bytes read from the end of the session's own transcript the first time. */
export const MAIN_TAIL = 4 << 20;
/** The same for each subagent's transcript. */
export const AGENT_TAIL = 1 << 20;
/** Calls kept per session; older ones are let go. */
export const MAX_CALLS = 300;
/** Subagent transcripts followed per session: the most recently written. */
export const MAX_AGENT_FILES = 24;
const STEP = 8 << 20;
const BUDGET = 32 << 20;
const PEEK = 64 << 10;
const SCAN_MS = 2000;
const IDLE_MS = 5 * 60_000;
const MAX_SESSIONS = 12;
/** A session asked about this recently is in use: the cap never lets it go. */
const IN_USE_MS = 60_000;
const TARGET_CHARS = 600;
const INPUT_CHARS = 3000;
const OUTPUT_CHARS = 2000;
const VALUE_CHARS = 1500;
/** An image is served only as one of these types. */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const time = (v: unknown): number | null => {
  const s = str(v);
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
};

// The cursor: one counter for the process, starting from the clock, so a cursor a page kept from
// before a restart (or from a session read again) is always told to start over.
let counter = Date.now() * 1000;
const next = () => ++counter;

interface FileCursor {
  path: string;
  /** Null for the session's own transcript. */
  agentId: string | null;
  offset: number;
  /** The first line read starts mid-way and is dropped. */
  partial: boolean;
  size: number;
  mtimeMs: number;
  head: string;
  /** The time of the newest line read. */
  lastAt: number | null;
  meta: { mtimeMs: number; finished: boolean } | null;
}

interface Call extends ToolCall {
  /** Where the result line is, for its images. */
  imageLine: { path: string; offset: number; length: number } | null;
  /** An Agent call whose subagent goes on in the background after its result. */
  background: boolean;
  /** That subagent is a teammate (an agent team's member). */
  teammate: boolean;
}

interface AgentInfo extends CallAgent {
  finished: boolean;
}

class SessionCalls {
  readonly base = next();
  seq = this.base;
  readonly calls = new Map<string, Call>();
  readonly files = new Map<string, FileCursor>();
  readonly agents = new Map<string, AgentInfo>();
  /** Element names from the newest page snapshot, by uid or ref. */
  labels = new Map<string, string>();
  cut = false;
  askedAt = Date.now();
  refreshedAt = 0;
  scannedAt = 0;
  live: boolean | null = null;
  /** What Claude Code keeps for the session, and the newest view of it sent. */
  readonly reader = new StateReader();
  stateSeq = 0;
  stateJson = '';
  stateView: SessionState | null = null;
  stateAt = 0;
  /** What the view was made with: the live file's word, and the cursor then. */
  viewLive: boolean | null = null;
  viewSeq = 0;
  waitingFor: string | null = null;
  cwd: string | null = null;

  constructor(
    readonly sessionId: string,
    readonly main: string,
  ) {}

  bump(call: Call): void {
    call.seq = next();
    this.seq = call.seq;
  }
}

// ----------------------------------------------------------------- reading

function headOf(fd: number): string {
  const buffer = Buffer.alloc(64);
  const n = readSync(fd, buffer, 0, 64, 0);
  return buffer.subarray(0, n).toString('hex');
}

function newCursor(path: string, agentId: string | null, tail: number): FileCursor | null {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    const start = Math.max(0, stat.size - tail);
    return {
      path,
      agentId,
      offset: start,
      partial: start > 0,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      head: headOf(fd),
      lastAt: null,
      meta: null,
    };
  } finally {
    closeSync(fd);
  }
}

const HEAD_TYPE = /^\{"type":"([\w-]+)"/;

/** A clipped copy of a tool's input: long strings cut, so a Write of megabytes stays small. */
function clippedInput(value: unknown, depth = 0): unknown {
  if (typeof value === 'string')
    return value.length > VALUE_CHARS ? `${value.slice(0, VALUE_CHARS)}…` : value;
  if (depth > 6) return '…';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => clippedInput(v, depth + 1));
  const o = obj(value);
  if (!o) return value;
  const out: Obj = {};
  for (const [key, v] of Object.entries(o)) out[key] = clippedInput(v, depth + 1);
  return out;
}

function inputText(input: Obj): string {
  let json: string;
  try {
    json = JSON.stringify(clippedInput(input), null, 2) ?? '{}';
  } catch {
    json = '{}';
  }
  return clip(
    redact(json.length > INPUT_CHARS * 2 ? json.slice(0, INPUT_CHARS * 2) : json),
    INPUT_CHARS,
  );
}

function resultText(content: unknown): { text: string; images: number } {
  if (typeof content === 'string') return { text: content, images: 0 };
  const parts: string[] = [];
  let images = 0;
  if (Array.isArray(content)) {
    for (const block of content) {
      const b = obj(block);
      if (b?.type === 'text' && typeof b.text === 'string') parts.push(b.text);
      else if (b?.type === 'image') images++;
    }
  }
  return { text: parts.join('\n'), images };
}

const STOPPED =
  /^(?:The user doesn't want to proceed|Permission to use|\[Request interrupted|\[Tool call interrupted)/;

/** Of those, the ones a person turned down or cut off, or that ended with the session. */
const BY_PERSON =
  /^(?:The user doesn't want to proceed|\[Request interrupted|\[Tool call interrupted)/;

function onAssistant(state: SessionCalls, cursor: FileCursor, rec: Obj): void {
  const content = obj(rec.message)?.content;
  if (!Array.isArray(content)) return;
  const at = time(rec.timestamp);
  const agent =
    cursor.agentId ?? (rec.isSidechain === true ? (str(rec.agentId) ?? 'sidechain') : null);
  for (const block of content) {
    const b = obj(block);
    if (b?.type !== 'tool_use') continue;
    const id = str(b.id);
    const name = str(b.name);
    if (!id || !name || state.calls.has(id)) continue;
    const input = obj(b.input) ?? {};
    const action = toolAction(name, input);
    const note =
      name === 'Bash'
        ? str(input.description)
        : name === 'Agent' || name === 'Task'
          ? str(input.subagent_type)
          : null;
    const call: Call = {
      id,
      name,
      at,
      endAt: null,
      state: 'running',
      target: action ? clip(redact(action.replace(/\s+/g, ' ').trim()), TARGET_CHARS) : null,
      note: note ? clip(redact(note), 200) : null,
      input: inputText(input),
      output: null,
      images: 0,
      agent,
      child: null,
      browser: browserStep(name, input, (uid) => state.labels.get(uid) ?? null),
      seq: 0,
      imageLine: null,
      background: false,
      teammate: false,
    };
    state.calls.set(id, call);
    state.bump(call);
    if (agent === null) state.reader.toolUse(id, name, input, at);
  }
}

function onResult(
  state: SessionCalls,
  cursor: FileCursor,
  rec: Obj,
  offset: number,
  length: number,
): void {
  const content = obj(rec.message)?.content;
  if (!Array.isArray(content)) return;
  for (const block of content) {
    const b = obj(block);
    if (b?.type !== 'tool_result') continue;
    const call = state.calls.get(str(b.tool_use_id) ?? '');
    if (!call) continue;
    const { text, images } = resultText(b.content);
    const done = obj(rec.toolUseResult);
    const stopped = rec.toolDenialKind !== undefined || STOPPED.test(text.trimStart());
    call.state = stopped ? 'stopped' : b.is_error === true ? 'failed' : 'done';
    if (call.agent === null) {
      state.reader.toolResult(call.id, call.name, rec, { text, state: call.state });
    }
    call.endAt = time(rec.timestamp);
    call.output = text.trim() ? excerpt(text, OUTPUT_CHARS, { keepLines: true }) : '';
    call.images = images;
    call.imageLine = images > 0 ? { path: cursor.path, offset, length } : null;
    const child = str(done?.agentId) ?? str(done?.agent_id);
    if (child && (call.name === 'Agent' || call.name === 'Task')) {
      call.child = child;
      const status = str(done?.status);
      call.background = status === 'async_launched' || status === 'teammate_spawned';
      call.teammate = status === 'teammate_spawned';
      const known = state.agents.get(child);
      if (known && !known.parent) known.parent = call.id;
    }
    if (/(?:^|_)(?:take_)?snapshot$/.test(call.name) && text) {
      const labels = new Map<string, string>();
      snapshotLabels(text, labels);
      if (labels.size > 0) state.labels = labels;
    }
    state.bump(call);
  }
}

/** A line too long to read: only whether it closes a call, from its first bytes. */
function onGiantLine(state: SessionCalls, peek: Buffer): void {
  const text = peek.toString('latin1');
  const at = time(/"timestamp":"([^"]{10,40})"/.exec(text)?.[1]);
  for (const m of text.matchAll(/"tool_use_id":"([^"]+)"/g)) {
    const call = state.calls.get(m[1] ?? '');
    if (call?.state !== 'running') continue;
    call.state = 'done';
    call.endAt = at;
    call.output = '';
    state.bump(call);
  }
}

const parse = (line: Buffer): Obj | null => {
  try {
    return obj(JSON.parse(line.toString('utf8')));
  } catch {
    return null;
  }
};

/** A line of the session's own transcript whose type is its first key (permission-mode, ...). */
function onStateHead(state: SessionCalls, head: string, line: Buffer): void {
  if (head === 'file-history-snapshot') {
    if (!line.includes('"isSnapshotUpdate":true')) state.reader.checkpoint();
    return;
  }
  if (!STATE_HEADS.has(head) || line.length > STATE_LINE) return;
  const rec = parse(line);
  if (rec) state.reader.record(rec);
}

/** State lines longer than this are skipped (a queued paste of megabytes, say). */
const STATE_LINE = 1 << 20;
/** Line types read past their first key: calls, and the state's attachments and system lines. */
const LINE_TYPES = new Set(['user', 'assistant', 'attachment', 'system']);

function onLine(state: SessionCalls, cursor: FileCursor, line: Buffer, offset: number): void {
  const start = line.toString('latin1', 0, Math.min(line.length, 1024));
  const head = HEAD_TYPE.exec(start)?.[1];
  const main = cursor.agentId === null;
  if (head && !LINE_TYPES.has(head)) {
    if (main) onStateHead(state, head, line);
    return;
  }
  const at = /"timestamp":"([^"]{10,40})"/.exec(
    line.toString('latin1', 0, Math.min(line.length, 4096)),
  )?.[1];
  if (at) cursor.lastAt = time(at) ?? cursor.lastAt;
  const kind = main ? stateLineKind(start) : null;
  if (kind === 'attachment' || kind === 'system') {
    const rec = line.length <= STATE_LINE ? parse(line) : null;
    if (rec) state.reader.record(rec);
    return;
  }
  if (kind === 'reply') state.reader.reply(replyMeta(line, start));
  const use = line.includes('"type":"tool_use"');
  const result = !use && line.includes('"type":"tool_result"');
  const forState = kind === 'user' && !result && userLineMatters(line);
  if (!use && !result && !forState) return;
  const rec = parse(line);
  if (!rec) return;
  cursor.lastAt = time(rec.timestamp) ?? cursor.lastAt;
  if (rec.type === 'assistant') onAssistant(state, cursor, rec);
  else if (rec.type === 'user') {
    if (result) onResult(state, cursor, rec, offset, line.length);
    if (main) state.reader.record(rec);
  }
}

/** Reads what was written to a file since the last read. False when the file was replaced. */
function readNew(state: SessionCalls, cursor: FileCursor, budget: { left: number }): boolean {
  // Most files stand as they were (an idle session's, a finished subagent's): read to their end
  // already and no longer than then, they are not opened.
  try {
    const { size, mtimeMs } = statSync(cursor.path);
    if (size === cursor.size && size === cursor.offset) {
      cursor.mtimeMs = mtimeMs;
      return true;
    }
  } catch {
    return true; // gone: what was read stays
  }
  let fd: number;
  try {
    fd = openSync(cursor.path, 'r');
  } catch {
    return true; // gone: what was read stays
  }
  try {
    const stat = fstatSync(fd);
    if (stat.size < cursor.offset || (stat.size !== cursor.size && headOf(fd) !== cursor.head)) {
      return false;
    }
    cursor.size = stat.size;
    cursor.mtimeMs = stat.mtimeMs;
    while (cursor.offset < stat.size && budget.left > 0) {
      const length = Math.min(STEP, stat.size - cursor.offset);
      const buffer = Buffer.alloc(length);
      let got = 0;
      while (got < length) {
        const n = readSync(fd, buffer, got, length - got, cursor.offset + got);
        if (n <= 0) break;
        got += n;
      }
      budget.left -= got;
      const chunk = buffer.subarray(0, got);
      let start = 0;
      for (let nl = chunk.indexOf(10); nl >= 0; nl = chunk.indexOf(10, start)) {
        if (cursor.partial) cursor.partial = false;
        else if (nl > start)
          onLine(state, cursor, chunk.subarray(start, nl), cursor.offset + start);
        start = nl + 1;
      }
      if (start > 0) {
        cursor.offset += start;
        continue;
      }
      if (got < STEP) break; // a line still being written: read it once it ends
      // One line longer than a step: a pasted image or a huge output. Glance at it, skip it.
      if (!cursor.partial) onGiantLine(state, chunk.subarray(0, PEEK));
      cursor.partial = true;
      cursor.offset += got;
    }
    return true;
  } finally {
    closeSync(fd);
  }
}

// ---------------------------------------------------------------- subagents

/** The session's subagents' transcripts: <session>/subagents/, and its workflows' agents. */
function agentFiles(
  main: string,
  sessionId: string,
): { path: string; agentId: string; mtimeMs: number }[] {
  const dir = join(dirname(main), sessionId, 'subagents');
  const folders = [dir];
  try {
    for (const run of readdirSync(join(dir, 'workflows')))
      folders.push(join(dir, 'workflows', run));
  } catch {}
  const out: { path: string; agentId: string; mtimeMs: number }[] = [];
  for (const folder of folders) {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const path = join(folder, name);
      try {
        out.push({
          path,
          agentId: basename(name, '.jsonl').replace(/^agent-/, ''),
          mtimeMs: statSync(path).mtimeMs,
        });
      } catch {}
    }
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function readMeta(state: SessionCalls, cursor: FileCursor): void {
  if (!cursor.agentId) return;
  const path = cursor.path.replace(/\.jsonl$/, '.meta.json');
  let mtimeMs: number;
  try {
    mtimeMs = statSync(path).mtimeMs;
  } catch {
    if (!state.agents.has(cursor.agentId)) {
      state.agents.set(cursor.agentId, {
        id: cursor.agentId,
        parent: null,
        description: null,
        type: null,
        finished: false,
      });
    }
    return;
  }
  if (cursor.meta?.mtimeMs === mtimeMs) return;
  let meta: Obj | null = null;
  try {
    const text = readFileSync(path, 'utf8');
    meta = text.length < 1 << 20 ? obj(JSON.parse(text)) : null;
  } catch {
    meta = null;
  }
  const finished = meta?.finished === true;
  cursor.meta = { mtimeMs, finished };
  const known = state.agents.get(cursor.agentId);
  const description = str(meta?.description) ?? str(meta?.name);
  const info: AgentInfo = {
    id: cursor.agentId,
    parent: str(meta?.toolUseId) ?? known?.parent ?? null,
    description: description ? clip(redact(description), 200) : null,
    type: str(meta?.agentType) ?? str(meta?.spawnedAgentType),
    finished,
  };
  if (!info.parent) {
    for (const call of state.calls.values()) {
      if (call.child === cursor.agentId) info.parent = call.id;
    }
  }
  state.agents.set(cursor.agentId, info);
  // Its Agent call's state follows the subagent's end.
  const parent = info.parent ? state.calls.get(info.parent) : undefined;
  if (parent && (known?.finished ?? false) !== finished) state.bump(parent);
}

function scanAgents(state: SessionCalls): void {
  let oldest = Number.POSITIVE_INFINITY;
  if (state.cut) {
    for (const call of state.calls.values()) {
      if (call.agent === null && call.at !== null) oldest = Math.min(oldest, call.at);
    }
  }
  const since = Number.isFinite(oldest) ? oldest : 0;
  const files = agentFiles(state.main, state.sessionId)
    .filter((f) => f.mtimeMs >= since || state.files.has(f.path))
    .slice(0, MAX_AGENT_FILES);
  for (const file of files) {
    if (state.files.has(file.path)) continue;
    const cursor = newCursor(file.path, file.agentId, AGENT_TAIL);
    if (!cursor) continue;
    if (cursor.offset > 0) state.cut = true;
    state.files.set(file.path, cursor);
  }
}

// ------------------------------------------------------------------- the state

const sessions = new Map<string, SessionCalls>();

/** Sessions read from their tails since the process started (or the last forgetCalls). For tests. */
let built = 0;
export const callsBuilt = (): number => built;

function forgetIdle(now: number): void {
  for (const [id, state] of sessions) {
    if (now - state.askedAt > IDLE_MS) sessions.delete(id);
  }
  // The map runs from the least recently asked: once its first is in use, every one is.
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.entries().next().value;
    if (oldest === undefined || now - oldest[1].askedAt < IN_USE_MS) break;
    sessions.delete(oldest[0]);
  }
}

function trim(state: SessionCalls): void {
  if (state.calls.size <= MAX_CALLS) return;
  const ordered = [...state.calls.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  let extra = state.calls.size - MAX_CALLS;
  for (const call of ordered) {
    if (extra <= 0) break;
    if (call.state === 'running') continue;
    state.calls.delete(call.id);
    extra--;
  }
  state.cut = true;
}

function build(sessionId: string, main: string): SessionCalls {
  built++;
  const state = new SessionCalls(sessionId, main);
  const cursor = newCursor(main, null, MAIN_TAIL);
  if (cursor) {
    state.cut = cursor.offset > 0;
    state.files.set(main, cursor);
  }
  return state;
}

/** Brings a session's calls up to date with its files (at most every `minMs`). */
function refresh(state: SessionCalls, now: number, minMs: number): SessionCalls {
  if (now - state.refreshedAt < minMs) return state;
  state.refreshedAt = now;
  const budget = { left: BUDGET };
  const main = state.files.get(state.main);
  if (main && !readNew(state, main, budget)) {
    const fresh = build(state.sessionId, state.main);
    sessions.set(state.sessionId, fresh);
    return refresh(fresh, now, 0);
  }
  if (now - state.scannedAt >= SCAN_MS) {
    state.scannedAt = now;
    part('subagents looked for', () => scanAgents(state));
  }
  for (const cursor of state.files.values()) {
    if (cursor.agentId === null) continue;
    readMeta(state, cursor);
    if (!readNew(state, cursor, budget)) {
      // A subagent's file replaced: follow it from its end again.
      const again = newCursor(cursor.path, cursor.agentId, AGENT_TAIL);
      if (again) state.files.set(cursor.path, again);
    }
  }
  trim(state);
  return state;
}

/** The session's state, made or brought up to date; null without a transcript. */
function stateOf(
  sessionId: string,
  locate: () => string | null,
  minMs: number,
): SessionCalls | null {
  // The reader's own clock (not the answer's `now`, which tests set).
  const now = Date.now();
  forgetIdle(now);
  let state = sessions.get(sessionId);
  if (!state) {
    const main = locate();
    if (!main) return null;
    state = build(sessionId, main);
  }
  // Most recently asked last, so the oldest is let go first.
  sessions.delete(sessionId);
  sessions.set(sessionId, state);
  state.askedAt = now;
  const held = state;
  return part('new lines', () => refresh(held, now, minMs));
}

// ---------------------------------------------------------------- answering

/** A call's state as of now (a subagent still at work, a session ended), and when it ended. */
function endOf(
  state: SessionCalls,
  call: Call,
  live: boolean,
): { state: ToolCallState; endAt: number | null } {
  let callState: ToolCallState = call.state;
  let endAt = call.endAt;
  if (call.background && call.child && call.state === 'done') {
    const agent = state.agents.get(call.child);
    const cursor = [...state.files.values()].find((f) => f.agentId === call.child);
    if (agent && !agent.finished && live) {
      callState = 'running';
      endAt = null;
    } else if (agent?.finished) {
      endAt = cursor?.lastAt ?? endAt;
    }
  }
  if (callState === 'running' && !live) callState = 'stopped';
  return { state: callState, endAt };
}

/** A call as the page gets it, with its state as of now. */
function shown(state: SessionCalls, call: Call, live: boolean): ToolCall {
  const { imageLine: _line, background: _background, ...rest } = call;
  return { ...rest, ...endOf(state, call, live) };
}

export interface CallsOptions {
  /** The session's transcript; called only when the session is not held yet. */
  locate: () => string | null;
  /** Claude Code runs the session now. */
  live: boolean;
  /** What its live session file says it waits on, and its folder. */
  waitingFor?: string | null;
  cwd?: string | null;
  now?: number;
}

/** The view of the state is made again at least this often, for what changes with time alone. */
const STATE_MS = 10_000;

/** The session's subagents and teammates that went on in the background, as the state lists them. */
function agentWork(state: SessionCalls, live: boolean): AgentWork[] {
  const out: AgentWork[] = [];
  for (const call of state.calls.values()) {
    if (!call.background || call.agent !== null) continue;
    const view = shown(state, call, live);
    const info = call.child ? state.agents.get(call.child) : undefined;
    out.push({
      id: call.id,
      kind: call.teammate ? 'teammate' : 'subagent',
      label: info?.description ?? call.target ?? call.name,
      running: view.state === 'running',
      startedAt: call.at,
      endedAt: view.endAt,
    });
  }
  return out;
}

/**
 * What Claude Code keeps for the session, made again only when a line read may have changed it,
 * a call changed, the live file says something else, or a while passed; the cursor moves only
 * when the view says something new.
 */
function stateView(
  state: SessionCalls,
  live: boolean,
  waitingFor: string | null,
  cwd: string | null,
): SessionState {
  const now = Date.now();
  const same =
    state.stateView !== null &&
    !state.reader.dirty &&
    state.viewLive === live &&
    state.waitingFor === waitingFor &&
    state.cwd === cwd &&
    state.viewSeq === state.seq &&
    now - state.stateAt < STATE_MS;
  if (same && state.stateView) return state.stateView;
  state.viewLive = live;
  state.waitingFor = waitingFor;
  state.cwd = cwd;
  const view = state.reader.view({
    live,
    waitingFor,
    cwd,
    agents: agentWork(state, live),
    toolNames: [...state.calls.values()].map((c) => c.name),
    now,
  });
  state.stateAt = now;
  const json = JSON.stringify(view);
  if (json !== state.stateJson) {
    state.stateJson = json;
    state.stateSeq = next();
    state.seq = state.stateSeq;
  }
  state.viewSeq = state.seq;
  state.stateView = view;
  return view;
}

/** The calls new or changed after `after`; every call kept when `after` is not this state's. */
export function sessionCalls(
  sessionId: string,
  after: number,
  { locate, live, waitingFor = null, cwd = null, now = Date.now() }: CallsOptions,
): SessionCallsResponse {
  const state = stateOf(sessionId, locate, 0);
  if (!state) {
    return {
      sessionId,
      seq: 0,
      now,
      live,
      reset: true,
      cut: false,
      calls: [],
      agents: [],
      missing: true,
    };
  }
  if (state.live !== null && state.live !== live) {
    // Calls still running stop with the session (or run again with it).
    for (const call of state.calls.values()) {
      if (call.state === 'running' || call.background) state.bump(call);
    }
  }
  state.live = live;
  const view = stateView(state, live, waitingFor, cwd);
  const reset = !(after >= state.base && after <= state.seq);
  const calls = [...state.calls.values()]
    .filter((c) => reset || c.seq > after)
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
    .map((c) => shown(state, c, live));
  const agents: CallAgent[] = [...state.agents.values()].map(({ finished: _f, ...a }) => a);
  return {
    sessionId,
    seq: state.seq,
    now,
    live,
    reset,
    cut: state.cut,
    calls,
    agents,
    missing: false,
    ...(reset || state.stateSeq > after ? { state: view } : {}),
  };
}

/**
 * The question dialog a live session waits on: its newest AskUserQuestion call without a result,
 * as the state reads it (SessionState.asking); null when there is none.
 */
export function sessionAsking(
  sessionId: string,
  locate: () => string | null,
  live: { waitingFor?: string | null; cwd?: string | null } = {},
): SessionAsking | null {
  const state = stateOf(sessionId, locate, 700);
  if (!state) return null;
  return stateView(state, true, live.waitingFor ?? null, live.cwd ?? null).asking ?? null;
}

/** The compactions its transcript records, oldest first (the state's `context.history`). */
export function sessionCompactions(
  sessionId: string,
  locate: () => string | null,
): SessionCompactionMark[] {
  return stateOf(sessionId, locate, 700)?.reader.compactionHistory() ?? [];
}

/** How much a live session has running in the background or scheduled: what an idle one waits for. */
export function sessionAhead(
  sessionId: string,
  locate: () => string | null,
  live: { waitingFor?: string | null; cwd?: string | null } = {},
): number {
  const state = stateOf(sessionId, locate, 700);
  if (!state) return 0;
  const marks = marksOf(stateView(state, true, live.waitingFor ?? null, live.cwd ?? null));
  return marks.background + marks.scheduled;
}

/** What a live session does now (see SessionNow), and the marks its row shows. */
export function sessionNow(
  sessionId: string,
  locate: () => string | null,
  live: { waitingFor?: string | null; cwd?: string | null } = {},
): SessionNow | null {
  const state = stateOf(sessionId, locate, 700);
  if (!state) return null;
  const marks = marksOf(stateView(state, true, live.waitingFor ?? null, live.cwd ?? null));
  let running: Call | null = null;
  let newest: Call | null = null;
  let browserAt: number | null = null;
  let browserRunning = false;
  for (const call of state.calls.values()) {
    const view = endOf(state, call, true);
    if (call.agent === null) {
      if ((call.at ?? 0) >= (newest?.at ?? 0)) newest = call;
      if (view.state === 'running' && (call.at ?? 0) >= (running?.at ?? 0)) running = call;
    }
    if (call.browser) {
      const at = view.endAt ?? call.at;
      if (at !== null && (browserAt === null || at > browserAt)) browserAt = at;
      if (view.state === 'running') browserRunning = true;
    }
  }
  const pick = running ?? newest;
  const view = pick ? endOf(state, pick, true) : null;
  return {
    call:
      pick && view
        ? {
            name: pick.name,
            target: pick.target,
            state: view.state,
            at: pick.at,
            endAt: view.endAt,
            browser: pick.browser !== null,
          }
        : null,
    browserAt,
    browserRunning,
    marks,
  };
}

/** What a session did and what still runs for it, for the clock that has it go on by itself. */
export interface SessionDoings {
  /** Its own calls, oldest first, as far back as the reader keeps them. */
  calls: {
    name: string;
    target: string | null;
    at: number | null;
    failed: boolean;
    /** A hook or a rule refused it; not the person at a prompt. */
    refused?: boolean;
  }[];
  background: SessionState['background'];
  /** Claude Code's own goal is active. */
  goal: boolean;
  /** The permission mode it is in, as the transcript last said. */
  mode: string | null;
  /** When a prompt it scheduled in Claude Code comes next. */
  nextAt: number | null;
}

export function sessionDoings(
  sessionId: string,
  locate: () => string | null,
  live: { running: boolean; waitingFor?: string | null; cwd?: string | null },
): SessionDoings | null {
  const state = stateOf(sessionId, locate, 700);
  if (!state) return null;
  const view = stateView(state, live.running, live.waitingFor ?? null, live.cwd ?? null);
  const marks = marksOf(view);
  return {
    calls: [...state.calls.values()]
      .filter((c) => c.agent === null)
      .map((c) => {
        const end = endOf(state, c, live.running);
        return {
          name: c.name,
          target: c.target,
          at: c.at,
          failed: end.state === 'failed',
          refused: end.state === 'stopped' && !BY_PERSON.test(c.output?.trimStart() ?? ''),
        };
      })
      .sort((a, b) => (a.at ?? 0) - (b.at ?? 0)),
    background: view.background,
    goal: marks.goal !== null,
    mode: view.modes.permission,
    nextAt: marks.nextAt,
  };
}

export class CallImageError extends Error {}

/**
 * The n-th image a call's result holds, read again from the transcript line the reader noted for
 * it. The path is never the request's: it is the session's own transcript file, checked to be
 * under Claude Code's projects folder once its links are resolved.
 */
export function callImage(
  sessionId: string,
  callId: string,
  n: number,
  locate: () => string | null,
): { type: string; bytes: Buffer } {
  const state = stateOf(sessionId, locate, 0);
  const call = state?.calls.get(callId);
  const line = call?.imageLine;
  if (!call || !line || n < 0 || n >= call.images) throw new CallImageError('no such image');
  let real: string;
  let root: string;
  try {
    real = realpathSync(line.path);
    root = realpathSync(join(claudeDir(), 'projects'));
  } catch {
    throw new CallImageError('no such image');
  }
  if (!real.startsWith(root + sep) || !real.endsWith('.jsonl'))
    throw new CallImageError('no such image');
  const fd = openSync(real, 'r');
  let rec: Obj | null;
  try {
    const buffer = Buffer.alloc(line.length);
    let got = 0;
    while (got < line.length) {
      const read = readSync(fd, buffer, got, line.length - got, line.offset + got);
      if (read <= 0) break;
      got += read;
    }
    rec = obj(JSON.parse(buffer.subarray(0, got).toString('utf8')));
  } catch {
    throw new CallImageError('no such image');
  } finally {
    closeSync(fd);
  }
  const content = obj(rec?.message)?.content;
  const block = Array.isArray(content)
    ? content.map(obj).find((b) => b?.type === 'tool_result' && b.tool_use_id === callId)
    : undefined;
  const inner = block?.content;
  const images = Array.isArray(inner) ? inner.map(obj).filter((b) => b?.type === 'image') : [];
  const source = obj(images[n]?.source);
  const type = str(source?.media_type) ?? '';
  const data = str(source?.data);
  if (source?.type !== 'base64' || !data || !IMAGE_TYPES.has(type)) {
    throw new CallImageError('no such image');
  }
  return { type, bytes: Buffer.from(data, 'base64') };
}

/** Forgets every session (tests). */
export function forgetCalls(): void {
  sessions.clear();
  built = 0;
}
