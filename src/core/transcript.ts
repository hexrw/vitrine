// Everything Vitrine knows about the shape of Claude Code transcripts.
//
// A transcript is JSONL at <claude dir>/projects/<encoded cwd>/<session>.jsonl,
// with each subagent's own transcript in <session>/subagents/agent-<id>.jsonl.
// The format is undocumented and changes between Claude Code versions, so
// every field is read through tolerant accessors and anything unexpected is
// dropped rather than trusted. The rest of the indexer only sees the
// normalised records produced here.
//
// What the format looked like when this was written (Claude Code 2.1.29x-2.1.33x):
//   user        message.content is a string (a prompt) or blocks; tool results are
//               user lines whose blocks are tool_result. A prompt typed by a person
//               carries promptSource "typed" (or "queued") and origin.kind "human";
//               system-made ones say "system" with origin "task-notification",
//               "peer" (another session) or "auto-continuation". Older lines have
//               neither field, and slash commands arrive as <command-name> markup.
//   assistant   one content block per line (thinking, text or tool_use); lines of
//               one reply share message.id. The "type" key comes after the message.
//   attachment  context Claude Code adds. "queued_command" holds prompts typed
//               while the agent was busy, which are not repeated as user lines.
//   system      subtype "turn_duration" (durationMs of one agent turn) and
//               "away_summary" (Claude Code's own recap of where things stand).
//   pr-link     a pull request Claude Code linked to the session.
//   api-request, file-history-*, queue-operation, ...: internal, often large.

export type TranscriptRecord =
  /** Something a person asked: typed, queued while busy, or a slash command with arguments. */
  | { kind: 'prompt'; text: string; queued: boolean; command: string | null }
  /** One assistant line; lines of one reply share the message id. */
  | { kind: 'assistant'; messageId: string | null; model: string | null }
  | { kind: 'text'; messageId: string | null; text: string }
  | {
      kind: 'tool';
      messageId: string | null;
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  /** A tool's result; `output` keeps the start and the end of long output. */
  | { kind: 'result'; toolUseId: string; isError: boolean; denied: boolean; output: string }
  | { kind: 'pr-link'; url: string }
  | { kind: 'turn'; ms: number }
  | { kind: 'recap'; text: string };

export interface Line {
  type: string | null;
  at: number | null;
  cwd: string | null;
  branch: string | null;
  /** A subagent's line (always so in subagent transcripts). */
  sidechain: boolean;
  records: TranscriptRecord[];
}

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function time(v: unknown): number | null {
  const s = str(v);
  if (!s) return num(v);
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/** Text of a content value: a string, or the text blocks of a block list. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  const parts: string[] = [];
  for (const block of arr(content)) {
    const b = obj(block);
    const text = b && b.type === 'text' ? str(b.text) : null;
    if (text) parts.push(text);
  }
  return parts.join('\n');
}

/** Long tool output keeps its head (where commit lines are) and its tail (where test summaries are). */
const OUTPUT_HEAD = 2000;
const OUTPUT_TAIL = 6000;
function bounded(text: string): string {
  if (text.length <= OUTPUT_HEAD + OUTPUT_TAIL + 16) return text;
  return `${text.slice(0, OUTPUT_HEAD)}\n…\n${text.slice(-OUTPUT_TAIL)}`;
}

const HUMAN_SOURCES = new Set(['typed', 'queued', 'sdk']);
// Markup Claude Code wraps around things that were not typed as a prompt.
const NOT_TYPED =
  /^\s*(?:<(?:bash-input|bash-stdout|bash-stderr|local-command-stdout|local-command-stderr|local-command-caveat|task-notification|system-reminder|agent-message|teammate-message|user-memory-input)\b|Another Claude session sent a message|\[Request interrupted|This session is being continued|Caveat: )/;
const COMMAND_NAME = /<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;
const RECAP_TAIL = /\s*\(turn off recaps in \/config\)\s*$/;

function promptRecord(text: string, queued: boolean): TranscriptRecord | null {
  const name = COMMAND_NAME.exec(text)?.[1];
  if (name) {
    const args = (COMMAND_ARGS.exec(text)?.[1] ?? '').trim();
    return args ? { kind: 'prompt', text: `/${name} ${args}`, queued, command: name } : null;
  }
  if (NOT_TYPED.test(text) || text.trim() === '') return null;
  return { kind: 'prompt', text, queued, command: null };
}

function userRecords(rec: Obj, out: TranscriptRecord[]): void {
  const content = obj(rec.message)?.content;
  let results = 0;
  for (const block of arr(content)) {
    const b = obj(block);
    if (b?.type !== 'tool_result') continue;
    results++;
    const toolUseId = str(b.tool_use_id);
    if (!toolUseId) continue;
    const output = bounded(textOf(b.content));
    const decision = str(obj(rec.permissionDecision)?.decision);
    const denied =
      rec.toolDenialKind !== undefined ||
      decision === 'reject' ||
      /^(?:The user doesn't want to proceed|Permission to use|\[Request interrupted)/.test(output);
    out.push({ kind: 'result', toolUseId, isError: b.is_error === true, denied, output });
  }
  if (results > 0) return;
  if (rec.isMeta === true || rec.isCompactSummary === true || rec.isSidechain === true) return;
  if (rec.isVisibleInTranscriptOnly === true) return;
  const source = str(rec.promptSource);
  const origin = str(obj(rec.origin)?.kind);
  if (source !== null ? !HUMAN_SOURCES.has(source) : origin !== null && origin !== 'human') return;
  const prompt = promptRecord(textOf(content), source === 'queued');
  if (prompt) out.push(prompt);
}

function assistantRecords(rec: Obj, out: TranscriptRecord[]): void {
  const message = obj(rec.message);
  const messageId = str(message?.id);
  out.push({ kind: 'assistant', messageId, model: str(message?.model) });
  for (const block of arr(message?.content)) {
    const b = obj(block);
    if (!b) continue;
    if (b.type === 'text') {
      const text = str(b.text);
      if (text?.trim()) out.push({ kind: 'text', messageId, text });
    } else if (b.type === 'tool_use') {
      const id = str(b.id);
      const name = str(b.name);
      if (id && name) out.push({ kind: 'tool', messageId, id, name, input: obj(b.input) ?? {} });
    }
  }
}

function attachmentRecords(rec: Obj, out: TranscriptRecord[]): void {
  const a = obj(rec.attachment);
  if (a?.type !== 'queued_command') return;
  const origin = str(obj(a.origin)?.kind);
  if (origin !== null ? origin !== 'human' : str(a.commandMode) !== 'prompt') return;
  const prompt = promptRecord(textOf(a.prompt), true);
  if (prompt) out.push(prompt);
}

function systemRecords(rec: Obj, out: TranscriptRecord[]): void {
  if (rec.subtype === 'turn_duration') {
    const ms = num(rec.durationMs);
    if (ms !== null && ms >= 0) out.push({ kind: 'turn', ms });
  } else if (rec.subtype === 'away_summary') {
    const text = str(rec.content)?.replace(RECAP_TAIL, '').trim();
    if (text) out.push({ kind: 'recap', text });
  }
}

/** Reads one transcript line. Null when it is not a JSON object. */
export function parseLine(text: string): Line | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const rec = obj(raw);
  if (!rec) return null;
  const type = str(rec.type);
  const line: Line = {
    type,
    at: time(rec.timestamp) ?? time(obj(rec.attachment)?.timestamp),
    cwd: str(rec.cwd),
    branch: str(rec.gitBranch),
    sidechain: rec.isSidechain === true,
    records: [],
  };
  if (type === 'user') userRecords(rec, line.records);
  else if (type === 'assistant') assistantRecords(rec, line.records);
  else if (type === 'attachment') attachmentRecords(rec, line.records);
  else if (type === 'system') systemRecords(rec, line.records);
  else if (type === 'pr-link') {
    const url = str(rec.prUrl);
    if (url) line.records.push({ kind: 'pr-link', url });
  }
  return line;
}

// ------------------------------------------------------------------ triage

/** What a raw line is worth, decided from its bytes before any JSON parsing. */
export type Triage =
  | { action: 'skip' }
  | { action: 'parse' }
  /** A tool result only needs a glance: did a Write create its file? */
  | { action: 'peek'; toolUseId: string; created: boolean };

/** Whether a tool result is needed in full, only glanced at, or not at all. */
export type Want = (toolUseId: string) => 'full' | 'peek' | null;

const SKIP: Triage = { action: 'skip' };
const PARSE: Triage = { action: 'parse' };
const HEAD_TYPE = /^\{"type":"([\w-]+)"/;
// Line types that start with their "type" key and still matter.
const KEPT_HEAD_TYPES = new Set(['user', 'assistant', 'attachment', 'system', 'pr-link']);
const TOOL_USE_ID = '"tool_use_id":"';
const PEEK_BYTES = 8192;

/**
 * Most bytes in a transcript are internal records and tool output nobody
 * reads back (a 285 MB transcript is half api-request lines). This lets the
 * indexer skip them without decoding or parsing.
 */
export function triage(line: Buffer, want: Want): Triage {
  const head = HEAD_TYPE.exec(line.toString('latin1', 0, Math.min(line.length, 64)));
  if (head?.[1] && !KEPT_HEAD_TYPES.has(head[1])) return SKIP;
  if (line.includes('"type":"tool_result"')) {
    let peek: string | null = null;
    for (let i = line.indexOf(TOOL_USE_ID); i >= 0; i = line.indexOf(TOOL_USE_ID, i + 1)) {
      const start = i + TOOL_USE_ID.length;
      const end = line.indexOf('"', start);
      if (end < 0) break;
      const wanted = want(line.toString('latin1', start, end));
      if (wanted === 'full') return PARSE;
      if (wanted === 'peek') peek ??= line.toString('latin1', start, end);
    }
    if (peek === null) return SKIP;
    const created = line.subarray(0, PEEK_BYTES).includes('File created successfully');
    return { action: 'peek', toolUseId: peek, created };
  }
  if (line.includes('"attachment":{') && !line.includes('queued_command')) return SKIP;
  return PARSE;
}

// ------------------------------------------------------------- tool inputs

/** The path a file-editing tool call wrote to, or null for other tools. */
export function editedPath(name: string, input: Record<string, unknown>): string | null {
  if (name === 'Edit' || name === 'MultiEdit' || name === 'Write') return str(input.file_path);
  if (name === 'NotebookEdit') return str(input.notebook_path) ?? str(input.file_path);
  return null;
}

export const isSubagentTool = (name: string) => name === 'Agent' || name === 'Task';

export const inputString = (input: Record<string, unknown>, key: string): string | null =>
  str(input[key]);
