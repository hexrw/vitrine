// Turns transcript records into the facts Vitrine keeps about a session: what
// was asked, what was said last, which files changed, commits, pull requests,
// test runs and a timeline. Pure: no files, no database. The indexer feeds it
// lines in order and stores the Delta it hands back; CarryState is what one
// pass leaves for the next, so a transcript is read once, in pieces.
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { type CacheCarry, type CacheMark, CacheTracker, loadCarry, newCarry } from './cache.ts';
import { dayOf, nextDay, startOfDay } from './calendar.ts';
import { type Rate, rateOf } from './prices.ts';
import { clip, excerpt } from './redact.ts';
import {
  editedPath,
  inputString,
  isSubagentTool,
  type Line,
  questionsOf,
  type ResultMeta,
  type TranscriptRecord,
  todosOf,
  toolAction,
  type Usage,
} from './transcript.ts';

// ------------------------------------------------------------------ limits

/** Stored lengths, in characters. */
export const MAX = {
  firstPrompt: 2000,
  prompt: 280,
  message: 6000,
  /** A turn's report (see Report in shared/types.ts). */
  report: 20000,
  recap: 600,
  subject: 200,
  command: 160,
  path: 300,
  url: 500,
  label: 200,
  question: 500,
  option: 120,
  optionDescription: 300,
  answer: 1000,
  plan: 8000,
  action: 300,
  feedback: 1000,
  task: 200,
  taskDescription: 400,
  /** A skill's or slash command's name. */
  skill: 200,
} as const;

/** A reply at least this long is "substantial": the report a person reads. */
export const SUBSTANTIAL = 200;
/** Gaps up to this long between events count as active time. */
export const ACTIVE_GAP_MS = 10 * 60_000;
/** Gaps at least this long become an "idle" timeline entry. */
export const IDLE_GAP_MS = 30 * 60_000;

// Working time is how long Claude was busy for the person: read from the
// transcript's own timeline, not from Claude Code's turn_duration lines. Those
// count a question or permission dialog left open overnight as part of the
// turn, are missing for some turns and, for others, reach back over earlier
// turns. Between two lines of the conversation (user and assistant lines),
// the time counts when the later line is something Claude produced: a reply
// from the model (not one Claude Code wrote itself, such as "No response
// requested."), a tool's result, or the person stopping it with Esc. It does
// not count when the later line is a new prompt or notification (Claude was
// done and waiting), or the result of a call the person had to answer first:
// a question, a plan, or a permission prompt (call to result, the tool's own
// run included, as the decision shows it). Only the session's own transcript
// counts, so subagents running in parallel never multiply it; agent time adds
// every subagent's working time, measured the same way in its own transcript.
// Each stretch counts on the local day it falls in, split at midnight.

// ------------------------------------------------------------------- types

export type EventKind =
  | 'prompt'
  | 'commit'
  | 'pr'
  | 'test'
  | 'build'
  | 'check'
  | 'subagent'
  | 'idle';
export type RunStatus = 'passed' | 'failed' | 'unknown';
export type RefKind = 'pr' | 'ticket' | 'link' | 'branch';

export interface NewEvent {
  at: number;
  kind: EventKind;
  text: string | null;
  ref: string | null;
  status: RunStatus | null;
  detail: Record<string, unknown> | null;
  runs: number;
  /** Consecutive events with the same key fold into one (repeated test runs). */
  key: string | null;
  agentId: string | null;
}

export interface Bump {
  id: number;
  at: number;
  status: RunStatus | null;
  detail: Record<string, unknown> | null;
  runs: number;
}

export interface FileDelta {
  edits: number;
  created: boolean;
  firstAt: number | null;
  lastAt: number | null;
}

export interface RefDelta {
  kind: RefKind;
  value: string;
  label: string | null;
  created: boolean;
  mentions: number;
  firstAt: number | null;
  lastAt: number | null;
}

export interface Said {
  at: number | null;
  text: string;
}

export interface TurnReport extends Said {
  /** When the turn began. */
  turnAt: number | null;
}

export interface UsageDelta extends Usage {
  replies: number;
}

/**
 * What one transcript (the session's own or one subagent's) spent on one day with one model at
 * one rate (prices.ts): its replies' tokens by kind, its tool calls and its working time. The
 * usage history (src/core/history.ts) keeps these per session and subagent.
 */
export interface SpendDelta {
  replies: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  /** Of the cache writes, those of a reply that came after the cache had expired. */
  cacheRewrite: number;
  webSearch: number;
  toolCalls: number;
  workMs: number;
}

export const noSpend = (): SpendDelta => ({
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
});

/** Uses of one skill or slash command, by how it was started. */
export interface SkillUseDelta {
  /** tool: Claude called the Skill tool (a subagent too); command: `/name` was run. */
  via: 'tool' | 'command';
  name: string;
  uses: number;
  firstAt: number | null;
  lastAt: number | null;
}

export interface DayDelta {
  activeMs: number;
  workMs: number;
  agentMs: number;
  turns: number;
  prompts: number;
  firstAt: number | null;
  lastAt: number | null;
}

export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'deleted';

export interface TaskItem {
  id: string;
  subject: string;
  activeForm: string | null;
  description: string | null;
  status: TaskStatus;
}

/** Changes to Claude Code's task list, in the order they happened. */
export type TaskOp =
  | { op: 'create'; at: number; task: TaskItem }
  | {
      op: 'update';
      at: number;
      id: string;
      status: TaskStatus | null;
      subject: string | null;
      activeForm: string | null;
      description: string | null;
    }
  /** The whole list: a TodoWrite call, or what TaskList answered. */
  | { op: 'replace'; at: number; source: 'tasks' | 'todos'; tasks: TaskItem[] };

export type DecisionKind = 'question' | 'plan' | 'permission' | 'interrupt';
export type DecisionOutcome =
  | 'answered'
  | 'approved'
  | 'rejected'
  | 'interrupted'
  | 'pending'
  | 'unanswered';

export interface StoredQuestion {
  question: string;
  header: string | null;
  multiSelect: boolean;
  options: { label: string; description: string | null }[];
}

/**
 * Something the person decided, or was asked to. Keyed so a later pass can
 * complete it: a tool call's id, or "interrupt:<time>". Null fields leave
 * what is stored alone.
 */
export interface DecisionDelta {
  key: string;
  kind: DecisionKind;
  askedAt: number | null;
  at: number | null;
  outcome: DecisionOutcome | null;
  tool: string | null;
  text: string | null;
  action: string | null;
  feedback: string | null;
  questions: StoredQuestion[] | null;
  answers: Record<string, string> | null;
  notes: Record<string, string> | null;
  plan: string | null;
  agentId: string | null;
  /** Never put to the person after all (the call failed before its dialog showed): forget it. */
  drop: boolean;
}

export interface Delta {
  prompts: number;
  firstPrompt: Said | null;
  /** The newest substantial reply seen in this pass, and the newest short one after it. */
  message: Said | null;
  shortMessage: Said | null;
  recap: Said | null;
  startedAt: number | null;
  endedAt: number | null;
  activeMs: number;
  /** The session's own working time (see the note at the top). */
  workMs: number;
  /** Working time of this transcript, the session's or a subagent's. */
  agentMs: number;
  models: Record<string, number>;
  tools: Record<string, number>;
  subagents: number;
  events: NewEvent[];
  bumps: Bump[];
  files: Map<string, FileDelta>;
  refs: Map<string, RefDelta>;
  cwd: string | null;
  branch: string | null;
  lines: number;
  malformed: number;
  /** Agent turns that ended (turn_duration lines). */
  turns: number;
  /** Reports of turns that ended in this pass, oldest first. */
  reports: TurnReport[];
  /** The newest report seen in this pass, the turn in progress included. */
  report: TurnReport | null;
  /** Tokens per `${day}\0${model}\0${0|1 subagent}`. */
  usage: Map<string, UsageDelta>;
  /** This transcript's spending per `${day}\0${model}\0${rate}`. */
  spend: Map<string, SpendDelta>;
  /** The time of the earliest line of this pass, whichever transcript it is. */
  firstAt: number | null;
  days: Map<string, DayDelta>;
  tasks: TaskOp[];
  decisions: Map<string, DecisionDelta>;
  /** Skills and slash commands used, keyed `${via}\0${name}`. */
  skills: Map<string, SkillUseDelta>;
  /** The main conversation's prompt cache, when this pass moved it (the session's own transcript only). */
  cache: CacheMark | null;
}

type CommandKind = 'commit' | 'pr' | 'test' | 'build' | 'check';
type PendingKind = CommandKind | 'question' | 'plan' | 'task';

type PendingTask =
  | { op: 'create'; subject: string; activeForm: string | null; description: string | null }
  | {
      op: 'update';
      id: string;
      status: TaskStatus | null;
      subject: string | null;
      activeForm: string | null;
      description: string | null;
    }
  | { op: 'list' };

interface Pending {
  kinds: PendingKind[];
  at: number;
  /** Test, build or check: the command as shown. */
  label?: string;
  subject?: string | null;
  title?: string | null;
  /** A Write whose result tells whether it created the file. */
  path?: string;
  task?: PendingTask;
  /** A commit: the folder it was made in, when known. */
  dir?: string;
}

/** A tool call still waiting for its result: id, tool, when, what it does (redacted). */
export type OpenCall = [string, string, number, string | null];

/** How many of the newest compactions a transcript's state keeps the time of. */
export const COMPACTIONS_KEPT = 50;

export interface CarryState {
  cwd: string | null;
  branch: string | null;
  pending: Record<string, Pending>;
  /** First lines of recently written files, for `git commit -F <file>`. */
  writes: [string, string][];
  /** The reply being read: its text grows line by line. */
  msg: { id: string | null; text: string; at: number | null } | null;
  lastMessageId: string | null;
  lastAt: number | null;
  /** The time of the latest line of the conversation (user or assistant), for working time. */
  said: number | null;
  /** A prompt has been seen: idle gaps before the first one are not news. */
  prompted: boolean;
  /** Recent prompts (text head, time, queued), to drop a queued prompt seen twice. */
  recent: [string, number, boolean][];
  lastEvent: { id: number; key: string | null } | null;
  /** Tool calls without a result yet, oldest first: what a waiting session waits on. */
  calls: OpenCall[];
  /**
   * The reply whose tokens were counted last, and the figures counted for it: input, output,
   * cache reads, cache writes, then (since parser 5) five-minute and one-hour writes and web
   * searches; `rewrite` when its cache writes came after the cache had expired.
   */
  usage: { id: string | null; counted: number[]; rewrite?: boolean } | null;
  /** The model and rate of this transcript's latest reply: its tool calls and working time go there. */
  spendKey?: { model: string; rate: Rate } | null;
  /** When this transcript's latest reply came, and the lifetime its cache was last written with. */
  lastReply?: { at: number; lifetimeMs: number } | null;
  /** The agent turn being read: when it began, and its report so far. */
  turn: { at: number | null; report: Said | null };
  /** The last interrupt, until the prompt typed after it is seen. */
  interrupt: { key: string; at: number } | null;
  /** Recent slash commands (name, time, queued), to count one recorded twice once. */
  commands: [string, number, boolean][];
  /** When the main conversation was compacted, the newest last (src/core/compactions.ts); absent before parser states kept it. */
  compactions?: number[];
  /** The main conversation's prompt cache (src/core/cache.ts). */
  cache: CacheCarry;
}

export function newState(): CarryState {
  return {
    cwd: null,
    branch: null,
    pending: {},
    writes: [],
    msg: null,
    lastMessageId: null,
    lastAt: null,
    said: null,
    prompted: false,
    recent: [],
    lastEvent: null,
    calls: [],
    usage: null,
    turn: { at: null, report: null },
    interrupt: null,
    commands: [],
    cache: newCarry(),
  };
}

/** A carried state read back from storage; anything unusable starts fresh. */
export function loadState(json: string | null): CarryState {
  if (!json) return newState();
  try {
    const value: unknown = JSON.parse(json);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return { ...newState(), ...(value as Partial<CarryState>) };
    }
  } catch {}
  return newState();
}

// ------------------------------------------------------- command knowledge

const COMMIT = /\bgit\b(?:\s+-[Cc]\s+\S+)*\s+commit\b/;
const PR_CREATE = /\bgh\s+pr\s+create\b/;
const PR_TOOL = /create_?pull_?request/i;

// biome-ignore format: a table
const RUNNERS: [RegExp, 'test' | 'build' | 'check'][] = [
  [/^(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?(?:test|e2e)(?::[\w:-]+)?(?:\s|$)/, 'test'],
  [/^bun\s+test\b/, 'test'],
  [/^(?:npx|bunx|pnpx|pnpm\s+(?:exec|dlx)|yarn(?:\s+dlx)?)\s+(?:-\S+\s+)*(?:vitest|jest|mocha|ava|playwright\s+test|cypress\s+run)\b/, 'test'],
  [/^(?:vitest|jest|mocha|pytest|phpunit|pest|rspec|cypress\s+run|playwright\s+test)\b/, 'test'],
  [/^python3?\s+-m\s+(?:pytest|unittest)\b/, 'test'],
  [/^(?:go|cargo|deno|mix|dotnet|swift)\s+test\b/, 'test'],
  [/^(?:make|just)\s+(?:test|e2e)\b/, 'test'],
  [/^(?:php\s+)?artisan\s+test\b/, 'test'],
  [/^(?:vendor\/bin\/)(?:phpunit|pest)\b/, 'test'],
  [/^(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?build(?::[\w:-]+)?(?:\s|$)/, 'build'],
  [/^(?:vite|next|nuxt|astro|turbo|bun)\s+build\b/, 'build'],
  [/^(?:cargo|go|swift)\s+build\b/, 'build'],
  [/^docker\s+(?:compose\s+)?build\b/, 'build'],
  [/^(?:xcodebuild|\.\/gradlew|gradle)\b/, 'build'],
  [/^(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?(?:lint|typecheck|type-check|check|tsc)(?::[\w:-]+)?(?:\s|$)/, 'check'],
  [/^(?:npx|bunx|pnpx)\s+(?:-\S+\s+)*(?:tsc|biome|eslint|prettier|ruff|stylelint)\b/, 'check'],
  [/^(?:tsc|biome|eslint|ruff|mypy|shellcheck|golangci-lint|phpstan|rubocop|stylelint)\b/, 'check'],
  [/^cargo\s+(?:clippy|check)\b/, 'check'],
];
const WRAPPER =
  /^(?:\w+=(?:"[^"]*"|'[^']*'|\S*)\s+|(?:nice(?:\s+-n\s*-?\d+)?|time|\/usr\/bin\/time(?:\s+-\w+)*|timeout\s+\S+|env|caffeinate(?:\s+-\w+)*|command|exec|sudo|xvfb-run)\s+)/;

/** The command as shown on a timeline: one segment, without redirections. */
function cleanSegment(segment: string): string {
  return segment
    .replace(/\s+\d?>&\d\b/g, '')
    .replace(/\s+\d?>>?\s*\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function runnerOf(segment: string): { kind: 'test' | 'build' | 'check'; label: string } | null {
  let s = segment.trim();
  for (let i = 0; i < 6; i++) {
    const before = s;
    s = s.replace(WRAPPER, '');
    if (s === before) break;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const [pattern, kind] of RUNNERS) {
      if (pattern.test(s)) return { kind, label: cleanSegment(s) };
    }
    // A lock or wrapper script given by path, then the real command.
    const wrapped = /^\S*\/\S+\s+(.+)$/s.exec(s);
    if (!wrapped?.[1]) break;
    s = wrapped[1];
  }
  return null;
}

export interface Classified {
  kinds: CommandKind[];
  label?: string;
}

/**
 * The simple commands of a shell command line: split on && || ; | and line
 * breaks outside quotes, with heredoc bodies left out.
 */
export function segments(command: string): string[] {
  const text = command.replace(new RegExp(HEREDOC.source, 'g'), '');
  const out: string[] = [];
  let quote: string | null = null;
  let current = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      current += c;
      if (c === '\\' && quote === '"' && i + 1 < text.length) current += text[++i] ?? '';
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    if (c === ';' || c === '\n' || c === '|' || (c === '&' && text[i + 1] === '&')) {
      out.push(current);
      current = '';
      if (text[i + 1] === c) i++;
      continue;
    }
    current += c;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

const COMMIT_FLAGS = /\bgit\b((?:\s+-[Cc]\s+\S+)*)\s+commit\b/;
const CD = /(?:^|[;&|(]\s*)cd\s+("[^"]+"|'[^']+'|[^\s;&|)]+)/g;

/** A path word of a command: unquoted, ~ expanded, absolute; null for one with variables. */
function pathWord(word: string, base: string | null, home: string): string | null {
  const path = word.replace(/^(["'])(.*)\1$/, '$2');
  if (!path || /[$`*?]/.test(path)) return null;
  if (path === '~' || path.startsWith('~/')) return join(home, path.slice(1));
  if (isAbsolute(path)) return resolve(path);
  return base ? resolve(base, path) : null;
}

/**
 * The folder a commit command commits in: its `git -C <dir>`, from the last
 * `cd <dir>` before it or the session's folder; null when that cannot be told
 * (a path with variables, a relative one without a folder).
 */
export function commitDir(command: string, cwd: string | null, home = homedir()): string | null {
  const m = COMMIT_FLAGS.exec(command);
  if (!m) return cwd;
  let base = cwd;
  for (const cd of command.slice(0, m.index).matchAll(CD)) {
    base = cd[1] ? pathWord(cd[1], base, home) : null;
  }
  const flags = [...(m[1] ?? '').matchAll(/-C\s+(\S+)/g)];
  for (const flag of flags) base = flag[1] ? pathWord(flag[1], base, home) : null;
  return base;
}

/** What a shell command does that the timeline cares about. */
export function classifyCommand(command: string): Classified {
  const kinds: CommandKind[] = [];
  let label: string | undefined;
  for (const segment of segments(command)) {
    const runner = runnerOf(segment);
    if (runner) {
      kinds.push(runner.kind);
      label = excerpt(runner.label, MAX.command);
      break;
    }
  }
  if (PR_CREATE.test(command)) kinds.push('pr');
  if (COMMIT.test(command)) kinds.push('commit');
  return label ? { kinds, label } : { kinds };
}

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n([\s\S]*?)\n\s*\2(?=\s|\)|"|$)/;

const firstLine = (text: string): string | null =>
  text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0) ?? null;

/** The subject of a `git commit` as written in the command, when it is there. */
export function commitSubject(command: string, writes: [string, string][] = []): string | null {
  const at = command.search(COMMIT);
  if (at < 0) return null;
  const rest = command.slice(at);
  const message = /\s(?:-m|--message)(?:=|\s*)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s"']+)/.exec(rest);
  const heredoc = HEREDOC.exec(rest);
  if (heredoc?.[3] && (!message || message[1]?.includes('<<'))) return firstLine(heredoc[3]);
  if (message?.[1]) {
    const raw = message[1];
    const value = /^["']/.test(raw) ? raw.slice(1, -1).replace(/\\(["\\$`])/g, '$1') : raw;
    return firstLine(value);
  }
  const file = /\s(?:-F|--file)(?:=|\s+)(['"]?)([^\s'"]+)\1/.exec(rest)?.[2];
  if (file && file !== '-') {
    const name = file.split('/').pop() ?? file;
    for (let i = writes.length - 1; i >= 0; i--) {
      const [path, line] = writes[i]!;
      if (path === file || path.endsWith(`/${name}`)) return line;
    }
  }
  return null;
}

/** `[branch abc1234] subject` lines that git prints for each commit it makes. */
export function commitsInOutput(
  output: string,
): { branch: string | null; sha: string; subject: string }[] {
  const found: { branch: string | null; sha: string; subject: string }[] = [];
  const pattern = /^\[([^\]\s]+)(?: \([^)]*\))? ([0-9a-f]{7,40})\] (.+)$/gm;
  for (let m = pattern.exec(output); m; m = pattern.exec(output)) {
    const [, branch = null, sha = '', subject = ''] = m;
    found.push({ branch: branch === 'detached' ? null : branch, sha, subject });
  }
  return found;
}

function titleOf(command: string): string | null {
  const m = /\s(?:--title|-t)(?:=|\s+)("(?:[^"\\]|\\.)*"|'[^']*')/.exec(command);
  return m?.[1] ? m[1].slice(1, -1).replace(/\\(["\\$`])/g, '$1') : null;
}

function lastCount(output: string, pattern: RegExp): number | null {
  let last: number | null = null;
  for (let m = pattern.exec(output); m; m = pattern.exec(output)) last = Number(m[1]);
  return last;
}

export interface Outcome {
  status: RunStatus;
  passed: number | null;
  failed: number | null;
}

/** Pass or fail of a test run, read from its summary when it prints one. */
export function testOutcome(output: string, isError: boolean): Outcome {
  if (/running in background|Command running in background/i.test(output)) {
    return { status: 'unknown', passed: null, failed: null };
  }
  const passed = lastCount(output, /\b(\d+)\s+(?:pass|passed|passing)\b/gi);
  const failed = lastCount(output, /\b(\d+)\s+(?:fail|failed|failing|failures?)\b/gi);
  const errors = lastCount(output, /\b(\d+)\s+errors?\b/gi);
  if ((failed ?? 0) > 0 || (errors ?? 0) > 0) return { status: 'failed', passed, failed };
  if ((passed ?? 0) > 0) return { status: 'passed', passed, failed };
  if (/^(?:FAIL\b|--- FAIL)|\bTests? failed\b|test result: FAILED/m.test(output) || isError) {
    return { status: 'failed', passed, failed };
  }
  if (/^ok\s|\bPASS\b|test result: ok/m.test(output)) return { status: 'passed', passed, failed };
  return { status: 'unknown', passed, failed };
}

/** Whether a build or a check went through, from its exit status and error markers. */
export function buildOutcome(output: string, isError: boolean): Outcome {
  const none = { passed: null, failed: null };
  if (/running in background|Command running in background/i.test(output)) {
    return { status: 'unknown', ...none };
  }
  const failed =
    isError ||
    /error TS\d+|\berror(?:\[E\d+\])?:|Build failed|failed to compile|Found [1-9]\d* errors?|\b[1-9]\d* errors?\b/i.test(
      output,
    );
  return { status: failed ? 'failed' : 'passed', ...none };
}

// ------------------------------------------------------------ text knowledge

// biome-ignore format: a list
const NOT_TICKETS = new Set([
  'UTF', 'ISO', 'SHA', 'RFC', 'AES', 'GPT', 'CP', 'ES', 'WCAG', 'TLS', 'SSL', 'HS', 'RS', 'PS',
  'ECMA', 'IPV', 'MP', 'COVID', 'ARM', 'WIN', 'BASE', 'UINT', 'INT', 'FLOAT', 'CRC', 'MD',
  'PR', 'CVE', 'CWE', 'PEP', 'RSA', 'ED', 'FIPS', 'PKCS', 'IEEE', 'ANSI', 'LTS', 'HTTP', 'HTML',
  'CSS', 'OWASP', 'SOC', 'TOP', 'RGB', 'API', 'MCP', 'GMT', 'UTC', 'PHP', 'NODE', 'IE', 'EC',
  'CLAUDE', 'OPUS', 'SONNET', 'HAIKU', 'FABLE', 'RTX', 'GTX', 'IP', 'TCP', 'UDP', 'DNS', 'JS',
  'TS', 'ID', 'UUID', 'OK', 'ERR',
]);
// Two letters first: L143-144 is a line range, X86-64 an architecture.
const TICKET = /\b([A-Z]{2}[A-Z0-9]{0,8})-(\d{1,6})\b/g;

/** Ticket keys like ABC-123, without look-alikes such as UTF-8 or SHA-256. */
export function ticketsIn(text: string): string[] {
  const found: string[] = [];
  for (let m = TICKET.exec(text); m; m = TICKET.exec(text)) {
    if (!NOT_TICKETS.has(m[1]!)) found.push(`${m[1]}-${m[2]}`);
  }
  return found;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`|\\]+/g;
const PR_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/;
const MR_URL = /^https:\/\/[\w.-]+\/([\w./-]+?)\/-\/merge_requests\/(\d+)/;

/** A pull or merge request URL reduced to its canonical form, or null. */
export function pullRequestOf(url: string): { url: string; repo: string; number: number } | null {
  const m = PR_URL.exec(url) ?? MR_URL.exec(url);
  if (!m?.[1] || !m[2]) return null;
  const canonical = PR_URL.test(url)
    ? `https://github.com/${m[1]}/pull/${m[2]}`
    : url.slice(0, url.indexOf('/-/merge_requests/') + '/-/merge_requests/'.length) + m[2];
  return { url: canonical, repo: m[1], number: Number(m[2]) };
}

/** URLs in prose, without trailing punctuation or markdown. */
export function urlsIn(text: string): string[] {
  const found: string[] = [];
  const raws = (text.match(URL_RE) ?? []).flatMap((m) => m.split(/,(?=https?:\/\/)/));
  for (const raw of raws) {
    let url = raw.replace(/[.,;:!?*_~]+$/, '');
    // Drop an unbalanced closing bracket left by markdown links: (see https://x/y).
    while (/[)\]}]$/.test(url)) {
      const close = url.slice(-1);
      const open = close === ')' ? '(' : close === ']' ? '[' : '{';
      if (url.split(open).length >= url.split(close).length) break;
      url = url.slice(0, -1).replace(/[.,;:!?*_~]+$/, '');
    }
    if (url.length > 10) found.push(url);
  }
  return found;
}

const LOCAL_URL =
  /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|example\.com)(?:[:/]|$)/i;
const TEMP_PATH = /^\/(?:private\/)?(?:tmp|var\/folders)\//;
// Claude Code's own bookkeeping: session memory, plans, todos.
const AGENT_NOTES = /\/\.claude\/(?:projects|plans|todos|shell-snapshots)\//;

/** A path as shown: relative to the session's folder, or from ~; null for temp files and agent notes. */
export function displayPath(path: string, cwd: string | null, home = homedir()): string | null {
  if (TEMP_PATH.test(path) || AGENT_NOTES.test(path)) return null;
  if (cwd && path.startsWith(`${cwd.replace(/\/+$/, '')}/`)) {
    return path.slice(cwd.replace(/\/+$/, '').length + 1);
  }
  if (home && path.startsWith(`${home}/`)) return `~/${path.slice(home.length + 1)}`;
  return path;
}

// biome-ignore format: a list
const HOUSEKEEPING = new Set([
  'model', 'effort', 'login', 'logout', 'mcp', 'config', 'status', 'exit', 'quit', 'clear',
  'resume', 'cost', 'help', 'permissions', 'hooks', 'doctor', 'fast', 'vim', 'theme', 'usage',
  'context', 'rename', 'output-style', 'statusline', 'terminal-setup', 'ide', 'agents', 'memory',
  'plugin', 'plugins', 'add-dir', 'export', 'release-notes', 'upgrade', 'bug', 'feedback',
]);

/** A slash command that runs Claude Code itself rather than asking anything: no prompt. */
export const isHousekeeping = (command: string): boolean => HOUSEKEEPING.has(command);

// --------------------------------------------------------------- extractor

/** A short hash, for remembering that a text was seen without keeping it. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

const MAX_PENDING = 200;
const MAX_WRITES = 20;
const MAX_CALLS = 30;
const RECENT_PROMPTS = 10;
const DUPLICATE_WINDOW_MS = 5 * 60_000;
/** A prompt typed this soon after an interrupt is the correction that goes with it. */
export const CORRECTION_WINDOW_MS = 10 * 60_000;

function emptyDelta(): Delta {
  return {
    prompts: 0,
    firstPrompt: null,
    message: null,
    shortMessage: null,
    recap: null,
    startedAt: null,
    endedAt: null,
    activeMs: 0,
    workMs: 0,
    agentMs: 0,
    models: {},
    tools: {},
    subagents: 0,
    events: [],
    bumps: [],
    files: new Map(),
    refs: new Map(),
    cwd: null,
    branch: null,
    lines: 0,
    malformed: 0,
    turns: 0,
    reports: [],
    report: null,
    usage: new Map(),
    spend: new Map(),
    firstAt: null,
    days: new Map(),
    tasks: [],
    decisions: new Map(),
    skills: new Map(),
    cache: null,
  };
}

const TASK_TOOLS = new Set(['TaskCreate', 'TaskUpdate', 'TaskList', 'TodoWrite']);
const TASK_STATUSES = new Set<string>(['pending', 'in_progress', 'completed', 'deleted']);
const taskStatus = (s: string | null): TaskStatus | null =>
  s !== null && TASK_STATUSES.has(s) ? (s as TaskStatus) : null;
const optional = (text: string | null, max: number, keepLines = false): string | null =>
  text?.trim() ? excerpt(text, max, { keepLines }) : null;

/** What the person wrote with a refusal: Claude Code puts it after "the user said:". */
function feedbackOf(output: string): string | null {
  const at = output.indexOf('the user said:');
  if (at < 0) return null;
  const said = output.slice(at + 'the user said:'.length).trim();
  // "Clarify" in the question dialog comes with Claude Code's own explanation.
  const own = /^The user wants to clarify these questions\./.exec(said);
  return optional(own ? own[0] : said, MAX.feedback, true);
}

/** Answers as AskUserQuestion's text puts them when no structured result is there: "Q"="A". */
function answersInText(output: string): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const m of output.matchAll(/"([^"\n]{1,2000})"="([^"\n]{0,2000})"/g)) {
    if (m[1] !== undefined && m[2] !== undefined) answers[m[1]] = m[2];
  }
  return answers;
}

/** A plan's title: its first heading, else its first line. */
function planTitle(plan: string): string | null {
  const heading = /^#{1,6}\s+(.+)$/m.exec(plan)?.[1];
  const line = heading ?? plan.split('\n').find((l) => l.trim().length > 0) ?? null;
  return line ? excerpt(line.replace(/^[#>*\-\s]+/, ''), MAX.action) : null;
}

const APPROVED_PLAN = /\n## Approved Plan \(edited by user\):\n([\s\S]*)$/;

export interface ExtractorOptions {
  /** Null for the session's own transcript; the agent id for a subagent's. */
  agentId: string | null;
  /** Fallback folder for relative paths until a line names one. */
  cwd?: string | null;
  home?: string;
}

/**
 * Reads the lines of one transcript file, in order, into a Delta. Call
 * `finish` once per pass and store the Delta together with `state`.
 */
export class Extractor {
  readonly delta: Delta = emptyDelta();
  readonly #main: boolean;
  readonly #home: string;
  /** The line being read holds the result of a call the person had to answer first. */
  #waited = false;
  /** The main conversation's prompt cache; a subagent's transcript has none to follow. */
  readonly #cache: CacheTracker | null;

  constructor(
    readonly state: CarryState,
    readonly options: ExtractorOptions,
  ) {
    this.#main = options.agentId === null;
    this.#home = options.home ?? homedir();
    this.state.cwd ??= options.cwd ?? null;
    this.state.cache = loadCarry(this.state.cache);
    this.#cache = this.#main ? new CacheTracker(this.state.cache) : null;
  }

  /** An api-request line, seen without parsing it: a request was sent at `at`. */
  request(id: string, at: number | null): void {
    this.#cache?.request(id, at);
  }

  /** Which tool results this file still waits for. */
  want = (toolUseId: string): 'full' | 'peek' | null => {
    const pending = this.state.pending[toolUseId];
    if (pending) return pending.kinds.length > 0 ? 'full' : 'peek';
    return this.state.calls.some((c) => c[0] === toolUseId) ? 'peek' : null;
  };

  malformed(): void {
    this.delta.lines++;
    this.delta.malformed++;
  }

  /**
   * A tool result seen without parsing the line (`at`: the line's time): the
   * call is over, and a Write may have created its file.
   */
  peek(toolUseId: string, created: boolean, at: number | null = null): void {
    this.#work(at, true);
    this.#resolve(toolUseId);
    const pending = this.state.pending[toolUseId];
    delete this.state.pending[toolUseId];
    if (!pending?.path || !created) return;
    const file = this.delta.files.get(pending.path);
    if (file) file.created = true;
    else
      this.delta.files.set(pending.path, { edits: 0, created: true, firstAt: null, lastAt: null });
  }

  line(line: Line): void {
    this.delta.lines++;
    if (line.cwd) this.state.cwd = this.delta.cwd = line.cwd;
    if (line.branch && line.branch !== 'HEAD' && this.#main) {
      if (line.branch !== this.state.branch) {
        this.#ref('branch', line.branch, null, line.at);
        for (const key of ticketsIn(line.branch)) this.#ref('ticket', key, null, line.at);
      }
      this.state.branch = this.delta.branch = line.branch;
    }
    if (line.at !== null && this.#main && line.type !== 'pr-link') this.#clock(line.at);
    if (line.at !== null && (this.delta.firstAt === null || line.at < this.delta.firstAt)) {
      this.delta.firstAt = line.at;
    }
    const at = line.at ?? this.state.lastAt ?? 0;
    this.#waited = false;
    this.#cache?.line(line);
    if (this.#main && !line.sidechain && line.records.some((r) => r.kind === 'compact')) {
      const { compactions = [] } = this.state;
      this.state.compactions = [...compactions, at].slice(-COMPACTIONS_KEPT);
    }
    for (const record of line.records) this.#record(record, at);
    if (line.type === 'assistant') {
      const real = line.records.some((r) => r.kind === 'assistant' && !r.model?.startsWith('<'));
      this.#work(line.at, real);
    } else if (line.type === 'user') {
      const done = line.records.some((r) => r.kind === 'result' || r.kind === 'interrupt');
      this.#work(line.at, done && !this.#waited);
    }
  }

  /** A line of the conversation at `at`: the time since the previous one counts when `working`. */
  #work(at: number | null, working: boolean): void {
    if (at === null) return;
    const last = this.state.said;
    if (last !== null && at > last && working) this.#addWork(last, at);
    if (last === null || at > last) this.state.said = at;
  }

  /** Working time from `from` to `to`, on the local days it falls in. */
  #addWork(from: number, to: number): void {
    for (let start = from; start < to; ) {
      const end = Math.min(to, startOfDay(nextDay(dayOf(start))) ?? to);
      if (end <= start) break;
      const ms = end - start;
      const day = this.#day(start);
      this.delta.agentMs += ms;
      day.agentMs += ms;
      this.#spend(start).workMs += ms;
      if (this.#main) {
        this.delta.workMs += ms;
        day.workMs += ms;
      }
      start = end;
    }
  }

  /** Ends the pass: the reply being read so far counts as the latest one. */
  finish(): Delta {
    this.#flushMessage();
    if (this.#cache?.changed) this.delta.cache = this.#cache.mark;
    return this.delta;
  }

  #day(at: number): DayDelta {
    const key = dayOf(at);
    let day = this.delta.days.get(key);
    if (!day) {
      day = {
        activeMs: 0,
        workMs: 0,
        agentMs: 0,
        turns: 0,
        prompts: 0,
        firstAt: null,
        lastAt: null,
      };
      this.delta.days.set(key, day);
    }
    return day;
  }

  #clock(at: number): void {
    const d = this.delta;
    d.startedAt = d.startedAt === null ? at : Math.min(d.startedAt, at);
    d.endedAt = d.endedAt === null ? at : Math.max(d.endedAt, at);
    const day = this.#day(at);
    day.firstAt = day.firstAt === null ? at : Math.min(day.firstAt, at);
    day.lastAt = day.lastAt === null ? at : Math.max(day.lastAt, at);
    const last = this.state.lastAt;
    if (last !== null && at > last) {
      const gap = at - last;
      if (gap <= ACTIVE_GAP_MS) {
        d.activeMs += gap;
        day.activeMs += gap;
      }
      if (gap >= IDLE_GAP_MS && this.state.prompted) {
        this.#event({ at: last, kind: 'idle', text: null, detail: { ms: gap } });
      }
    }
    if (last === null || at > last) this.state.lastAt = at;
  }

  #record(record: TranscriptRecord, at: number): void {
    switch (record.kind) {
      case 'prompt':
        if (this.#main) this.#prompt(record.text, record.command, record.queued, at);
        return;
      case 'assistant':
        if (record.messageId === null || record.messageId !== this.state.lastMessageId) {
          this.state.lastMessageId = record.messageId;
          if (this.#main && record.model && !record.model.startsWith('<')) {
            this.delta.models[record.model] = (this.delta.models[record.model] ?? 0) + 1;
          }
        }
        this.#usage(record.messageId, record.model, record.usage, at);
        return;
      case 'text':
        if (this.#main) this.#text(record.messageId, record.text, at);
        return;
      case 'tool':
        this.#tool(record.id, record.name, record.input, at);
        return;
      case 'result':
        this.#result(
          record.toolUseId,
          record.isError,
          record.denied,
          record.output,
          record.meta,
          at,
        );
        return;
      case 'pr-link': {
        const pr = pullRequestOf(record.url);
        if (pr) this.#ref('pr', pr.url, null, at);
        return;
      }
      case 'turn':
        // Counted as a turn; its duration is not working time (see the note at the top).
        if (this.#main) {
          this.delta.turns++;
          this.#day(at).turns++;
          this.#endTurn();
        }
        return;
      case 'recap':
        if (this.#main) this.delta.recap = { at, text: excerpt(record.text, MAX.recap) };
        return;
      case 'interrupt':
        if (this.#main) this.#interrupt(at);
        return;
      case 'command':
        if (this.#main) this.#command(record.name, record.queued, at);
        return;
      case 'compact':
        // Followed by the cache tracker, and kept with its time (see line()).
        return;
    }
  }

  /**
   * A slash command run. One typed while the agent was busy can be recorded twice (queued, then
   * as a user line), as prompts can: then the second is not counted.
   */
  #command(name: string, queued: boolean, at: number): void {
    if (HOUSEKEEPING.has(name)) return;
    if (!this.state.commands) this.state.commands = [];
    const recent = this.state.commands;
    const repeat = recent.some(
      ([n, t, q]) => n === name && (q || queued) && Math.abs(at - t) <= DUPLICATE_WINDOW_MS,
    );
    recent.push([name, at, queued]);
    if (recent.length > RECENT_PROMPTS) recent.splice(0, recent.length - RECENT_PROMPTS);
    if (!repeat) this.#skillUse('command', name, at);
  }

  /** One use of a skill or a slash command, by name as it was started (`plugin:name` too). */
  #skillUse(via: SkillUseDelta['via'], raw: string, at: number): void {
    const name = raw.trim().replace(/^\//, '').slice(0, MAX.skill);
    if (!name) return;
    const key = `${via}\0${name}`;
    const use = this.delta.skills.get(key) ?? { via, name, uses: 0, firstAt: null, lastAt: null };
    use.uses++;
    use.firstAt = use.firstAt === null ? at : Math.min(use.firstAt, at);
    use.lastAt = use.lastAt === null ? at : Math.max(use.lastAt, at);
    this.delta.skills.set(key, use);
  }

  /**
   * Tokens of one reply. Its lines repeat the reply's usage (older Claude Code
   * wrote growing figures as it streamed), so each field counts its largest
   * value once, however the reply's lines fall across passes.
   */
  #usage(messageId: string | null, model: string | null, usage: Usage | null, at: number): void {
    if (!usage || !model || model.startsWith('<')) return;
    const prior = this.state.usage;
    const same = prior !== null && messageId !== null && prior.id === messageId;
    const counted = same ? prior.counted : [];
    const was = (i: number) => counted[i] ?? 0;
    // Writes the line does not split by lifetime count as five-minute ones.
    const w1h = usage.cacheWrite1h ?? 0;
    const w5m = usage.cacheWrite5m ?? Math.max(0, usage.cacheWrite - w1h);
    const fields = [
      usage.input,
      usage.output,
      usage.cacheRead,
      usage.cacheWrite,
      w5m,
      w1h,
      usage.webSearch ?? 0,
    ];
    const now = fields.map((n, i) => Math.max(was(i), n));
    const add = now.map((n, i) => n - was(i));
    const key = `${dayOf(at)}\0${model}\0${this.#main ? 0 : 1}`;
    const row = this.delta.usage.get(key) ?? {
      replies: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    };
    if (!same) row.replies++;
    row.input += add[0] ?? 0;
    row.output += add[1] ?? 0;
    row.cacheRead += add[2] ?? 0;
    row.cacheWrite += add[3] ?? 0;
    this.delta.usage.set(key, row);

    const rate = rateOf(model, usage);
    this.state.spendKey = { model, rate };
    // The cache had expired when this reply came longer after the last one than the lifetime that
    // one's writes had (an hour, else five minutes): what it writes is the context written again.
    const last = this.state.lastReply ?? null;
    const rewrite = same
      ? (prior?.rewrite ?? false)
      : last !== null && at - last.at > last.lifetimeMs;
    const lifetimeMs = w1h > 0 ? 3_600_000 : w5m > 0 ? 300_000 : (last?.lifetimeMs ?? 300_000);
    if (!same || at > (last?.at ?? 0)) this.state.lastReply = { at, lifetimeMs };
    const spend = this.#spend(at);
    if (!same) spend.replies++;
    spend.input += add[0] ?? 0;
    spend.output += add[1] ?? 0;
    spend.cacheRead += add[2] ?? 0;
    spend.cacheWrite5m += add[4] ?? 0;
    spend.cacheWrite1h += add[5] ?? 0;
    if (rewrite) spend.cacheRewrite += (add[4] ?? 0) + (add[5] ?? 0);
    spend.webSearch += add[6] ?? 0;
    this.state.usage = { id: messageId, counted: now, ...(rewrite ? { rewrite } : {}) };
  }

  /** This transcript's spending on the day of `at`, with the model and rate of its latest reply. */
  #spend(at: number): SpendDelta {
    const { model, rate } = this.state.spendKey ?? { model: '', rate: '' };
    const key = `${dayOf(at)}\0${model}\0${rate}`;
    let row = this.delta.spend.get(key);
    if (!row) {
      row = noSpend();
      this.delta.spend.set(key, row);
    }
    return row;
  }

  /** The agent's turn is over: its last substantial reply becomes a report. */
  #endTurn(): void {
    this.#flushMessage();
    this.state.msg = null;
    const { turn } = this.state;
    if (turn.report) this.delta.reports.push({ ...turn.report, turnAt: turn.at });
    this.state.turn = { at: null, report: null };
  }

  #interrupt(at: number): void {
    const key = `interrupt:${at}`;
    this.#decide({ key, kind: 'interrupt', at, outcome: 'interrupted' });
    this.state.interrupt = { key, at };
    this.#endTurn();
    this.state.calls = [];
  }

  #decide(change: Partial<DecisionDelta> & { key: string; kind: DecisionKind }): void {
    const prior = this.delta.decisions.get(change.key);
    const next: DecisionDelta = prior ?? {
      key: change.key,
      kind: change.kind,
      askedAt: null,
      at: null,
      outcome: null,
      tool: null,
      text: null,
      action: null,
      feedback: null,
      questions: null,
      answers: null,
      notes: null,
      plan: null,
      agentId: this.options.agentId,
      drop: false,
    };
    for (const [field, value] of Object.entries(change)) {
      if (value !== undefined) Object.assign(next, { [field]: value });
    }
    this.delta.decisions.set(change.key, next);
  }

  /** Forgets an open tool call and hands it back. */
  #resolve(toolUseId: string): OpenCall | null {
    const calls = this.state.calls;
    const i = calls.findIndex((c) => c[0] === toolUseId);
    if (i < 0) return null;
    return calls.splice(i, 1)[0] ?? null;
  }

  #prompt(text: string, command: string | null, queued: boolean, at: number): void {
    if (command && HOUSEKEEPING.has(command)) return;
    // A prompt typed while the agent was busy can be recorded twice: once
    // queued, once as a user line. Only then is a repeat dropped. The state
    // keeps a hash, never the prompt itself.
    const key = fnv1a(text.trim());
    const recent = this.state.recent;
    const repeat = recent.some(
      ([k, t, q]) => k === key && (q || queued) && Math.abs(at - t) <= DUPLICATE_WINDOW_MS,
    );
    if (repeat) return;
    this.state.prompted = true;
    recent.push([key, at, queued]);
    if (recent.length > RECENT_PROMPTS) recent.splice(0, recent.length - RECENT_PROMPTS);
    if (!queued) {
      // A new turn: whatever the last one left open is over.
      this.#endTurn();
      this.state.turn.at = at;
      this.state.calls = [];
    }
    const interrupt = this.state.interrupt;
    if (interrupt && at - interrupt.at <= CORRECTION_WINDOW_MS) {
      this.#decide({
        key: interrupt.key,
        kind: 'interrupt',
        feedback: excerpt(text, MAX.feedback, { keepLines: true }),
      });
    }
    this.state.interrupt = null;
    this.#day(at).prompts++;
    const d = this.delta;
    d.prompts++;
    d.firstPrompt ??= { at, text: excerpt(text, MAX.firstPrompt, { keepLines: true }) };
    this.#event({
      at,
      kind: 'prompt',
      text: excerpt(text, MAX.prompt),
      detail: queued ? { queued: true } : null,
    });
    this.#mentions(text, at, true);
  }

  #text(messageId: string | null, text: string, at: number): void {
    // The reply in progress is carried in the stored state, so it is kept
    // redacted and clipped like everything else that is stored.
    const keep = (body: string) => excerpt(body, MAX.report, { keepLines: true });
    this.state.turn.at ??= at;
    const msg = this.state.msg;
    if (msg && messageId !== null && msg.id === messageId) {
      if (msg.text.length < MAX.report - 1) msg.text = keep(`${msg.text}\n\n${text}`);
    } else {
      this.#flushMessage();
      this.state.msg = { id: messageId, text: keep(text), at };
    }
    this.#mentions(text, at, false);
  }

  #flushMessage(): void {
    const msg = this.state.msg;
    if (!msg) return;
    const said = { at: msg.at, text: clip(msg.text, MAX.message) };
    if (msg.text.length >= SUBSTANTIAL) {
      this.delta.message = said;
      this.delta.shortMessage = null;
      const report = { at: msg.at, text: msg.text };
      this.state.turn.report = report;
      this.delta.report = { ...report, turnAt: this.state.turn.at };
    } else {
      this.delta.shortMessage = said;
    }
  }

  #mentions(text: string, at: number, fromPrompt: boolean): void {
    for (const key of ticketsIn(text)) this.#ref('ticket', key, null, at);
    for (const url of urlsIn(text)) {
      const pr = pullRequestOf(url);
      if (pr) this.#ref('pr', pr.url, null, at);
      else if (!LOCAL_URL.test(url) && (fromPrompt || !url.includes('…'))) {
        this.#ref('link', excerpt(url, MAX.url), null, at);
      }
    }
  }

  #tool(id: string, name: string, input: Record<string, unknown>, at: number): void {
    const d = this.delta;
    d.tools[name] = (d.tools[name] ?? 0) + 1;
    this.#spend(at).toolCalls++;
    const action = toolAction(name, input);
    this.state.calls.push([id, name, at, action ? excerpt(action, MAX.action) : null]);
    if (this.state.calls.length > MAX_CALLS) this.state.calls.shift();
    if (name === 'Skill') {
      const skill = inputString(input, 'skill');
      if (skill) this.#skillUse('tool', skill, at);
      return;
    }
    if (name === 'AskUserQuestion') {
      this.#ask(id, input, at);
      return;
    }
    if (name === 'ExitPlanMode') {
      const plan = inputString(input, 'plan');
      this.#decide({
        key: id,
        kind: 'plan',
        askedAt: at,
        outcome: 'pending',
        tool: name,
        text: plan ? planTitle(plan) : null,
        plan: optional(plan, MAX.plan, true),
      });
      this.#pend(id, { kinds: ['plan'], at });
      return;
    }
    if (TASK_TOOLS.has(name)) {
      if (this.#main) this.#taskCall(id, name, input, at);
      return;
    }
    const path = editedPath(name, input);
    if (path) {
      const display = displayPath(path, this.state.cwd, this.#home);
      const shown = display === null ? null : excerpt(display, MAX.path);
      if (shown) {
        const file = d.files.get(shown) ?? { edits: 0, created: false, firstAt: at, lastAt: at };
        file.edits++;
        file.firstAt ??= at;
        file.lastAt = at;
        d.files.set(shown, file);
      }
      if (name === 'Write') {
        const line = firstLine(inputString(input, 'content') ?? '');
        if (line) this.#remember(path, excerpt(line, MAX.subject));
        if (shown) this.#pend(id, { kinds: [], at, path: shown });
      }
      return;
    }
    if (isSubagentTool(name)) {
      d.subagents++;
      if (this.#main) {
        const description = inputString(input, 'description');
        const type = inputString(input, 'subagent_type');
        this.#event({
          at,
          kind: 'subagent',
          text: description ? excerpt(description, MAX.label) : null,
          detail: type ? { type } : null,
        });
      }
      return;
    }
    if (name === 'Bash') {
      const command = inputString(input, 'command');
      if (!command) return;
      const { kinds, label } = classifyCommand(command);
      if (kinds.length === 0) return;
      const pending: Pending = { kinds, at };
      if (label) pending.label = label;
      const subject = kinds.includes('commit') ? commitSubject(command, this.state.writes) : null;
      const title = kinds.includes('pr') ? titleOf(command) : null;
      const dir = kinds.includes('commit') ? commitDir(command, this.state.cwd, this.#home) : null;
      if (dir && dir.length <= MAX.path) pending.dir = dir;
      if (subject) pending.subject = excerpt(subject, MAX.subject);
      if (title) pending.title = excerpt(title, MAX.label);
      this.#pend(id, pending);
      return;
    }
    if (PR_TOOL.test(name)) {
      const title = inputString(input, 'title');
      this.#pend(id, { kinds: ['pr'], at, title: title ? excerpt(title, MAX.label) : null });
    }
    for (const key of ['issueIdOrKey', 'issueKey', 'issue_key']) {
      const value = inputString(input, key);
      if (value) for (const ticket of ticketsIn(value)) this.#ref('ticket', ticket, null, at);
    }
  }

  #ask(id: string, input: Record<string, unknown>, at: number): void {
    const questions: StoredQuestion[] = questionsOf(input)
      .slice(0, 8)
      .map((q) => ({
        question: excerpt(q.question, MAX.question),
        header: optional(q.header, 60),
        multiSelect: q.multiSelect,
        options: q.options.slice(0, 12).map((o) => ({
          label: excerpt(o.label, MAX.option),
          description: optional(o.description, MAX.optionDescription),
        })),
      }));
    const first = questions[0]?.question ?? null;
    const more = questions.length > 1 ? ` (+${questions.length - 1} more)` : '';
    this.#decide({
      key: id,
      kind: 'question',
      askedAt: at,
      outcome: 'pending',
      tool: 'AskUserQuestion',
      text: first ? `${clip(first, MAX.action - more.length)}${more}` : null,
      questions,
    });
    this.#pend(id, { kinds: ['question'], at });
  }

  #taskCall(id: string, name: string, input: Record<string, unknown>, at: number): void {
    const text = (key: string, max: number) => optional(inputString(input, key), max);
    if (name === 'TodoWrite') {
      const tasks = todosOf(input).map((todo, i) => ({
        id: todo.id ?? String(i + 1),
        subject: excerpt(todo.content, MAX.task),
        activeForm: optional(todo.activeForm, MAX.task),
        description: null,
        status: taskStatus(todo.status) ?? 'pending',
      }));
      this.delta.tasks.push({ op: 'replace', at, source: 'todos', tasks });
      return;
    }
    if (name === 'TaskCreate') {
      const subject = text('subject', MAX.task);
      if (!subject) return;
      const task: PendingTask = {
        op: 'create',
        subject,
        activeForm: text('activeForm', MAX.task),
        description: text('description', MAX.taskDescription),
      };
      this.#pend(id, { kinds: ['task'], at, task });
    } else if (name === 'TaskUpdate') {
      const raw = input.taskId;
      const taskId = typeof raw === 'number' ? String(raw) : inputString(input, 'taskId');
      if (!taskId) return;
      const task: PendingTask = {
        op: 'update',
        id: taskId,
        status: taskStatus(inputString(input, 'status')),
        subject: text('subject', MAX.task),
        activeForm: text('activeForm', MAX.task),
        description: text('description', MAX.taskDescription),
      };
      this.#pend(id, { kinds: ['task'], at, task });
    } else if (name === 'TaskList') {
      this.#pend(id, { kinds: ['task'], at, task: { op: 'list' } });
    }
  }

  #taskResult(pending: Pending, isError: boolean, output: string, meta: ResultMeta, at: number) {
    const task = pending.task;
    if (!task || isError) return;
    if (task.op === 'create') {
      const id = meta.taskId ?? /^Task #(\S+) created/.exec(output)?.[1] ?? null;
      if (!id) return;
      const { subject, activeForm, description } = task;
      this.delta.tasks.push({
        op: 'create',
        at,
        task: { id, subject, activeForm, description, status: 'pending' },
      });
    } else if (task.op === 'update') {
      this.delta.tasks.push({ ...task, at });
    } else if (meta.tasks) {
      const tasks = meta.tasks.map((t) => ({
        id: t.id,
        subject: excerpt(t.subject, MAX.task),
        activeForm: null,
        description: null,
        status: taskStatus(t.status) ?? 'pending',
      }));
      this.delta.tasks.push({ op: 'replace', at, source: 'tasks', tasks });
    }
  }

  /** The answer to an AskUserQuestion dialog or an ExitPlanMode plan. */
  #reply(
    key: string,
    kind: 'question' | 'plan',
    denied: boolean,
    isError: boolean,
    output: string,
    meta: ResultMeta,
    at: number,
  ): void {
    if (isError && !denied && !meta.decidedBy && output.startsWith('<tool_use_error>')) {
      this.#decide({ key, kind, drop: true });
    } else if (meta.lost) {
      this.#decide({ key, kind, outcome: 'unanswered' });
    } else if (meta.interrupted) {
      this.#decide({ key, kind, at, outcome: 'interrupted' });
    } else if (denied || isError || meta.decidedBy === 'rejected') {
      this.#decide({ key, kind, at, outcome: 'rejected', feedback: feedbackOf(output) });
    } else if (kind === 'question') {
      // Answers are kept under the question as stored, so they meet again on reading.
      const rekey = (map: Record<string, string>, max: number) =>
        Object.fromEntries(
          Object.entries(map).map(([q, a]) => [excerpt(q, MAX.question), excerpt(a, max)]),
        );
      this.#decide({
        key,
        kind,
        at,
        outcome: 'answered',
        answers: rekey(meta.answers ?? answersInText(output), MAX.answer),
        notes: meta.notes ? rekey(meta.notes, MAX.feedback) : null,
      });
    } else {
      const edited = APPROVED_PLAN.exec(output)?.[1];
      this.#decide({
        key,
        kind,
        at,
        outcome: 'approved',
        ...(edited ? { plan: optional(edited, MAX.plan, true) } : {}),
      });
    }
  }

  #pend(id: string, pending: Pending): void {
    const all = this.state.pending;
    all[id] = pending;
    const ids = Object.keys(all);
    for (const old of ids.slice(0, Math.max(0, ids.length - MAX_PENDING))) delete all[old];
  }

  #remember(path: string, line: string): void {
    const writes = this.state.writes.filter(([p]) => p !== path);
    writes.push([path, line]);
    this.state.writes = writes.slice(-MAX_WRITES);
  }

  #result(
    toolUseId: string,
    isError: boolean,
    denied: boolean,
    output: string,
    meta: ResultMeta,
    at: number,
  ): void {
    const call = this.#resolve(toolUseId);
    const asked = this.state.pending[toolUseId]?.kinds;
    if (
      meta.decidedBy !== null ||
      asked?.includes('question') ||
      asked?.includes('plan') ||
      call?.[1] === 'AskUserQuestion' ||
      call?.[1] === 'ExitPlanMode'
    ) {
      this.#waited = true;
    }
    if (call && meta.decidedBy && call[1] !== 'AskUserQuestion' && call[1] !== 'ExitPlanMode') {
      const [, tool, askedAt, action] = call;
      this.#decide({
        key: toolUseId,
        kind: 'permission',
        askedAt,
        at,
        outcome: meta.decidedBy,
        tool,
        action,
        text: action ?? tool,
        feedback: meta.decidedBy === 'rejected' ? feedbackOf(output) : null,
      });
    }
    const pending = this.state.pending[toolUseId];
    if (!pending) return;
    if (pending.path) {
      this.peek(toolUseId, !isError && output.startsWith('File created successfully'));
      return;
    }
    delete this.state.pending[toolUseId];
    if (pending.kinds.includes('question') || pending.kinds.includes('plan')) {
      const kind = pending.kinds.includes('plan') ? 'plan' : 'question';
      this.#reply(toolUseId, kind, denied, isError, output, meta, at);
      return;
    }
    if (pending.kinds.includes('task')) {
      if (!denied) this.#taskResult(pending, isError, output, meta, at);
      return;
    }
    if (denied) return;
    const calledAt = pending.at;
    for (const kind of pending.kinds) {
      if (kind === 'commit') this.#commits(pending, output, isError);
      else if (kind === 'pr') this.#pullRequest(pending, output, isError);
      else if (kind === 'test' || kind === 'build' || kind === 'check') {
        const outcome =
          kind === 'test' ? testOutcome(output, isError) : buildOutcome(output, isError);
        const label = pending.label ?? kind;
        this.#event({
          at: calledAt,
          kind,
          text: label,
          status: outcome.status,
          detail: { passed: outcome.passed, failed: outcome.failed, lastAt: calledAt },
          key: `${kind}:${label}`,
        });
      }
    }
  }

  #commits(pending: Pending, output: string, isError: boolean): void {
    const made = commitsInOutput(output);
    if (made.length === 0) {
      if (isError || /nothing to commit|no changes added to commit|^fatal:|^error:/m.test(output)) {
        return;
      }
      const sha = /^([0-9a-f]{7,12}) \S/m.exec(output)?.[1] ?? null;
      made.push({ branch: this.state.branch, sha: sha ?? '', subject: pending.subject ?? '' });
    }
    for (const commit of made) {
      const subject = commit.subject ? excerpt(commit.subject, MAX.subject) : null;
      const detail: Record<string, string> = {};
      if (commit.branch) detail.branch = commit.branch;
      if (pending.dir) detail.dir = pending.dir;
      this.#event({
        at: pending.at,
        kind: 'commit',
        text: subject,
        ref: commit.sha || null,
        detail: Object.keys(detail).length > 0 ? detail : null,
      });
      if (commit.branch && commit.branch !== 'HEAD') {
        this.#ref('branch', commit.branch, null, pending.at);
      }
      if (subject) for (const key of ticketsIn(subject)) this.#ref('ticket', key, null, pending.at);
    }
  }

  #pullRequest(pending: Pending, output: string, isError: boolean): void {
    if (isError) return;
    const pr = urlsIn(output)
      .map(pullRequestOf)
      .find((p) => p !== null);
    if (!pr) return;
    const title = pending.title ? excerpt(pending.title, MAX.label) : null;
    this.#ref('pr', pr.url, title, pending.at, true);
    this.#event({
      at: pending.at,
      kind: 'pr',
      text: title,
      ref: pr.url,
      detail: { number: pr.number, repo: pr.repo },
    });
    if (title) for (const key of ticketsIn(title)) this.#ref('ticket', key, null, pending.at);
  }

  #ref(kind: RefKind, value: string, label: string | null, at: number | null, created = false) {
    const key = `${kind}\0${value}`;
    const ref = this.delta.refs.get(key);
    if (ref) {
      ref.mentions++;
      ref.created ||= created;
      ref.label ??= label;
      ref.lastAt = at ?? ref.lastAt;
      return;
    }
    this.delta.refs.set(key, { kind, value, label, created, mentions: 1, firstAt: at, lastAt: at });
  }

  #event(e: {
    at: number;
    kind: EventKind;
    text: string | null;
    ref?: string | null;
    status?: RunStatus | null;
    detail?: Record<string, unknown> | null;
    key?: string | null;
  }): void {
    const event: NewEvent = {
      at: e.at,
      kind: e.kind,
      text: e.text,
      ref: e.ref ?? null,
      status: e.status ?? null,
      detail: e.detail ?? null,
      runs: 1,
      key: e.key ?? null,
      agentId: this.options.agentId,
    };
    const d = this.delta;
    const last = d.events.at(-1);
    if (event.key !== null && last?.key === event.key) {
      last.runs++;
      last.status = event.status;
      last.detail = { ...event.detail, lastAt: e.at };
      return;
    }
    const prior = this.state.lastEvent;
    if (event.key !== null && d.events.length === 0 && prior?.key === event.key) {
      const bump = d.bumps.at(-1);
      if (bump?.id === prior.id) {
        bump.runs++;
        bump.status = event.status;
        bump.detail = { ...event.detail, lastAt: e.at };
      } else {
        d.bumps.push({
          id: prior.id,
          at: e.at,
          status: event.status,
          detail: event.detail,
          runs: 1,
        });
      }
      return;
    }
    d.events.push(event);
  }
}
