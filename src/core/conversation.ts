// A session's conversation as a chat, read from its transcript as a page asks (docs/chat.md): the
// owner's prompts, Claude's text, tool calls with their results, compactions, /clear, mode and
// model changes. The same reading the board uses (transcript.ts's lineOf), drawn per item.
//
// Nothing is stored. Each session asked about keeps, in memory, a cursor on its transcript and
// its newest items (at most MAX_ITEMS, about MAX_BYTES): a request reads only what was written
// since the last one. The first read starts near the file's end, far enough back for MIN_ITEMS
// (within BUDGET bytes), so a transcript of hundreds of megabytes opens as fast as a small one;
// older items come a page at a time, read back from a byte position and not kept (`before`).
// Sessions nobody asked about for IDLE_MS are let go, and at most MAX_SESSIONS are kept.
//
// Lines read (Claude Code 2.1.34x): user and assistant lines, attachments of queued prompts, system
// compact_boundary lines (all through lineOf), `permission-mode` lines; the result's toolUseResult
// for an edit's structuredPatch, a subagent's agentId, the answers to questions. A subagent's
// items come from its own transcript (<session>/subagents/agent-<id>.jsonl), found by its Agent
// call's id in the meta file beside it. Lines longer than CHUNK are glanced at, never parsed.
//
// The conversation shown is the live path (live-path.ts): what Claude Code's own rewind left behind
// stays in the transcript, and one note says how many messages it was where they were.
import {
  closeSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { withoutPasteMarks } from '../shared/chat.ts';
import type {
  AskedQuestion,
  ChatCallItem,
  ChatFound,
  ChatItem,
  ChatNoteItem,
  ChatRequestEdit,
  ChatResultItem,
  ChatTodo,
  ChatTool,
  ConversationFindResponse,
  ConversationResponse,
  ToolCallState,
} from '../shared/types.ts';
import { type DiffRow, lineDiff } from './line-diff.ts';
import { copiedLine } from './lineage.ts';
import { LivePath, type PathLine, pathLine, type Rewound } from './live-path.ts';
import { claudeDir } from './paths.ts';
import { clip, redact } from './redact.ts';
import {
  isFiller,
  lineOf,
  questionsOf,
  type TranscriptRecord,
  time,
  todosOf,
  toolAction,
} from './transcript.ts';

type ResultRecord = Extract<TranscriptRecord, { kind: 'result' }>;

/** The first read reaches back at least this far... */
export const TAIL = 512 << 10;
/** ...and further, in STEP pieces, until about this many items (within BUDGET bytes). */
export const MIN_ITEMS = 40;
/** An older page: about this many items. */
export const PAGE_ITEMS = 60;
const STEP = 512 << 10;
export const BUDGET = 16 << 20;
/** Lines longer than this are glanced at (their first PEEK bytes), not parsed. */
const CHUNK = 8 << 20;
const PEEK = 64 << 10;
/** Results of an older page's calls are looked for this far after it. */
const FORWARD = 2 << 20;
/** Items kept per session (the oldest go first, the page pages them in again). */
export const MAX_ITEMS = 600;
const MAX_BYTES = 6 << 20;
/** How far back the live path is followed at once, and the line it goes on from looked for. */
const LOOK = 32 << 20;
const MAX_ORPHANS = 50;
const MAX_SESSIONS = 8;
const IDLE_MS = 5 * 60_000;

const TEXT_CHARS = 40_000;
const PROMPT_CHARS = 20_000;
/** The most of what a prompt hook added that a context note carries. */
const CONTEXT_CHARS = 8000;
const TARGET_CHARS = 2000;
const NOTE_CHARS = 300;
const BODY_CHARS = 12_000;
const PLAN_CHARS = 20_000;
const INPUT_CHARS = 3000;
const OUTPUT_CHARS = 6000;
const DIFF_LINES = 400;
/** Lines of the change a permission card asks about. */
const ASKED_LINES = 4000;
const TODO_ITEMS = 60;
const ASK = { question: 500, label: 120, description: 300 };
/** An image is served only as one of these types. */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// The cursor: one counter for the process, starting from the clock, so a cursor a page kept from
// before a restart (or from a session read again) is always told to start over.
let counter = Date.now() * 1000;
const next = () => ++counter;

// ------------------------------------------------------------------ the file

function readAt(fd: number, buffer: Buffer, position: number): number {
  let got = 0;
  while (got < buffer.length) {
    const n = readSync(fd, buffer, got, buffer.length - got, position + got);
    if (n <= 0) break;
    got += n;
  }
  return got;
}

/** Where the line holding byte `at` starts; `at` itself when no line start is found close by. */
function lineStart(fd: number, at: number): { start: number; partial: boolean } {
  if (at <= 0) return { start: 0, partial: false };
  let end = at;
  while (end > 0 && at - end < CHUNK * 2) {
    const from = Math.max(0, end - PEEK);
    const buffer = Buffer.alloc(end - from);
    const got = readAt(fd, buffer, from);
    const nl = buffer.subarray(0, got).lastIndexOf(10);
    if (nl >= 0) return { start: from + nl + 1, partial: false };
    end = from;
  }
  return end === 0 ? { start: 0, partial: false } : { start: at, partial: true };
}

/**
 * Where to start reading so that [start, end) holds about `want` items: back in STEP pieces,
 * counting the lines that are not Claude Code's bookkeeping (those start with {"type":).
 */
function startFor(fd: number, end: number, want: number, least: number): number {
  let start = Math.max(0, end - least);
  let found = 0;
  const count = (from: number, to: number) => {
    const buffer = Buffer.alloc(to - from);
    const got = readAt(fd, buffer, from);
    const text = buffer.subarray(0, got);
    let n = 0;
    for (let nl = text.indexOf(10); nl >= 0; nl = text.indexOf(10, nl + 1)) {
      if (text[nl + 1] === 0x7b && text[nl + 2] === 0x22 && text[nl + 3] !== 0x74) n++;
    }
    return n;
  };
  if (start < end) found = count(start, end);
  while (start > 0 && found < want * 3 && end - start < BUDGET) {
    const from = Math.max(0, start - STEP);
    found += count(from, start);
    start = from;
  }
  return start;
}

interface Scan {
  offset: number;
  /** Inside a line too long to read: skip to its end. */
  skipping: boolean;
}

/**
 * Reads the whole lines in [scan.offset, to): each goes to `visit`, a line longer than CHUNK only
 * as its first PEEK bytes (giant). An unfinished last line is left for the next read.
 */
function scanLines(
  fd: number,
  scan: Scan,
  to: number,
  visit: (line: Buffer, offset: number, giant: boolean) => void,
  /** A last line that does not end before `to` is glanced at (a look ahead), not left for later. */
  glanceLast = false,
): void {
  while (scan.offset < to) {
    const length = Math.min(CHUNK, to - scan.offset);
    const buffer = Buffer.alloc(length);
    const got = readAt(fd, buffer, scan.offset);
    const chunk = buffer.subarray(0, got);
    let start = 0;
    for (let nl = chunk.indexOf(10); nl >= 0; nl = chunk.indexOf(10, start)) {
      if (scan.skipping) scan.skipping = false;
      else if (nl > start) visit(chunk.subarray(start, nl), scan.offset + start, false);
      start = nl + 1;
    }
    if (start > 0) {
      scan.offset += start;
      continue;
    }
    if (got < CHUNK) {
      // A line still being written: read it once it ends. Looking ahead: glance at it.
      if (glanceLast && !scan.skipping && got > 0)
        visit(chunk.subarray(0, PEEK), scan.offset, true);
      break;
    }
    if (!scan.skipping) visit(chunk.subarray(0, PEEK), scan.offset, true);
    scan.skipping = true;
    scan.offset += got;
  }
}

/**
 * The file's first bytes (up to 512, as many as there were at the first read): a file written
 * anew starts with other ones, its first line's uuid among them.
 */
function headOf(fd: number, length = 512): string {
  const buffer = Buffer.alloc(length);
  return buffer.subarray(0, readAt(fd, buffer, 0)).toString('hex');
}

// ----------------------------------------------------------------- the items

const TOOLS: Record<string, ChatTool> = {
  Bash: 'bash',
  BashOutput: 'bash',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Write: 'write',
  Read: 'read',
  Grep: 'search',
  Glob: 'search',
  WebFetch: 'fetch',
  WebSearch: 'fetch',
  Agent: 'agent',
  Task: 'agent',
  TodoWrite: 'tasks',
  TaskCreate: 'tasks',
  TaskUpdate: 'tasks',
  TaskList: 'tasks',
  ExitPlanMode: 'plan',
  AskUserQuestion: 'question',
};

const toolOf = (name: string): ChatTool => TOOLS[name] ?? 'other';

const linesIn = (text: string) => (text === '' ? 0 : text.split('\n').length);

/** Long output keeps its start and its end, lines whole, redacted. */
function outputOf(text: string): string {
  const body = text.replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n');
  if (body.length <= OUTPUT_CHARS) return redact(body);
  const head = body.slice(0, OUTPUT_CHARS / 3);
  const tail = body.slice(-(OUTPUT_CHARS * 2) / 3);
  const cutHead = head.slice(0, Math.max(head.lastIndexOf('\n'), 0) || head.length);
  const nl = tail.indexOf('\n');
  const cutTail = nl >= 0 && nl < 200 ? tail.slice(nl + 1) : tail;
  return redact(`${cutHead}\n…\n${cutTail}`);
}

/** The text of a result's content (a string, or text blocks), and its images. */
function contentOf(content: unknown): { text: string; images: number } {
  if (typeof content === 'string') return { text: content, images: 0 };
  const parts: string[] = [];
  let images = 0;
  for (const block of arr(content)) {
    const b = obj(block);
    if (b?.type === 'text' && typeof b.text === 'string') parts.push(b.text);
    else if (b?.type === 'image') images++;
  }
  return { text: parts.join('\n'), images };
}

/** A path as the session sees it: relative to its folder when inside it. */
function shownPath(path: string, cwd: string | null): string {
  if (!cwd || !isAbsolute(path)) return path;
  const rel = relative(cwd, path);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : path;
}

interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

/** A unified diff of one file's hunks, at most DIFF_LINES lines, redacted. */
function diffText(path: string, hunks: Hunk[]): { diff: string; added: number; removed: number } {
  const out = [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`];
  let added = 0;
  let removed = 0;
  let shown = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith('+')) added++;
      else if (line.startsWith('-')) removed++;
    }
    if (shown >= DIFF_LINES) continue;
    out.push(`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`);
    for (const line of hunk.lines.slice(0, DIFF_LINES - shown)) out.push(redact(line));
    shown += hunk.lines.length;
  }
  return { diff: out.join('\n'), added, removed };
}

const hunksOf = (patch: unknown): Hunk[] =>
  arr(patch).flatMap((h) => {
    const o = obj(h);
    const lines = arr(o?.lines).filter((l): l is string => typeof l === 'string');
    const [oldStart, oldLines, newStart, newLines] = [
      num(o?.oldStart),
      num(o?.oldLines),
      num(o?.newStart),
      num(o?.newLines),
    ];
    if (oldStart === null || oldLines === null || newStart === null || newLines === null) return [];
    return [{ oldStart, oldLines, newStart, newLines, lines }];
  });

/** An edit before its result: the old and new strings as one hunk without line numbers. */
function plainHunks(edits: { old: string; new: string }[]): Hunk[] {
  return edits.map((e) => {
    const old = e.old === '' ? [] : e.old.split('\n');
    const now = e.new === '' ? [] : e.new.split('\n');
    return {
      oldStart: 1,
      oldLines: old.length,
      newStart: 1,
      newLines: now.length,
      lines: [...old.map((l) => `-${l}`), ...now.map((l) => `+${l}`)],
    };
  });
}

/** The lines of a text in an edit; none for an empty one. */
const linesOf = (text: string): string[] => (text === '' ? [] : text.split('\n'));

/**
 * The start of a text in lines, redacted: enough of it for `max` characters of a card. A little
 * more than is shown is redacted, so a secret cut at the edge is still caught. `cut`: the text goes
 * on; `joined`: the redaction made one line of several.
 */
function shownLines(text: string, max: number): { lines: string[]; cut: boolean; joined: boolean } {
  const head = text.slice(0, Math.max(max, 0) * 2);
  const lines = linesOf(redact(head));
  return { lines, cut: head.length < text.length, joined: lines.length !== linesOf(head).length };
}

/**
 * What a call to Edit, MultiEdit or Write asks to change, for the card that asks the owner
 * (ChatRequest.edit), and `rest`: the input the diff does not say. Lines an edit leaves as they are
 * stand in the diff as such. `max`: characters of the diff's lines; `cut`: it holds only the start.
 * Null for another tool, and for an input that is not what
 * the tool takes, which its card then shows as it is.
 */
export function askedEdit(
  tool: string,
  input: Obj,
  max: number,
): { edit: ChatRequestEdit; cut: boolean; rest: Obj } | null {
  const text = (value: unknown): value is string => typeof value === 'string';
  const rest = { ...input };
  let edits: { old: string; new: string }[];
  let all = false;
  if (tool === 'Write') {
    const content = input.content;
    if (!text(content)) return null;
    // A file's last line ends: that is no line of its own.
    edits = [{ old: '', new: content.replace(/\n$/, '') }];
    delete rest.content;
  } else if (tool === 'Edit' || tool === 'MultiEdit') {
    const asked = tool === 'Edit' ? [input] : arr(input.edits).map((e) => obj(e) ?? {});
    if (!asked.every((e) => text(e.old_string) && text(e.new_string))) return null;
    edits = asked.map((e) => ({ old: str(e.old_string) ?? '', new: str(e.new_string) ?? '' }));
    all = asked.some((e) => e.replace_all === true || e.replace_all === 'true');
    for (const key of tool === 'Edit' ? ['old_string', 'new_string', 'replace_all'] : ['edits']) {
      delete rest[key];
    }
  } else return null;

  const path = (str(input.file_path) ?? 'file').replace(/[\r\n]+/g, ' ');
  const out = [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`];
  let [added, removed, left, lines, cut] = [0, 0, max, ASKED_LINES, false];
  // One after the other: two that began at the same line would be drawn over each other.
  let [oldAt, newAt] = [1, 1];
  /** A side of a hunk's line; with no lines it names the one before, as git does. */
  const side = (at: number, count: number) => `${count === 0 ? at - 1 : at},${count}`;
  for (const edit of edits) {
    // Told apart as they are, so that a changed secret counts as changed; shown redacted.
    const [old, now] = [shownLines(edit.old, left), shownLines(edit.new, left)];
    let rows = lineDiff(linesOf(edit.old), linesOf(edit.new));
    if (rows.every((row) => row.sign === ' ')) continue;
    if (old.joined || now.joined) {
      // A secret over several lines is one now: no line has its place any more, so all go and come.

      rows = [
        ...old.lines.map((_, at): DiffRow => ({ sign: '-', at })),
        ...now.lines.map((_, at): DiffRow => ({ sign: '+', at })),
      ];
      removed += linesOf(edit.old).length;
      added += linesOf(edit.new).length;
    } else {
      removed += rows.filter((row) => row.sign === '-').length;
      added += rows.filter((row) => row.sign === '+').length;
    }
    const body: string[] = [];
    for (const { sign, at } of rows) {
      const from = sign === '+' ? now : old;
      const line = from.lines[at];
      if (line === undefined || left <= 0 || lines === 0) {
        cut = true;
        break;
      }
      body.push(`${sign}${line.slice(0, left)}`);
      if (line.length > left || (from.cut && at === from.lines.length - 1)) cut = true;
      left -= line.length + 1;
      lines -= 1;
    }
    if (body.length === 0) continue;
    const olds = body.filter((line) => !line.startsWith('+')).length;
    const news = body.filter((line) => !line.startsWith('-')).length;
    out.push(`@@ -${side(oldAt, olds)} +${side(newAt, news)} @@`, ...body);
    oldAt += olds + 1;
    newAt += news + 1;
  }
  const changed = added + removed > 0;
  // An empty file written, or an edit of nothing into nothing: its card shows the input as it is.
  if (!changed && edits.every((e) => e.old === '' && e.new === '')) return null;
  const edit: ChatRequestEdit = {
    diff: changed ? out.join('\n') : '',
    added,
    removed,
    ...(tool === 'Write' ? { whole: true } : {}),
    ...(all ? { all: true } : {}),
  };
  return { edit, cut, rest };
}

function editsOf(name: string, input: Obj): { old: string; new: string }[] {
  if (name === 'MultiEdit') {
    return arr(input.edits).flatMap((e) => {
      const o = obj(e);
      return o ? [{ old: str(o.old_string) ?? '', new: str(o.new_string) ?? '' }] : [];
    });
  }
  if (name === 'NotebookEdit') return [{ old: '', new: str(input.new_source) ?? '' }];
  return [{ old: str(input.old_string) ?? '', new: str(input.new_string) ?? '' }];
}

function inputJson(input: Obj): string {
  let json: string;
  try {
    json = JSON.stringify(input, null, 2) ?? '{}';
  } catch {
    json = '{}';
  }
  return clip(
    redact(json.length > INPUT_CHARS * 2 ? json.slice(0, INPUT_CHARS * 2) : json),
    INPUT_CHARS,
  );
}

function asked(input: Obj): AskedQuestion[] {
  return questionsOf(input).map((q) => ({
    question: clip(q.question, ASK.question),
    header: q.header ? clip(q.header, ASK.label) : null,
    multiSelect: q.multiSelect,
    options: q.options.slice(0, 8).map((o) => ({
      label: clip(o.label, ASK.label),
      description: o.description ? clip(o.description, ASK.description) : null,
    })),
    answer: null,
    notes: null,
  }));
}

const todoList = (input: Obj): ChatTodo[] =>
  todosOf(input)
    .slice(0, TODO_ITEMS)
    .map((t) => ({ text: clip(t.content, 300), status: t.status }));

/** A tool call as the chat draws it, before its result. */
function callItem(
  id: string,
  name: string,
  input: Obj,
  where: { pos: number; sub: number; at: number | null; cwd: string | null },
): ChatCallItem {
  const tool = toolOf(name);
  const raw = toolAction(name, input);
  const s = (key: string) => str(input[key]);
  const path = s('file_path') ?? s('notebook_path') ?? s('path');
  let target: string | null = raw ? clip(redact(raw), TARGET_CHARS) : null;
  if (path && (tool === 'edit' || tool === 'write' || tool === 'read')) {
    target = shownPath(path, where.cwd);
  }
  if (tool !== 'bash' && target) target = target.replace(/\s+/g, ' ').trim();
  const item: ChatCallItem = {
    kind: 'call',
    id,
    pos: where.pos,
    sub: where.sub,
    at: where.at,
    name,
    tool,
    state: 'running',
    endAt: null,
    target,
    note: null,
    diff: null,
    added: null,
    removed: null,
    body: null,
    lines: null,
    todos: null,
    questions: null,
    output: null,
    outputLines: 0,
    images: 0,
    resultPos: null,
    agentId: null,
    background: false,
  };
  const note = (text: string | null) => (text ? clip(redact(text), NOTE_CHARS) : null);
  switch (tool) {
    case 'bash':
      item.note = note(s('description'));
      item.background = input.run_in_background === true;
      break;
    case 'edit': {
      const shown = shownPath(path ?? '', where.cwd);
      Object.assign(item, diffText(shown, plainHunks(editsOf(name, input))));
      break;
    }
    case 'write': {
      const content = s('content') ?? '';
      item.body = clip(redact(content), BODY_CHARS);
      item.added = linesIn(content);
      break;
    }
    case 'read': {
      const from = num(input.offset);
      const count = num(input.limit);
      item.lines = from !== null || count !== null ? { from: from ?? 1, count } : null;
      break;
    }
    case 'search':
      item.note = note(s('path') ?? s('glob'));
      break;
    case 'fetch':
      item.note = note(s('prompt'));
      break;
    case 'agent':
      item.note = note(s('subagent_type'));
      item.body = clip(redact(s('prompt') ?? ''), BODY_CHARS) || null;
      item.background = input.run_in_background === true;
      break;
    case 'tasks':
      if (name === 'TodoWrite') item.todos = todoList(input);
      else if (name === 'TaskUpdate') {
        item.target = [s('taskId'), s('status')].filter(Boolean).join(' ') || null;
      } else if (name === 'TaskCreate') item.target = note(s('subject'));
      break;
    case 'plan':
      item.body = clip(s('plan') ?? '', PLAN_CHARS) || null;
      break;
    case 'question':
      item.questions = asked(input);
      item.target = item.questions[0]?.question ?? null;
      break;
    default:
      item.body = Object.keys(input).length > 0 ? inputJson(input) : null;
  }
  return item;
}

interface ResultFacts {
  state: ToolCallState;
  endAt: number | null;
  output: string;
  outputLines: number;
  images: number;
  pos: number;
  agentId: string | null;
  background: boolean;
  patch: Hunk[] | null;
  answers: Record<string, string> | null;
  notes: Record<string, string> | null;
  tasks: ChatTodo[] | null;
}

function applyResult(call: ChatCallItem, facts: ResultFacts, cwd: string | null): void {
  call.state = facts.state;
  call.endAt = facts.endAt;
  call.output = facts.output;
  call.outputLines = facts.outputLines;
  call.images = facts.images;
  call.resultPos = facts.images > 0 ? facts.pos : null;
  if (facts.agentId) call.agentId = facts.agentId;
  if (facts.background) call.background = true;
  if (call.tool === 'edit' && facts.patch && facts.patch.length > 0) {
    const path = call.target ?? '';
    Object.assign(call, diffText(shownPath(path, cwd), facts.patch));
  }
  if (call.questions && facts.answers) {
    call.questions = call.questions.map((q) => ({
      ...q,
      answer: facts.answers?.[q.question] ?? q.answer,
      notes: facts.notes?.[q.question] ?? q.notes,
    }));
  }
  if (call.tool === 'tasks' && facts.tasks) call.todos = facts.tasks;
}

// -------------------------------------------------------------- the builder

interface Held {
  item: ChatItem;
  seq: number;
  bytes: number;
}

/** Turns lines into items: shared by the session's live reading and an older page's. */
class Builder {
  readonly items = new Map<string, Held>();
  readonly calls = new Map<string, ChatCallItem>();
  readonly orphans: string[] = [];
  mode: string | null = null;
  model: string | null = null;
  /** What wrote the reply being read: a model, or Claude Code itself (`<synthetic>`). */
  #writer: string | null = null;
  bytes = 0;

  constructor(
    /** Reading a subagent's own transcript: its lines are all sidechain lines. */
    readonly agent: boolean,
    /** Results whose call is not held become result items (live reading). */
    readonly keepOrphans: boolean,
    /** The live path of the session read as it grows: told of every line that may be on it. */
    readonly path: LivePath | null = null,
    /** The session whose transcript it is: its copied lines are marked. Null: none is. */
    readonly sessionId: string | null = null,
  ) {}

  put(item: ChatItem): void {
    const bytes = sizeOf(item);
    const was = this.items.get(item.id);
    this.bytes += bytes - (was?.bytes ?? 0);
    this.items.set(item.id, { item, seq: next(), bytes });
  }

  line(line: Buffer, offset: number, giant: boolean): void {
    if (giant) {
      this.giant(line, offset);
      return;
    }
    const start = line.toString('latin1', 0, Math.min(line.length, 64));
    const head = /^\{"type":"([\w-]+)"/.exec(start)?.[1];
    if (head === 'permission-mode') {
      const mode = /"permissionMode":"([\w-]{1,40})"/.exec(line.toString('latin1'))?.[1];
      if (mode) this.setMode(mode, offset);
      return;
    }
    if (head === 'last-prompt') {
      const leaf = /"leafUuid":"([\w-]{1,100})"/.exec(line.toString('latin1'))?.[1];
      if (leaf) this.path?.name(leaf, offset);
      return;
    }
    // Claude Code's bookkeeping (api-request, file-history, titles...): none of it is the chat.
    if (
      head &&
      head !== 'user' &&
      head !== 'assistant' &&
      head !== 'system' &&
      head !== 'attachment'
    ) {
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line.toString('utf8'));
    } catch {
      return;
    }
    const rec = obj(raw);
    if (!rec) return;
    if (this.path) {
      const on = pathLine(rec, offset);
      if (on) this.path.see(on);
    }
    if (rec.type === 'attachment' && obj(rec.attachment)?.type !== 'queued_command') {
      this.context(rec, offset);
      return;
    }
    const parsed = lineOf(rec);
    if (!parsed) return;
    if (parsed.sidechain && !this.agent) return;
    const copied = this.sessionId !== null && copiedLine(rec, this.sessionId);
    const base = (sub: number) => ({
      pos: offset,
      sub,
      at: parsed.at,
      ...(copied ? { copied } : {}),
    });
    const uuid = str(rec.uuid) ?? `p${offset}`;
    // A prompt of images alone (sent to a session through the Agent SDK) has no words to be told by.
    const images = rec.type === 'user' && rec.isMeta !== true ? promptImages(rec) : 0;
    if (images > 0 && parsed.records.length === 0) {
      this.put({
        kind: 'prompt',
        id: `${uuid}:0`,
        ...base(0),
        text: '',
        command: null,
        queued: false,
        images,
      });
      return;
    }
    parsed.records.forEach((r, sub) => {
      switch (r.kind) {
        case 'prompt': {
          // A multi-line prompt was typed as a paste: shown as written, without the markers.
          const text = clip(withoutPasteMarks(r.text), PROMPT_CHARS);
          this.put({
            kind: 'prompt',
            id: `${uuid}:${sub}`,
            ...base(sub),
            text,
            command: r.command,
            queued: r.queued,
            images: promptImages(rec),
          });
          break;
        }
        case 'command':
          if (r.name === 'clear') this.note('clear', null, `${uuid}:${sub}`, base(sub));
          else if (r.name === 'compact') return;
          else if (!parsed.records.some((o) => o.kind === 'prompt')) {
            this.put({
              kind: 'prompt',
              id: `${uuid}:${sub}`,
              ...base(sub),
              text: `/${r.name}`,
              command: r.name,
              queued: r.queued,
              images: 0,
            });
          }
          break;
        case 'assistant':
          this.#writer = r.model;
          if (r.model && r.model !== '<synthetic>') {
            if (this.model && this.model !== r.model) {
              this.note('model', r.model, `model:${offset}`, base(sub));
            }
            this.model = r.model;
          }
          break;
        case 'text': {
          if (isFiller(this.#writer, r.text)) break;
          const cut = r.text.length > TEXT_CHARS;
          this.put({
            kind: 'text',
            id: `${uuid}:${sub}`,
            ...base(sub),
            text: cut ? r.text.slice(0, TEXT_CHARS) : r.text,
            messageId: r.messageId,
            ...(cut ? { cut } : {}),
          });
          break;
        }
        case 'tool': {
          if (this.calls.has(r.id)) break;
          const item = callItem(r.id, r.name, r.input, { ...base(sub), cwd: parsed.cwd });
          if (this.agent) item.inAgent = true;
          if (copied) item.copied = true;
          this.calls.set(r.id, item);
          this.put(item);
          break;
        }
        case 'result': {
          const facts = resultFacts(rec, r, offset, parsed.at);
          const call = this.calls.get(r.toolUseId);
          if (call) {
            applyResult(call, facts, parsed.cwd);
            this.put(call);
          } else if (this.keepOrphans) this.orphan(r.toolUseId, facts);
          break;
        }
        case 'interrupt':
          this.note('interrupt', null, `${uuid}:${sub}`, base(sub));
          break;
        case 'compact':
          this.note(
            'compact',
            r.tokens === null ? null : String(r.tokens),
            `${uuid}:${sub}`,
            base(sub),
          );
          break;
      }
    });
  }

  /**
   * What a UserPromptSubmit hook added to the prompt just before (Claude Code writes it as an
   * attachment line right after the prompt's): a note under that prompt, so the conversation shows
   * what went with it, Vitrine's answers among it. The main conversation's only.
   */
  context(rec: Obj, offset: number): void {
    const a = obj(rec.attachment);
    if (a?.type !== 'hook_additional_context' || a.hookEvent !== 'UserPromptSubmit') return;
    if (rec.isSidechain === true || this.agent) return;
    const parts = Array.isArray(a.content) ? a.content.filter((c) => typeof c === 'string') : [];
    const text = parts.join('\n\n').trim();
    if (!text) return;
    const uuid = str(rec.uuid) ?? `c${offset}`;
    this.note('context', clip(text, CONTEXT_CHARS), `${uuid}:context`, {
      pos: offset,
      sub: 0,
      at: time(rec.timestamp),
    });
  }

  setMode(mode: string, offset: number): void {
    if (this.mode !== null && this.mode !== mode) {
      this.note('mode', mode, `mode:${offset}`, { pos: offset, sub: 0, at: null });
    }
    this.mode = mode;
  }

  note(
    note: ChatNoteItem['note'],
    value: string | null,
    id: string,
    where: { pos: number; sub: number; at: number | null },
  ): void {
    this.put({ kind: 'note', id, ...where, note, value });
  }

  /** A stretch the owner went back over: one note where it began, in place of what it held. */
  rewound({ from, to, by, count }: Rewound): void {
    for (const held of [...this.items.values()]) {
      if (held.item.pos >= from && held.item.pos < to) this.drop(held.item.id);
    }
    this.note('rewound', String(count), `rewound:${by}`, { pos: from, sub: 0, at: null });
  }

  /** The items of a part read by another builder, older than those held here. */
  adopt(older: Builder): void {
    for (const [id, held] of older.items) {
      if (this.items.has(id)) continue;
      this.items.set(id, held);
      this.bytes += held.bytes;
      if (held.item.kind === 'call') this.calls.set(id, held.item);
    }
  }

  orphan(callId: string, facts: ResultFacts): void {
    const id = `result:${callId}`;
    const item: ChatResultItem = {
      kind: 'result',
      id,
      pos: facts.pos,
      sub: 0,
      at: facts.endAt,
      callId,
      state: facts.state,
      endAt: facts.endAt,
      output: facts.output,
      outputLines: facts.outputLines,
      images: facts.images,
      agentId: facts.agentId,
    };
    this.put(item);
    this.orphans.push(id);
    while (this.orphans.length > MAX_ORPHANS) {
      const gone = this.orphans.shift();
      if (gone) this.drop(gone);
    }
  }

  /** A line too long to read: only which calls it ends, from its first bytes. */
  giant(peek: Buffer, offset: number): void {
    const text = peek.toString('latin1');
    const at = Date.parse(/"timestamp":"([^"]{10,40})"/.exec(text)?.[1] ?? '');
    for (const m of text.matchAll(/"tool_use_id":"([^"]{1,100})"/g)) {
      const call = this.calls.get(m[1] ?? '');
      if (!call && this.keepOrphans && m[1]) {
        this.orphan(m[1], {
          state: 'done',
          endAt: Number.isFinite(at) ? at : null,
          output: '',
          outputLines: 0,
          images: 0,
          pos: offset,
          agentId: null,
          background: false,
          patch: null,
          answers: null,
          notes: null,
          tasks: null,
        });
      }
      if (call?.state !== 'running') continue;
      call.state = 'done';
      call.endAt = Number.isFinite(at) ? at : null;
      call.output = '';
      call.resultPos = null;
      this.put(call);
    }
  }

  drop(id: string): void {
    const held = this.items.get(id);
    if (!held) return;
    this.items.delete(id);
    this.bytes -= held.bytes;
    if (held.item.kind === 'call') this.calls.delete(id);
  }

  /** The oldest items go while there are too many: the page keeps what it has. */
  trim(): number | null {
    if (this.items.size <= MAX_ITEMS && this.bytes <= MAX_BYTES) return null;
    const ordered = [...this.items.values()].sort(byPlace);
    let from: number | null = null;
    for (const held of ordered) {
      if (this.items.size <= MAX_ITEMS && this.bytes <= MAX_BYTES) break;
      this.drop(held.item.id);
      from = held.item.pos;
    }
    const first = [...this.items.values()].sort(byPlace)[0];
    return first ? first.item.pos : from;
  }
}

const byPlace = (a: Held, b: Held) => a.item.pos - b.item.pos || a.item.sub - b.item.sub;

function sizeOf(item: ChatItem): number {
  switch (item.kind) {
    case 'text':
    case 'prompt':
      return item.text.length + 200;
    case 'call':
      return (
        (item.output?.length ?? 0) +
        (item.diff?.length ?? 0) +
        (item.body?.length ?? 0) +
        (item.target?.length ?? 0) +
        400
      );
    case 'result':
      return item.output.length + 200;
    default:
      return 200;
  }
}

function promptImages(rec: Obj): number {
  let n = 0;
  for (const block of arr(obj(rec.message)?.content)) if (obj(block)?.type === 'image') n++;
  return n;
}

function resultFacts(rec: Obj, r: ResultRecord, pos: number, at: number | null): ResultFacts {
  const block = arr(obj(rec.message)?.content)
    .map(obj)
    .find((b) => b?.type === 'tool_result' && b.tool_use_id === r.toolUseId);
  const { text, images } = contentOf(block?.content);
  const done = obj(rec.toolUseResult);
  const status = str(done?.status);
  const stopped = r.denied || r.meta.interrupted || r.meta.lost;
  return {
    state: stopped ? 'stopped' : r.isError ? 'failed' : 'done',
    endAt: at,
    output: text.trim() ? outputOf(text) : '',
    outputLines: linesIn(text.replace(/\n+$/, '')),
    images,
    pos,
    agentId: str(done?.agentId) ?? str(done?.agent_id),
    background: status === 'async_launched' || status === 'teammate_spawned',
    patch: done && Array.isArray(done.structuredPatch) ? hunksOf(done.structuredPatch) : null,
    answers: r.meta.answers,
    notes: r.meta.notes,
    tasks: r.meta.tasks
      ? r.meta.tasks
          .slice(0, TODO_ITEMS)
          .map((t) => ({ text: clip(t.subject, 300), status: t.status }))
      : null,
  };
}

// ------------------------------------------------------------ the sessions

interface Cursor extends Scan {
  path: string;
  size: number;
  head: string;
}

class Reading {
  /** Cursors from before it start over. */
  base = next();
  readonly builder: Builder;
  /** The live path through the lines read; null for a subagent, which nobody rewinds. */
  readonly path: LivePath | null;
  /** The rewound stretches already left out of the items. */
  hidden: readonly Rewound[] = [];
  cursor: Cursor;
  /** Where the items held start (a line start); 0 at the file's beginning. */
  from: number;
  askedAt = Date.now();

  constructor(path: string, agent: boolean, start: number) {
    this.path = agent ? null : new LivePath(start);
    this.builder = new Builder(agent, true, this.path, agent ? null : basename(path, '.jsonl'));
    this.cursor = { path, size: 0, head: '', offset: start, skipping: false };
    this.from = start;
  }

  get seq(): number {
    let seq = this.base;
    for (const held of this.builder.items.values()) if (held.seq > seq) seq = held.seq;
    return seq;
  }
}

const readings = new Map<string, Reading>();

function forgetIdle(now: number): void {
  for (const [key, reading] of readings) {
    if (now - reading.askedAt > IDLE_MS) readings.delete(key);
  }
  while (readings.size > MAX_SESSIONS) {
    const oldest = readings.keys().next().value;
    if (oldest === undefined) break;
    readings.delete(oldest);
  }
}

// ----------------------------------------------------------- the live path

/** The lines in [start, end) as the live path sees them. */
function pathLines(fd: number, start: number, end: number): PathLine[] {
  const out: PathLine[] = [];
  scanLines(fd, { offset: start, skipping: false }, end, (line, offset, giant) => {
    if (giant || !line.includes('"uuid":"')) return;
    try {
      const rec = obj(JSON.parse(line.toString('utf8')));
      const on = rec ? pathLine(rec, offset) : null;
      if (on) out.push(on);
    } catch {}
  });
  return out;
}

/** Hands the path the lines back to `to` (a line start), a part at a time. */
function walkBack(fd: number, path: LivePath, to: number): void {
  while (path.at > to) {
    const end = path.at;
    const { start } = lineStart(fd, Math.max(to, end - STEP));
    path.back(pathLines(fd, start, end), start);
  }
}

/** Where the line with this id starts, looked for back from `before`; null when it is not there. */
function lineBefore(fd: number, uuid: string, before: number): number | null {
  const needle = Buffer.from(`"uuid":${JSON.stringify(uuid)}`);
  let end = before;
  while (end > 0 && before - end < LOOK) {
    const from = Math.max(0, end - FIND_STEP);
    const buffer = Buffer.alloc(end - from);
    const at = buffer.subarray(0, readAt(fd, buffer, from)).lastIndexOf(needle);
    if (at >= 0) {
      const { start, partial } = lineStart(fd, from + at);
      return partial ? null : start;
    }
    if (from === 0) return null;
    // A match may lie across two parts.
    end = from + needle.length;
  }
  return null;
}

/**
 * Follows the live path back to `to`, and on to where it passes a stretch that begins before `to`:
 * whether the lines from `to` on were rewound is known after it. A part further back than LOOK
 * is not followed: it reads in the order of the file.
 */
function follow(fd: number, path: LivePath, to: number): void {
  if (path.at - to > LOOK) return;
  walkBack(fd, path, to);
  for (let owed = path.owed; owed && path.at > 0; owed = path.owed) {
    const start = lineBefore(fd, owed, path.at);
    if (start === null || start >= path.at) {
      path.stop();
      return;
    }
    walkBack(fd, path, start);
  }
}

/**
 * Leaves what was rewound out of a reading's items; every cursor starts over when that changed
 * them. False when something left out is on the path again: the file must be read anew.
 */
function leaveOut(fd: number, reading: Reading): boolean {
  const { path, builder, hidden } = reading;
  if (!path) return true;
  path.turn();
  follow(fd, path, reading.from);
  const { ranges } = path;
  if (hidden.some((h) => !ranges.some((r) => r.from <= h.from && r.to >= h.to))) return false;
  const fresh = ranges.filter((r) => !hidden.some((h) => h.from === r.from && h.to === r.to));
  if (fresh.length === 0) return true;
  reading.hidden = [...ranges];
  for (const range of fresh) {
    // One wholly before the items held belongs to an older page.
    if (range.to <= reading.from) continue;
    builder.rewound(range);
    if (range.from < reading.from) reading.from = range.from;
    reading.base = next();
  }
  return true;
}

/**
 * The items before byte `before`, about PAGE_ITEMS of them, and where they start. What was rewound
 * is passed over, however long.
 */
function pageBefore(
  fd: number,
  path: LivePath | null,
  before: number,
  sessionId: string | null,
): { builder: Builder; from: number; partial: boolean } {
  const builder = new Builder(false, false, null, sessionId);
  let end = before;
  for (;;) {
    if (path) {
      follow(fd, path, end);
      // Taken up in the middle of a stretch, or right after one: on from where it began.
      const over = path.over(end - 1);
      if (over) {
        builder.rewound(over);
        end = over.from;
      }
    }
    if (end <= 0) return { builder, from: 0, partial: false };
    const { start, partial } = lineStart(fd, startFor(fd, end, PAGE_ITEMS, 0));
    if (path) follow(fd, path, start);
    scanLines(fd, { offset: start, skipping: partial }, end, (line, offset, giant) => {
      if (!path?.over(offset)) builder.line(line, offset, giant);
    });
    const from = path?.over(start)?.from ?? start;
    for (const range of path?.ranges ?? []) {
      if (range.to > start && range.to < end) builder.rewound(range);
    }
    // All of it rewound: a page of nothing would read as the end.
    const empty = ![...builder.items.values()].some((held) => held.item.kind !== 'note');
    if (from === 0 || partial || !empty || !path?.ranges.length) return { builder, from, partial };
    end = from;
  }
}

/** A reading of a file from about MIN_ITEMS back; null when the file cannot be opened. */
function open(path: string, agent: boolean): Reading | null {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return null;
  }
  try {
    const size = fstatSync(fd).size;
    const { start, partial } = lineStart(fd, startFor(fd, size, MIN_ITEMS, TAIL));
    const reading = new Reading(path, agent, start);
    const head = headOf(fd, Math.min(512, size));
    reading.cursor = { path, size, head, offset: start, skipping: partial };
    scanLines(fd, reading.cursor, size, (line, offset, giant) =>
      reading.builder.line(line, offset, giant),
    );
    const from = reading.builder.trim();
    if (from !== null) reading.from = from;
    leaveOut(fd, reading);
    // Most of what was read may have been rewound: enough of what is before it for a page.
    if (reading.hidden.length > 0 && reading.from > 0 && reading.builder.items.size < MIN_ITEMS) {
      const older = pageBefore(fd, reading.path, reading.from, reading.builder.sessionId);
      reading.builder.adopt(older.builder);
      reading.from = older.from;
      reading.hidden = [...(reading.path?.ranges ?? [])];
    }
    return reading;
  } finally {
    closeSync(fd);
  }
}

/** How much of a transcript's end a glance at it reads (tailOf). */
export interface Glance {
  /** So many items are enough... */
  items: number;
  /** ...looked for in this many bytes first, then in twice as many... */
  least: number;
  /** ...up to this many; further only while nothing at all was found. */
  most: number;
  /** An item worth one of the places; all of them when left out. */
  counts?: (item: ChatItem) => boolean;
}

/**
 * A transcript's newest items, read from its end and not kept: for a look at many sessions at once
 * (src/core/map/preview.ts), whose readings would push those of the open chats out. Null when the
 * file cannot be opened. What was rewound is left out.
 */
export function tailOf(path: string, { items, least, most, counts }: Glance): ChatItem[] | null {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return null;
  }
  try {
    const size = fstatSync(fd).size;
    for (let reach = least; ; reach *= 2) {
      const start = Math.max(0, size - reach);
      const found = itemsSince(fd, path, start, size).filter((i) => counts?.(i) ?? true);
      const enough = found.length >= items || (reach >= most && found.length > 0);
      if (enough || start === 0 || reach >= BUDGET) return found.slice(-items);
    }
  } finally {
    closeSync(fd);
  }
}

/** The items whose lines start after `start`, in their order. */
function itemsSince(fd: number, path: string, start: number, size: number): ChatItem[] {
  const live = new LivePath(start);
  const builder = new Builder(false, false, live, basename(path, '.jsonl'));
  // The line `start` falls into began before it.
  scanLines(fd, { offset: start, skipping: start > 0 }, size, (line, offset, giant) =>
    builder.line(line, offset, giant),
  );
  live.turn();
  for (const range of live.ranges) builder.rewound(range);
  // Gone back to before these bytes, what lies between is not the conversation any more.
  const { doubt } = live;
  const since = doubt && lineBefore(fd, doubt.parent, start) !== null ? doubt.before : 0;
  return [...builder.items.values()]
    .filter((held) => held.item.pos >= since)
    .sort(byPlace)
    .map((held) => held.item);
}

/** Reads what was written since the last read. False when the file was replaced. */
function refresh(reading: Reading): boolean {
  let fd: number;
  try {
    fd = openSync(reading.cursor.path, 'r');
  } catch {
    return true; // gone: what was read stays
  }
  try {
    const size = fstatSync(fd).size;
    const cursor = reading.cursor;
    const head = headOf(fd, cursor.head.length / 2);
    if (size < cursor.offset || (size !== cursor.size && head !== cursor.head)) return false;
    if (size === cursor.size) return true;
    cursor.size = size;
    const budget = Math.min(size, cursor.offset + BUDGET * 2);
    scanLines(fd, cursor, budget, (line, offset, giant) =>
      reading.builder.line(line, offset, giant),
    );
    const from = reading.builder.trim();
    if (from !== null) reading.from = from;
    return leaveOut(fd, reading);
  } finally {
    closeSync(fd);
  }
}

function readingOf(key: string, locate: () => string | null, agent: boolean): Reading | null {
  const now = Date.now();
  forgetIdle(now);
  let reading = readings.get(key);
  if (!reading) {
    const path = locate();
    if (!path) return null;
    const made = open(path, agent);
    if (!made) return null;
    reading = made;
  } else if (!refresh(reading)) {
    const again = open(reading.cursor.path, agent);
    if (!again) return null;
    reading = again;
  }
  readings.delete(key);
  readings.set(key, reading);
  reading.askedAt = now;
  return reading;
}

const SESSION_ID = /^[\w.-]{1,100}$/;
const CALL_ID = /^[\w-]{1,100}$/;

export interface ConversationOptions {
  /** The session's transcript; called only when the session is not held yet. */
  locate: () => string | null;
  /** A subagent's items instead: its Agent call's id (or the subagent's own id). */
  call?: string | null;
}

function missing(sessionId: string): ConversationResponse {
  return { sessionId, seq: 0, reset: true, items: [], from: null, missing: true };
}

const answer = (sessionId: string, reading: Reading, after: number): ConversationResponse => {
  const seq = reading.seq;
  const reset = !(after >= reading.base && after <= seq);
  const items = [...reading.builder.items.values()]
    .filter((held) => reset || held.seq > after)
    .sort(byPlace)
    .map((held) => held.item);
  return {
    sessionId,
    seq,
    reset,
    items,
    from: reading.from > 0 ? reading.from : null,
    missing: false,
  };
};

/** The session's newest items, then the ones new or changed after `after`. */
export function conversation(
  sessionId: string,
  after: number,
  { locate, call = null }: ConversationOptions,
): ConversationResponse {
  if (!SESSION_ID.test(sessionId)) return missing(sessionId);
  if (call !== null) {
    if (!CALL_ID.test(call)) return missing(sessionId);
    const reading = readingOf(
      `${sessionId}#${call}`,
      () => {
        const main = locate();
        return main ? subagentFile(main, sessionId, call) : null;
      },
      true,
    );
    return reading ? answer(sessionId, reading, after) : missing(sessionId);
  }
  const reading = readingOf(sessionId, locate, false);
  return reading ? answer(sessionId, reading, after) : missing(sessionId);
}

/**
 * The items before byte `before` (a line start an earlier answer named as `from`), read back to
 * about PAGE_ITEMS, with the results of their calls found up to FORWARD bytes after. Not kept.
 */
export function olderConversation(
  sessionId: string,
  before: number,
  { locate }: ConversationOptions,
): ConversationResponse {
  const path = SESSION_ID.test(sessionId) ? locate() : null;
  if (!path || !Number.isInteger(before) || before <= 0) return missing(sessionId);
  // The live path comes down from the newest lines: the session's own reading follows it.
  const live = readingOf(sessionId, () => path, false)?.path ?? null;
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return missing(sessionId);
  }
  try {
    const size = fstatSync(fd).size;
    const end = Math.min(before, size);
    const { builder, from } = pageBefore(fd, live, end, sessionId);
    // Calls still without a result: theirs may come a little later in the file.
    const pending = [...builder.calls.values()].filter((c) => c.state === 'running');
    if (pending.length > 0 && end < size) {
      const ids = pending.map((c) => Buffer.from(`"tool_use_id":"${c.id}"`));
      const after: Scan = { offset: end, skipping: false };
      scanLines(
        fd,
        after,
        Math.min(size, end + FORWARD),
        (line, offset, giant) => {
          if (giant || ids.some((id) => line.includes(id))) builder.line(line, offset, giant);
        },
        true,
      );
      // Only the results: items that came after `before` belong to the newer answer.
      for (const held of [...builder.items.values()]) {
        if (held.item.pos >= end) builder.drop(held.item.id);
      }
    }
    const items = [...builder.items.values()].sort(byPlace).map((held) => held.item);
    return {
      sessionId,
      seq: 0,
      reset: false,
      items,
      from: from > 0 ? from : null,
      missing: false,
    };
  } finally {
    closeSync(fd);
  }
}

// -------------------------------------------------------------------- find

/** Read back this much at a time, at most FIND_BUDGET an answer, until FIND_HITS are found. */
const FIND_STEP = 4 << 20;
export const FIND_BUDGET = 64 << 20;
const FIND_HITS = 20;
const SNIPPET = { before: 40, after: 80 };

/** A copy with ASCII capitals made small: the file is searched as bytes, without decoding. */
function asciiLower(bytes: Buffer): Buffer {
  const out = Buffer.from(bytes);
  for (let i = 0; i < out.length; i++) {
    const b = out[i] as number;
    if (b >= 65 && b <= 90) out[i] = b + 32;
  }
  return out;
}

/** The words around the first match in `text`, white space folded; null when it is not there. */
function snippetOf(
  text: string,
  lower: string,
): Pick<ChatFound, 'snippet' | 'from' | 'length'> | null {
  const flat = text.replace(/\s+/g, ' ');
  const i = flat.toLowerCase().indexOf(lower);
  if (i < 0) return null;
  const a = Math.max(0, i - SNIPPET.before);
  const b = Math.min(flat.length, i + lower.length + SNIPPET.after);
  const head = a > 0 ? '…' : '';
  return {
    snippet: `${head}${flat.slice(a, b)}${b < flat.length ? '…' : ''}`,
    from: head.length + (i - a),
    length: lower.length,
  };
}

/** What a person reads of an item, and the kind of place it is. */
function readOf(item: ChatItem): { kind: ChatFound['kind']; id: string; text: string } | null {
  switch (item.kind) {
    case 'prompt':
      return { kind: 'prompt', id: item.id, text: item.text };
    case 'text':
      return { kind: 'text', id: item.id, text: item.text };
    case 'call':
      return {
        kind: 'call',
        id: item.id,
        text: [item.target, item.note, item.body].filter(Boolean).join('\n'),
      };
    case 'result':
      return { kind: 'output', id: item.callId, text: item.output };
    default:
      return null;
  }
}

/**
 * Where `query` is in the session's conversation, newest first: read back from `before` (else
 * the end) FIND_STEP at a time, the bytes searched for the query as the transcript's JSON writes
 * it (ASCII letters in either case), and each line that holds it read as items, of which those a
 * person reads (a prompt, Claude's text, a call's line, an output) and that hold it are found. At
 * most FIND_HITS and `budget` bytes an answer; `next` says where the next goes on. Not kept.
 */
export function findInConversation(
  sessionId: string,
  query: string,
  before: number | undefined,
  { locate, budget = FIND_BUDGET }: ConversationOptions & { budget?: number },
): ConversationFindResponse {
  const q = query.replace(/\s+/g, ' ').trim();
  const none: ConversationFindResponse = { sessionId, query: q, found: [], next: null, scanned: 0 };
  const path = SESSION_ID.test(sessionId) && q.length >= 2 && q.length <= 200 ? locate() : null;
  if (!path) return none;
  const live = readingOf(sessionId, () => path, false)?.path ?? null;
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return none;
  }
  try {
    const size = fstatSync(fd).size;
    let end =
      before !== undefined && Number.isInteger(before) && before > 0
        ? Math.min(before, size)
        : size;
    const needle = asciiLower(Buffer.from(JSON.stringify(q).slice(1, -1)));
    const lower = q.toLowerCase();
    const found: ChatFound[] = [];
    let scanned = 0;
    while (end > 0 && found.length < FIND_HITS && scanned < budget) {
      const { start, partial } = lineStart(fd, Math.max(0, end - FIND_STEP));
      const window = Buffer.alloc(end - start);
      const got = readAt(fd, window, start);
      scanned += got;
      const low = asciiLower(window.subarray(0, got));
      // The lines that hold it, newest first.
      const starts: number[] = [];
      for (let at = low.lastIndexOf(needle); at >= 0; ) {
        const from = low.lastIndexOf(10, at) + 1;
        starts.push(from);
        at = from > 0 ? low.lastIndexOf(needle, from - 1) : -1;
      }
      let cut: number | null = null;
      if (live && starts.length > 0) follow(fd, live, start);
      for (const from of starts) {
        // Words the owner went back over are not in the chat.
        if (live?.over(start + from)) continue;
        // The tail of a line too long to have its start found: left out.
        if (partial && from === 0) continue;
        const to = low.indexOf(10, from);
        const lineEnd = start + (to < 0 ? got : to + 1);
        const builder = new Builder(false, true);
        builder.line(window.subarray(from, to < 0 ? got : to), start + from, false);
        const items = [...builder.items.values()]
          .sort(byPlace)
          .reverse()
          .map((held) => held.item);
        for (const item of items) {
          const read = readOf(item);
          const near = read ? snippetOf(read.text, lower) : null;
          if (!read || !near) continue;
          found.push({
            id: read.id,
            kind: read.kind,
            pos: item.pos,
            sub: item.sub,
            end: lineEnd,
            at: item.at,
            name: item.kind === 'call' ? item.name : null,
            ...near,
          });
        }
        if (found.length >= FIND_HITS) {
          cut = start + from;
          break;
        }
      }
      end = cut ?? start;
    }
    return { sessionId, query: q, found, next: end > 0 ? end : null, scanned };
  } finally {
    closeSync(fd);
  }
}

// --------------------------------------------------------------- subagents

/** A subagent's transcript, by its Agent call's id (the meta file beside it) or its own id. */
export function subagentFile(main: string, sessionId: string, call: string): string | null {
  const dir = join(dirname(main), sessionId, 'subagents');
  const folders = [dir];
  try {
    for (const run of readdirSync(join(dir, 'workflows')))
      folders.push(join(dir, 'workflows', run));
  } catch {}
  for (const folder of folders) {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const agentId = basename(name, '.jsonl').replace(/^agent-/, '');
      if (agentId === call) return join(folder, name);
      try {
        const meta = obj(
          JSON.parse(readFileSync(join(folder, name.replace(/\.jsonl$/, '.meta.json')), 'utf8')),
        );
        if (str(meta?.toolUseId) === call) return join(folder, name);
      } catch {}
    }
  }
  return null;
}

// ------------------------------------------------------------------ images

export class ConversationImageError extends Error {}

/**
 * The n-th image the line at byte `at` of the session's own transcript holds: in a tool result's
 * content (`call`) or in a prompt. The file is never the request's: it is the session's own
 * transcript, checked to be under Claude Code's projects folder once its links are resolved; the
 * position must be a line start.
 */
export function conversationImage(
  sessionId: string,
  at: number,
  n: number,
  call: string | null,
  locate: () => string | null,
): { type: string; bytes: Buffer } {
  const fail = () => new ConversationImageError('no such image');
  if (!SESSION_ID.test(sessionId) || !Number.isInteger(at) || at < 0) throw fail();
  if (call !== null && !CALL_ID.test(call)) throw fail();
  const path = locate();
  if (!path) throw fail();
  let real: string;
  let root: string;
  try {
    real = realpathSync(path);
    root = realpathSync(join(claudeDir(), 'projects'));
  } catch {
    throw fail();
  }
  if (!real.startsWith(root + sep) || !real.endsWith('.jsonl')) throw fail();
  const fd = openSync(real, 'r');
  let rec: Obj | null = null;
  try {
    if (at > 0) {
      const before = Buffer.alloc(1);
      if (readAt(fd, before, at - 1) !== 1 || before[0] !== 10) throw fail();
    }
    let line: Buffer | null = null;
    scanLines(fd, { offset: at, skipping: false }, fstatSync(fd).size, (text, offset, giant) => {
      if (line === null && offset === at && !giant) line = Buffer.from(text);
    });
    const found = line as Buffer | null;
    if (!found) throw fail();
    try {
      rec = obj(JSON.parse(found.toString('utf8')));
    } catch {
      throw fail();
    }
  } finally {
    closeSync(fd);
  }
  const content = arr(obj(rec?.message)?.content);
  const holder = call
    ? arr(
        content.map(obj).find((b) => b?.type === 'tool_result' && b.tool_use_id === call)?.content,
      )
    : content;
  const images = holder.map(obj).filter((b) => b?.type === 'image');
  const source = obj(images[n]?.source);
  const type = str(source?.media_type) ?? '';
  const data = str(source?.data);
  if (source?.type !== 'base64' || !data || !IMAGE_TYPES.has(type)) throw fail();
  return { type, bytes: Buffer.from(data, 'base64') };
}

/** Forgets every session (tests). */
export function forgetConversations(): void {
  readings.clear();
}
