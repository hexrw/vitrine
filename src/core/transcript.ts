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
//
// What else is read (Claude Code 2.1.31x-2.1.335):
//   usage       assistant lines carry message.usage (input_tokens, output_tokens,
//               cache_read_input_tokens, cache_creation_input_tokens). Every line
//               of one reply repeats the reply's final figures; older versions
//               streamed growing ones, so a reply counts its largest.
//   decisions   a tool result answered at a permission prompt has
//               permissionDecision.source "user_temporary"/"user_permanent"
//               (allowed) or "user_reject", or toolDenialKind "user-rejected"
//               (refused, with what the person said after "the user said:").
//               Settings, hooks and auto mode decide with source "config"/"hook".
//   toolUseResult  the tool's structured result: AskUserQuestion's
//               {questions, answers, annotations}, TaskCreate's {task: {id}},
//               TaskList's {tasks: [...]}.
//   interrupts  a user line whose text is "[Request interrupted by user]" or
//               "... for tool use]": the person pressed Esc mid-turn.
//
// Usage history (Claude Code 2.1.33x; see src/core/history.ts):
//   usage.server_tool_use {web_search_requests, web_fetch_requests}: the reply's server-side tool
//               uses; searches cost per search, fetches nothing beyond their tokens.
//   usage.speed "standard" or "fast" (fast mode, priced higher); usage.inference_geo "global",
//               "not_available" or "us" (US-only inference, 1.1x); usage.service_tier "standard".
//   <session>/subagents/agent-<id>.meta.json {agentType, description, toolUseId (the Agent call),
//               name and spawnedAgentType for an agent team's member, whose agentType is its name}.
//   cost-state  {totalCostUSD, modelUsage: {<model>: {..., costUSD}}}: Claude Code's own estimate
//               for the process so far. Not read; src/core/prices.ts prices the tokens itself.
//
// The prompt cache (Claude Code 2.1.2xx-2.1.33x; see src/core/cache.ts):
//   usage.cache_creation {ephemeral_5m_input_tokens, ephemeral_1h_input_tokens}: the reply's
//               cache writes by lifetime (since 2.1.2xx; they add up to cache_creation_input_tokens).
//   requestRef  on assistant lines (since 2.1.3xx): the id of the api-request line of the request
//               that made the reply. That line comes first and holds when the request was sent:
//               {"type":"api-request","sessionId":...,"id":...,"timestamp":...,"querySource":...}.
//   promptCacheRequested  on assistant lines (since 2.1.33x): "5m" or "1h", the lifetime Claude
//               Code asked for: "1h" for the main conversation on a subscription within its plan,
//               "5m" for subagents and otherwise.
//   system      subtype "compact_boundary": the conversation was compacted, compactMetadata
//               {trigger, preTokens, postTokens}; an isCompactSummary user line follows.
//   /clear starts a new session id and transcript, whose first lines are the /clear command.
//
// Skills (Claude Code 2.1.32x-2.1.337):
//   Skill tool  an assistant tool_use named "Skill", input {skill: "name"} or
//               {skill: "plugin:name"}; its result says "Launching skill: <name>". No
//               <command-name> line is written for it.
//   /name       a user line, content a string with <command-message>name</command-message>
//               <command-name>/name</command-name> and <command-args> when given, origin.kind
//               "human", or "plugin" when a plugin sent it. Built-in commands (/compact,
//               /model) look the same. An isMeta line with the skill's text follows.
//
// What the Resume list reads of a session as a whole (Claude Code 2.1.33x, sessionLine):
//   entrypoint  on most lines: "cli" for an interactive session, "sdk-cli" for `claude -p`,
//               "sdk-ts"/"sdk-py" for the Agent SDK. Claude Code's own picker leaves the
//               last ones out.
//   custom-title {customTitle}: the name set with -n or /rename (written again after each
//               turn, so the last one is near the end of the file).
//   ai-title    {aiTitle}: the title Claude Code generated.
//   summary     {summary}: older versions' conversation summary.
//   worktree-state {worktreeSession: {worktreePath, ...} | null}: the worktree the session
//               entered with --worktree or EnterWorktree; null once it left it.
//   relocated   {relocatedCwd}: the session moved folders (it left a worktree, /cd), and its
//               transcript moved to that folder's project directory.

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Of cacheWrite, written with a 5-minute and a 1-hour lifetime; absent when the line does not say. */
  cacheWrite5m?: number;
  cacheWrite1h?: number;
  /** Web searches the reply ran (server_tool_use.web_search_requests); absent when none. */
  webSearch?: number;
  /** 'fast' when the reply ran in fast mode (usage.speed); absent otherwise. */
  speed?: 'fast';
  /** 'us' when it ran with US-only inference (usage.inference_geo); absent otherwise. */
  geo?: 'us';
}

/** A prompt cache lifetime Claude Code asks for. */
export type CacheLifetime = '5m' | '1h';

/** What a tool result says beyond its text, for the tools that matter. */
export interface ResultMeta {
  /** Decided by the person at a permission prompt; null when settings, hooks or auto mode decided. */
  decidedBy: 'approved' | 'rejected' | null;
  /** AskUserQuestion: the answer to each question, keyed by the question's text. */
  answers: Record<string, string> | null;
  /** AskUserQuestion: notes the person added, keyed by the question's text. */
  notes: Record<string, string> | null;
  /** TaskCreate: the new task's id. */
  taskId: string | null;
  /** TaskList: the whole list at that moment. */
  tasks: { id: string; subject: string; status: string }[] | null;
  /** The person stopped the tool call (Esc) or the session ended before it had a result. */
  interrupted: boolean;
  lost: boolean;
}

export type TranscriptRecord =
  /** Something a person asked: typed, queued while busy, or a slash command with arguments. */
  | { kind: 'prompt'; text: string; queued: boolean; command: string | null }
  /**
   * One assistant line; lines of one reply share the message id. `requestRef`: the id of the
   * api-request line of its request; `cacheTtl`: the cache lifetime Claude Code asked for. Both
   * only when the line says.
   */
  | {
      kind: 'assistant';
      messageId: string | null;
      model: string | null;
      usage: Usage | null;
      requestRef?: string;
      cacheTtl?: CacheLifetime;
    }
  | { kind: 'text'; messageId: string | null; text: string }
  | {
      kind: 'tool';
      messageId: string | null;
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  /** A tool's result; `output` keeps the start and the end of long output. */
  | {
      kind: 'result';
      toolUseId: string;
      isError: boolean;
      denied: boolean;
      output: string;
      meta: ResultMeta;
    }
  | { kind: 'pr-link'; url: string }
  | { kind: 'turn'; ms: number }
  | { kind: 'recap'; text: string }
  /** The person stopped the agent mid-turn. */
  | { kind: 'interrupt' }
  /**
   * A slash command was run (`/name`, with or without arguments), typed or sent by a plugin:
   * a skill, a command or one of Claude Code's own. Comes besides the prompt record a command
   * with arguments also makes. `queued`: typed while the agent was busy.
   */
  | { kind: 'command'; name: string; queued: boolean }
  /** The conversation was compacted; `tokens`: its size afterwards, when said. */
  | { kind: 'compact'; tokens: number | null };

export type AssistantRecord = Extract<TranscriptRecord, { kind: 'assistant' }>;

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

// A slash command's own line starts with its markup; text that only mentions it does not.
const COMMAND_LINE = /^\s*<command-(?:message|name)>/;
const COMMAND_SENDERS = new Set(['human', 'plugin']);

/** The slash command a line runs, when it is one: its name without the slash. */
function commandRecord(
  text: string,
  origin: string | null,
  queued: boolean,
): TranscriptRecord | null {
  if (!COMMAND_LINE.test(text)) return null;
  if (origin !== null && !COMMAND_SENDERS.has(origin)) return null;
  const name = COMMAND_NAME.exec(text)?.[1];
  return name ? { kind: 'command', name, queued } : null;
}

function promptRecord(text: string, queued: boolean): TranscriptRecord | null {
  const name = COMMAND_NAME.exec(text)?.[1];
  if (name) {
    const args = (COMMAND_ARGS.exec(text)?.[1] ?? '').trim();
    return args ? { kind: 'prompt', text: `/${name} ${args}`, queued, command: name } : null;
  }
  if (NOT_TYPED.test(text) || text.trim() === '') return null;
  return { kind: 'prompt', text, queued, command: null };
}

const nonNegative = (v: unknown): number => {
  const n = num(v);
  return n !== null && n > 0 ? n : 0;
};

function usageOf(v: unknown): Usage | null {
  const u = obj(v);
  if (!u) return null;
  const usage: Usage = {
    input: nonNegative(u.input_tokens),
    output: nonNegative(u.output_tokens),
    cacheRead: nonNegative(u.cache_read_input_tokens),
    cacheWrite: nonNegative(u.cache_creation_input_tokens),
  };
  const byLifetime = obj(u.cache_creation);
  if (byLifetime) {
    usage.cacheWrite5m = nonNegative(byLifetime.ephemeral_5m_input_tokens);
    usage.cacheWrite1h = nonNegative(byLifetime.ephemeral_1h_input_tokens);
  }
  const searches = nonNegative(obj(u.server_tool_use)?.web_search_requests);
  if (searches > 0) usage.webSearch = searches;
  if (u.speed === 'fast') usage.speed = 'fast';
  if (u.inference_geo === 'us') usage.geo = 'us';
  return usage;
}

const cacheLifetime = (v: unknown): CacheLifetime | null => (v === '5m' || v === '1h' ? v : null);

function stringMap(v: unknown, pick: (value: unknown) => string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj(v) ?? {})) {
    const s = pick(value);
    if (s !== null) out[key] = s;
  }
  return out;
}

const LOST = /^\[Tool call interrupted: the session ended/;
const INTERRUPTED = /^\[Request interrupted by user/;

function resultMeta(rec: Obj, output: string): ResultMeta {
  const permission = obj(rec.permissionDecision);
  const source = str(permission?.source) ?? '';
  const decision = str(permission?.decision);
  let decidedBy: ResultMeta['decidedBy'] = null;
  if (rec.toolDenialKind === 'user-rejected' || source === 'user_reject') decidedBy = 'rejected';
  else if (source.startsWith('user')) decidedBy = decision === 'reject' ? 'rejected' : 'approved';
  const result = obj(rec.toolUseResult);
  const answers = result && obj(result.answers) ? stringMap(result.answers, str) : null;
  const notes =
    result && obj(result.annotations)
      ? stringMap(result.annotations, (a) => str(obj(a)?.notes))
      : null;
  const taskId = str(obj(result?.task)?.id);
  const list = result && Array.isArray(result.tasks) ? result.tasks : null;
  const tasks = list
    ? list.flatMap((t) => {
        const task = obj(t);
        const id = str(task?.id);
        const subject = str(task?.subject);
        return id && subject ? [{ id, subject, status: str(task?.status) ?? 'pending' }] : [];
      })
    : null;
  return {
    decidedBy,
    answers,
    notes,
    taskId,
    tasks,
    interrupted: INTERRUPTED.test(output),
    lost: LOST.test(output),
  };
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
    out.push({
      kind: 'result',
      toolUseId,
      isError: b.is_error === true,
      denied,
      output,
      meta: resultMeta(rec, output),
    });
  }
  if (results > 0) return;
  if (rec.isMeta === true || rec.isCompactSummary === true || rec.isSidechain === true) return;
  if (rec.isVisibleInTranscriptOnly === true) return;
  if (INTERRUPTED.test(textOf(content).trim())) {
    out.push({ kind: 'interrupt' });
    return;
  }
  const source = str(rec.promptSource);
  const origin = str(obj(rec.origin)?.kind);
  const text = textOf(content);
  const command = commandRecord(text, origin, source === 'queued');
  if (command) out.push(command);
  if (source !== null ? !HUMAN_SOURCES.has(source) : origin !== null && origin !== 'human') return;
  const prompt = promptRecord(text, source === 'queued');
  if (prompt) out.push(prompt);
}

function assistantRecords(rec: Obj, out: TranscriptRecord[]): void {
  const message = obj(rec.message);
  const messageId = str(message?.id);
  const reply: AssistantRecord = {
    kind: 'assistant',
    messageId,
    model: str(message?.model),
    usage: usageOf(message?.usage),
  };
  const requestRef = str(rec.requestRef);
  if (requestRef) reply.requestRef = requestRef;
  const cacheTtl = cacheLifetime(rec.promptCacheRequested);
  if (cacheTtl) reply.cacheTtl = cacheTtl;
  out.push(reply);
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
  const command = commandRecord(textOf(a.prompt), origin, true);
  if (command) out.push(command);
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
  } else if (rec.subtype === 'compact_boundary') {
    const tokens = num(obj(rec.compactMetadata)?.postTokens);
    out.push({ kind: 'compact', tokens: tokens !== null && tokens >= 0 ? tokens : null });
  }
}

/**
 * What Claude Code writes in a reply's place when a session resumes after a turn that was cut off:
 * no model said it, and it answers nothing.
 */
export const isFiller = (model: string | null | undefined, text: string): boolean =>
  model === '<synthetic>' && text.trim() === 'No response requested.';

/** Reads one transcript line. Null when it is not a JSON object. */
export function parseLine(text: string): Line | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  return lineOf(raw);
}

/** Reads one transcript line already parsed from JSON. Null when it is not an object. */
export function lineOf(raw: unknown): Line | null {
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

/** What one line says of its session as a whole (see the header), for listing it unindexed. */
export interface SessionLine {
  type: string | null;
  at: number | null;
  cwd: string | null;
  branch: string | null;
  entrypoint: string | null;
  sidechain: boolean;
  customTitle: string | null;
  aiTitle: string | null;
  summary: string | null;
  relocated: string | null;
  /** A worktree-state line: the worktree entered, or null once left; undefined on other lines. */
  worktree?: string | null;
  /** A prompt a person typed (or a slash command with its arguments). */
  prompt: { text: string; command: string | null } | null;
  /** An assistant line's text (one block of a reply; lines of one reply share `messageId`). */
  reply?: { messageId: string | null; text: string };
  /** Claude Code's own recap of where things stand (system away_summary). */
  recap?: string;
}

/** Reads one transcript line for what it says of the session. Null when it is not a JSON object. */
export function sessionLine(text: string): SessionLine | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const rec = obj(raw);
  if (!rec) return null;
  const type = str(rec.type);
  const line: SessionLine = {
    type,
    at: time(rec.timestamp),
    cwd: str(rec.cwd),
    branch: str(rec.gitBranch),
    entrypoint: str(rec.entrypoint),
    sidechain: rec.isSidechain === true,
    customTitle: type === 'custom-title' ? str(rec.customTitle)?.trim() || null : null,
    aiTitle: type === 'ai-title' ? str(rec.aiTitle)?.trim() || null : null,
    summary: type === 'summary' ? str(rec.summary)?.trim() || null : null,
    relocated: type === 'relocated' ? str(rec.relocatedCwd) : null,
    prompt: null,
  };
  if (type === 'worktree-state') {
    line.worktree = str(obj(rec.worktreeSession)?.worktreePath);
  }
  if (type === 'user' || type === 'attachment') {
    const records: TranscriptRecord[] = [];
    if (type === 'user') userRecords(rec, records);
    else attachmentRecords(rec, records);
    const prompt = records.find((r) => r.kind === 'prompt');
    if (prompt?.kind === 'prompt') line.prompt = { text: prompt.text, command: prompt.command };
  } else if (type === 'assistant' || type === 'system') {
    const records: TranscriptRecord[] = [];
    if (type === 'assistant') assistantRecords(rec, records);
    else systemRecords(rec, records);
    for (const r of records) {
      if (r.kind === 'text') line.reply = { messageId: r.messageId, text: r.text };
      else if (r.kind === 'recap') line.recap = r.text;
    }
  }
  return line;
}

// ------------------------------------------------------------------ triage

/** What a raw line is worth, decided from its bytes before any JSON parsing. */
export type Triage =
  | { action: 'skip' }
  | { action: 'parse' }
  /** A tool result only needs a glance: when it came, and did a Write create its file? */
  | { action: 'peek'; toolUseId: string; created: boolean; at: number | null }
  /** A request sent to the model (an api-request line): its id and when it was sent. */
  | { action: 'request'; id: string; at: number | null };

/** Whether a tool result is needed in full, only glanced at, or not at all. */
export type Want = (toolUseId: string) => 'full' | 'peek' | null;

const SKIP: Triage = { action: 'skip' };
const PARSE: Triage = { action: 'parse' };
const HEAD_TYPE = /^\{"type":"([\w-]+)"/;
// Line types that start with their "type" key and still matter.
const KEPT_HEAD_TYPES = new Set(['user', 'assistant', 'attachment', 'system', 'pr-link']);
const TOOL_USE_ID = '"tool_use_id":"';
const PEEK_BYTES = 8192;
const TIMESTAMP = '"timestamp":"';

/**
 * A line's own time, read from its bytes. Claude Code writes the line's
 * timestamp before the tool's structured result, and text inside the result
 * has its quotes escaped, so the first unescaped key is the line's own.
 */
function stampOf(line: Buffer): number | null {
  const i = line.indexOf(TIMESTAMP);
  if (i < 0) return null;
  const start = i + TIMESTAMP.length;
  const end = line.indexOf('"', start);
  if (end < 0 || end - start > 40) return null;
  return time(line.toString('latin1', start, end));
}

const REQUEST_HEAD = '{"type":"api-request"';
const REQUEST_BYTES = 512;
const REQUEST_ID = /"id":"([^"\\]{1,100})"/;
const REQUEST_AT = /"timestamp":"([^"\\]{1,40})"/;

/**
 * An api-request line's id and time, read from its first bytes without parsing the rest (the
 * request's messages follow them). Null for any other line.
 */
export function requestHead(line: Buffer): { id: string; at: number | null } | null {
  if (line.length < REQUEST_HEAD.length) return null;
  if (line.toString('latin1', 0, REQUEST_HEAD.length) !== REQUEST_HEAD) return null;
  const head = line.toString('latin1', 0, Math.min(line.length, REQUEST_BYTES));
  const id = REQUEST_ID.exec(head)?.[1];
  if (!id) return null;
  return { id, at: time(REQUEST_AT.exec(head)?.[1]) };
}

/**
 * Most bytes in a transcript are internal records and tool output nobody
 * reads back (a 285 MB transcript is half api-request lines). This lets the
 * indexer skip them without decoding or parsing; of an api-request line it
 * reads only the head.
 */
export function triage(line: Buffer, want: Want): Triage {
  const request = requestHead(line);
  if (request) return { action: 'request', ...request };
  const head = HEAD_TYPE.exec(line.toString('latin1', 0, Math.min(line.length, 64)));
  if (head?.[1] && !KEPT_HEAD_TYPES.has(head[1])) return SKIP;
  if (line.includes('"type":"tool_result"')) {
    // A person's answer at a permission prompt is always worth reading (rare lines).
    if (line.includes('"source":"user_') || line.includes('"toolDenialKind":"user-rejected"')) {
      return PARSE;
    }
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
    return { action: 'peek', toolUseId: peek, created, at: stampOf(line) };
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

/** What a tool call does, in its own words: the command, the file, the URL. Raw: redact before storing. */
export function toolAction(name: string, input: Record<string, unknown>): string | null {
  const s = (key: string) => {
    const v = str(input[key]);
    return v?.trim() ? v : null;
  };
  switch (name) {
    case 'Bash':
      return s('command');
    case 'WebFetch':
      return s('url');
    case 'WebSearch':
      return s('query');
    case 'Glob':
    case 'Grep':
      return s('pattern');
    case 'Agent':
    case 'Task':
      return s('description');
    case 'Skill':
      return s('skill');
  }
  const path = editedPath(name, input) ?? s('file_path') ?? s('path');
  if (path) return path;
  for (const value of Object.values(input)) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

/** AskUserQuestion's questions, read tolerantly. Raw: redact before storing. */
export function questionsOf(input: Record<string, unknown>): {
  question: string;
  header: string | null;
  multiSelect: boolean;
  options: { label: string; description: string | null }[];
}[] {
  return arr(input.questions).flatMap((q) => {
    const o = obj(q);
    const question = str(o?.question);
    if (!o || !question) return [];
    const options = arr(o.options).flatMap((opt) => {
      const label = str(obj(opt)?.label);
      return label ? [{ label, description: str(obj(opt)?.description) }] : [];
    });
    return [{ question, header: str(o.header), multiSelect: o.multiSelect === true, options }];
  });
}

/** TodoWrite's list, read tolerantly. */
export function todosOf(
  input: Record<string, unknown>,
): { id: string | null; content: string; status: string; activeForm: string | null }[] {
  return arr(input.todos).flatMap((t) => {
    const o = obj(t);
    const content = str(o?.content) ?? str(o?.subject);
    if (!o || !content) return [];
    const id = str(o.id) ?? (num(o.id) !== null ? String(o.id) : null);
    return [{ id, content, status: str(o.status) ?? 'pending', activeForm: str(o.activeForm) }];
  });
}

export const inputString = (input: Record<string, unknown>, key: string): string | null =>
  str(input[key]);
