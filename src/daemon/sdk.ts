// One session run through the Agent SDK: owns its one long-lived query() and the `claude` child
// under it, the prompts not read yet, the last messages and the requests that wait for an answer.
//
// sdk-sessions.ts holds one for each such session that runs. Everything outside comes in by the
// constructor: no store, no socket, no process-wide handler. What goes wrong here (the SDK
// rejects or ends by itself, the child dies, a callback throws) ends in one onExit and in the
// state's `error`, and never reaches the daemon's other sessions as an unhandled rejection.
import { spawn } from 'node:child_process';
import { randomUUID, type UUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type {
  ElicitationResult,
  Options,
  PermissionMode,
  PermissionResult,
  Query,
  SDKMessage,
  SDKResultMessage,
  SDKUserMessage,
  SpawnedProcess,
  SpawnOptions,
  UserDialogResult,
} from '@anthropic-ai/claude-agent-sdk';
import type { AgentSdk } from '../core/agent/driver.ts';
import { SDK_NO_BYPASS } from '../core/agent/session-options.ts';
import { clip, redact } from '../core/redact.ts';
import { isRefusalChoice, REFUSAL_DIALOG } from '../shared/refusal.ts';
import { MODEL_NAME } from './protocol.ts';

/**
 * How many messages are kept for a server that attaches later, and how large they may be together
 * (their JSON). A text delta is about 400 bytes, so a long turn fits by either bound.
 */
export const RING_COUNT = 4000;
export const RING_BYTES = 4 * 1024 * 1024;
/** close(): how long the query may take to end once its input has ended. */
export const CLOSE_MS = 5000;
/** Then how long after the abort, in which the SDK gives the child about 2 s before it signals it. */
export const ABORT_MS = 5000;
/** Then how long after SIGKILL before the runtime gives up on them. */
export const KILL_MS = 2000;
/** Settled requests remembered, to say why a late answer is refused. */
const SETTLED = 200;
/** Kept of the end of the child's standard error, for the words of its death. */
const STDERR_CHARS = 4000;
const WORDS_CHARS = 500;

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null;

export type Done = { ok: true } | { ok: false; why: string };
const refused = (why: string): { ok: false; why: string } => ({ ok: false, why });

// ----------------------------------------------------------------- the ring

export interface Relayed {
  /** 1 for the runtime's first message, then one more for each. */
  seq: number;
  message: SDKMessage;
}

export interface Backlog {
  /**
   * Messages after the asked-for one are gone from the ring (or the number is another runtime's):
   * read the transcript for them. `messages` is then everything still kept.
   */
  gap: boolean;
  /** The last message's number, 0 before the first. */
  last: number;
  messages: Relayed[];
}

/** The last messages, by count and by bytes; each is kept once, as the object it arrived as. */
export class MessageRing {
  readonly #count: number;
  readonly #limit: number;
  #kept: (Relayed & { bytes: number })[] = [];
  #bytes = 0;
  #last = 0;
  /** The newest message no longer kept. */
  #dropped = 0;

  constructor(count = RING_COUNT, bytes = RING_BYTES) {
    this.#count = count;
    this.#limit = bytes;
  }

  add(message: SDKMessage): number {
    this.#last += 1;
    const bytes = Buffer.byteLength(JSON.stringify(message));
    this.#kept.push({ seq: this.#last, message, bytes });
    this.#bytes += bytes;
    while (this.#kept.length > this.#count || this.#bytes > this.#limit) {
      const gone = this.#kept.shift();
      if (!gone) break;
      this.#bytes -= gone.bytes;
      this.#dropped = gone.seq;
    }
    return this.#last;
  }

  /** The messages after `seq`; 0 asks for all. */
  since(seq: number): Backlog {
    const gap = !(seq >= this.#dropped && seq <= this.#last);
    return {
      gap,
      last: this.#last,
      messages: this.#kept
        .filter((kept) => gap || kept.seq > seq)
        .map((kept) => ({ seq: kept.seq, message: kept.message })),
    };
  }
}

// ------------------------------------------------------------- what goes in

export type PromptContent = SDKUserMessage['message']['content'];
/** `next`: in the running turn once its tool calls finish, else the next turn. `now` interrupts. */
export type PromptPriority = 'next' | 'now';

export interface Push {
  content: PromptContent;
  /** Absent: `next` while a turn runs, else none. */
  priority?: PromptPriority;
  uuid?: string;
}

/** A prompt the SDK has not read yet. */
export interface QueuedPrompt {
  uuid: string;
  priority: PromptPriority | null;
  content: PromptContent;
  at: number;
}

interface Entry {
  message: SDKUserMessage & { uuid: UUID };
  at: number;
}

const UUID_FORM = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isUuid = (value: string): value is UUID => UUID_FORM.test(value);

const READ_ALREADY = 'no such prompt is waiting: it was read, withdrawn or never sent';

/**
 * What Claude Code says of a prompt it was given: `queued` while it waits in its own queue, then
 * `started`, `completed` or `cancelled`. The SDK hands the line on; its types (0.3.337) lack it.
 */
function lifecycleOf(message: unknown): { uuid: string; waits: boolean } | null {
  const said = obj(message);
  if (said?.type !== 'command_lifecycle' || typeof said.command_uuid !== 'string') return null;
  return { uuid: said.command_uuid, waits: said.state === 'queued' };
}

/** The SDK's call that takes a prompt back from Claude Code's queue, which its types lack too. */
function takeBackOf(query: Query | null): ((uuid: string) => Promise<boolean>) | null {
  const call: unknown = query && Reflect.get(query, 'cancelAsyncMessage');
  if (typeof call !== 'function') return null;
  return async (uuid) => (await Reflect.apply(call, query, [uuid])) === true;
}

// ------------------------------------------------------------- the requests

/**
 * What waits for an answer: a tool call (canUseTool), an MCP server's own question, or a dialog of
 * Claude Code's own.
 */
export interface HeldRequest {
  requestId: string;
  kind: 'tool' | 'elicitation' | 'dialog';
  /** The tool; for an elicitation, the MCP server that asks; for a dialog, its kind. */
  tool: string;
  /** The tool's input; for an elicitation, the SDK's whole request; for a dialog, its payload. */
  input: Record<string, unknown>;
  /** Everything the SDK said beside the input, keys its types do not name included; no `signal`. */
  options: Record<string, unknown>;
  arrivedAt: number;
}

/** `cancelled`: Claude Code withdrew it. `lost`: the session ended first. */
export type Settled = 'answered' | 'cancelled' | 'lost';

const LATE: Record<Settled, string> = {
  answered: 'This request was answered already.',
  cancelled: 'Claude Code withdrew this request.',
  lost: 'The session ended before this request was answered.',
};
const DENIED = 'The owner denied this.';

interface Held {
  request: HeldRequest;
  /** Gives the SDK an answer; or why it is none, and the request stays held. */
  answer(result: unknown): string | null;
  /** Gives the SDK a refusal, as nobody answered. */
  none(how: 'cancelled' | 'lost'): void;
  unlisten(): void;
}

/** How a kind of request reads its answer, and what it says when there is none. */
interface Answers<T extends object> {
  read(result: unknown): T | string;
  none(how: 'cancelled' | 'lost'): T;
}

const allows = (said: Obj): said is Obj & Extract<PermissionResult, { behavior: 'allow' }> =>
  said.behavior === 'allow';
const denies = (said: Obj): said is Obj & Extract<PermissionResult, { behavior: 'deny' }> =>
  said.behavior === 'deny';

/** Checked for its shape only: whether it may be allowed is the server's to decide. */
const permission = (input: Record<string, unknown>): Answers<PermissionResult> => ({
  read(result) {
    const said = obj(result);
    if (said && allows(said)) {
      if (said.updatedInput != null && !obj(said.updatedInput)) {
        return 'updatedInput is not an object';
      }
      if (said.updatedPermissions !== undefined && !Array.isArray(said.updatedPermissions)) {
        return 'updatedPermissions is not a list';
      }
      return { ...said, updatedInput: said.updatedInput ?? input };
    }
    if (said && denies(said)) {
      return { ...said, message: typeof said.message === 'string' ? said.message : DENIED };
    }
    return "an answer's behavior is allow or deny";
  },
  none: (how) =>
    how === 'lost'
      ? { behavior: 'deny', message: 'The session was stopped.', interrupt: true }
      : { behavior: 'deny', message: 'The request was withdrawn.' },
});

const elicited = (said: Obj): said is Obj & ElicitationResult =>
  (said.action === 'accept' || said.action === 'decline' || said.action === 'cancel') &&
  (said.content == null || obj(said.content) !== null);

const elicitation: Answers<ElicitationResult> = {
  read(result) {
    const said = obj(result);
    return said && elicited(said)
      ? said
      : "an elicitation's answer has an action (accept, decline or cancel) and its content";
  },
  none: () => ({ action: 'cancel' }),
};

/** The dialogs Vitrine draws. Claude Code asks no other, and does without where it would. */
const DIALOGS = [REFUSAL_DIALOG];

const dialog: Answers<UserDialogResult> = {
  read(result) {
    const said = obj(result);
    if (said?.behavior === 'cancelled') return { behavior: 'cancelled' };
    return said?.behavior === 'completed' && isRefusalChoice(said.result)
      ? { behavior: 'completed', result: said.result }
      : "a dialog's answer is completed with one of its choices, or cancelled";
  },
  none: () => ({ behavior: 'cancelled' }),
};

// -------------------------------------------------------------- the control

/** The query's methods that `control` relays; every other name is refused. */
export const CONTROLS = [
  'interrupt',
  'setPermissionMode',
  'setModel',
  'stopTask',
  'supportedCommands',
  'getContextUsage',
  'rewindFiles',
] as const;

export type Controlled = { ok: true; value: unknown } | { ok: false; why: string };

/** `interrupted: false`: nothing ran. `stillQueued`: prompts the CLI read that still run after it. */
export type Interrupted =
  | { ok: true; value: { interrupted: boolean; why?: string; stillQueued?: string[] } }
  | { ok: false; why: string };

const MODES: readonly PermissionMode[] = ['default', 'acceptEdits', 'plan', 'dontAsk', 'auto'];

/** Files change under Claude's hands while it works: they are put back between two turns only. */
const REWIND_WORKS = 'Claude is working in this session: its files are put back between two turns.';
/** Whether a control only reads: nobody did something in the session. */
export const readsOnly = (method: string, args: readonly unknown[]): boolean =>
  method === 'supportedCommands' ||
  method === 'getContextUsage' ||
  (method === 'rewindFiles' && obj(args[1])?.dryRun === true);

/** The call a control asks for, or why there is none. */
function controlCall(
  method: string,
  [first, second]: readonly unknown[],
): ((query: Query) => Promise<unknown>) | string {
  switch (method) {
    case 'setPermissionMode': {
      if (first === 'bypassPermissions') return SDK_NO_BYPASS;
      const mode = MODES.find((known) => known === first);
      return mode ? (query) => query.setPermissionMode(mode) : `not a permission mode: ${first}`;
    }
    case 'setModel': {
      if (first == null) return (query) => query.setModel();
      if (typeof first !== 'string' || !MODEL_NAME.test(first)) return `not a model name: ${first}`;
      const model = first;
      return (query) => query.setModel(model);
    }
    case 'stopTask': {
      if (typeof first !== 'string' || !first) return 'stopTask takes a task id';
      const task = first;
      return (query) => query.stopTask(task);
    }
    case 'supportedCommands':
      return (query) => query.supportedCommands();
    case 'getContextUsage': {
      const detail = obj(first)?.detail;
      if (detail !== 'summary' && detail !== 'full') return (query) => query.getContextUsage();
      return (query) => query.getContextUsage({ detail });
    }
    case 'rewindFiles': {
      if (typeof first !== 'string' || !isUuid(first)) return 'rewindFiles takes a message’s uuid';
      // Said in so many words, either way: left out, files would change.
      const dryRun = obj(second)?.dryRun;
      if (typeof dryRun !== 'boolean') return 'rewindFiles takes dryRun as true or false';
      return (query) => query.rewindFiles(first, { dryRun });
    }
    default:
      return `not a control of a session: ${method}`;
  }
}

// -------------------------------------------------------------- the outside

/** The `claude` child as the SDK takes it, with what else is read of it when it is there. */
export interface RuntimeChild extends SpawnedProcess {
  readonly pid?: number;
  readonly stderr?: Readable | null;
}

export interface RuntimeClock {
  now(): number;
  /** Runs `then` after `ms`; the answer cancels it. */
  after(ms: number, then: () => void): () => void;
}

export const systemClock: RuntimeClock = {
  now: () => Date.now(),
  after(ms, then) {
    const timer = setTimeout(then, ms);
    return () => clearTimeout(timer);
  },
};

const spawnClaude = ({ command, args, cwd, env, signal }: SpawnOptions): RuntimeChild =>
  spawn(command, args, {
    cwd,
    env,
    signal,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

export interface RuntimeState {
  /** A turn runs: from a prompt being read, or Claude writing, until its result. */
  turn: boolean;
  /** Requests waiting for an answer. */
  pending: number;
  /** Prompts the SDK has not read: which, `queued()` says. */
  queued: number;
  mode: string | null;
  model: string | null;
  /** The Claude session; another one after /clear. */
  sessionId: string | null;
  /** The last failure in words, a turn's or the session's; null once a turn ends without one. */
  error: string | null;
  /** The `claude` child's, while it lives. */
  pid: number | null;
  /** The last assistant text that was finished. */
  lastText: string | null;
}

export interface RuntimeExit {
  /** closed: as asked. died: the child ended unasked. failed: anything else, in `error`. */
  how: 'closed' | 'failed' | 'died';
  error: string | null;
  /** The child's exit, when it was seen. */
  code: number | null;
  signal: string | null;
  /** What it took beyond the end of the input. */
  forced: 'abort' | 'signal' | null;
  /** The child's pid when it was still not seen to end after the last signal. */
  left: number | null;
}

/** A callback may be async: its rejection counts as a throw, which ends the runtime (`failed`). */
type Told = void | Promise<void>;

export interface RuntimeHost {
  /** Loads the Agent SDK: driver.ts's loadSdk, or a fake. */
  load(): Promise<Pick<AgentSdk, 'query'>>;
  /** Every message of the query, unchanged, with its number (see `since`). */
  onMessage(message: SDKMessage, seq: number): Told;
  onRequest(request: HeldRequest): Told;
  /** Once for each request, however it ended. */
  onSettled(requestId: string, how: Settled): Told;
  onState(state: RuntimeState): Told;
  /** Once, last: no other callback follows. */
  onExit(exit: RuntimeExit): Told;
  clock?: RuntimeClock;
  /** Starts the child when the options name no spawnClaudeCodeProcess of their own. */
  spawn?(options: SpawnOptions): RuntimeChild;
}

export interface RuntimeStart {
  /** The hosted session's id. */
  id: string;
  /** sessionOptions' (src/core/agent/session-options.ts). */
  options: Options;
  /** The first prompt, or null to wait for one. */
  first: SDKUserMessage | null;
}

/** Why the runtime ends; the first one counts. */
type Cause =
  | { by: 'asked' }
  | { by: 'host'; words: string }
  /** The query ended: with an error's words, or by itself. */
  | { by: 'query'; words: string | null }
  | { by: 'child' };

interface ChildExit {
  code: number | null;
  signal: string | null;
  /** It never started. */
  error?: Error;
}

/** An error's words, redacted and short: fit for the owner and the log. */
export function wordsOf(error: unknown): string {
  let words: string;
  try {
    words = error instanceof Error ? error.message : String(error);
  } catch {
    words = '';
  }
  return clip(redact(words.trim()), WORDS_CHARS) || 'It failed without saying why.';
}

/** Why a turn failed, or null: a turn that was interrupted did not. */
function turnError(result: SDKResultMessage): string | null {
  if (result.terminal_reason?.startsWith('aborted_')) return null;
  if (result.subtype === 'success') {
    return result.is_error ? wordsOf(result.result || 'The turn failed.') : null;
  }
  // The diagnostic lines are the CLI's own, for its makers.
  const said = (result.errors ?? []).filter((line) => !line.startsWith('[ede_diagnostic]'));
  return wordsOf(said.join('\n') || `The turn ended early: ${result.subtype}`);
}

// -------------------------------------------------------------- the runtime

export class SdkRuntime {
  readonly id: string;
  readonly #given: Options;
  readonly #host: RuntimeHost;
  readonly #clock: RuntimeClock;
  readonly #abort: AbortController;
  readonly #ring = new MessageRing();

  #opening: Promise<void> | null = null;
  #query: Query | null = null;
  /** No query runs: before start() and after its end. */
  #queryOver = true;
  #child: RuntimeChild | null = null;
  #childExit: ChildExit | null = null;
  #stderr = '';

  #queue: Entry[] = [];
  /** Read by the SDK while a turn ran, and waiting in Claude Code's own queue since. */
  #handed: Entry[] = [];
  /** Claude Code says what becomes of each prompt, so what it was handed is known to wait. */
  #saysLifecycle = false;
  #inputOver = false;
  #wakeInput: (() => void) | null = null;

  readonly #held = new Map<string, Held>();
  readonly #settled = new Map<string, Settled>();

  #turn = false;
  #mode: string | null = null;
  #model: string | null = null;
  #sessionId: string | null = null;
  #error: string | null = null;
  #lastText: string | null = null;
  #told: RuntimeState;

  #cause: Cause | null = null;
  #forced: RuntimeExit['forced'] = null;
  #exit: RuntimeExit | null = null;
  #onGone: (() => void) | null = null;
  readonly #over: Promise<RuntimeExit>;
  #resolveOver: (exit: RuntimeExit) => void = () => {};

  constructor({ id, options, first }: RuntimeStart, host: RuntimeHost) {
    this.id = id;
    this.#given = options;
    this.#host = host;
    this.#clock = host.clock ?? systemClock;
    this.#abort = options.abortController ?? new AbortController();
    if (first) {
      const message = { ...first, uuid: first.uuid ?? randomUUID() };
      this.#queue.push({ message, at: this.#clock.now() });
    }
    this.#over = new Promise((resolve) => {
      this.#resolveOver = resolve;
    });
    this.#told = this.state();
  }

  /**
   * Opens the query. Resolves once it is open, or could not be (`exit` and onExit then say why);
   * never rejects. A second call joins the first.
   */
  start(): Promise<void> {
    this.#opening ??= this.#open();
    return this.#opening;
  }

  /** How it ended; null while it has not. */
  get exit(): RuntimeExit | null {
    return this.#exit;
  }

  state(): RuntimeState {
    return {
      turn: this.#turn,
      pending: this.#held.size,
      queued: this.#handed.length + this.#queue.length,
      mode: this.#mode,
      model: this.#model,
      sessionId: this.#sessionId,
      error: this.#error,
      pid: this.#childExit || this.#exit ? null : (this.#child?.pid ?? null),
      lastText: this.#lastText,
    };
  }

  /** The messages after `seq`, for a server that attaches later. */
  since(seq: number): Backlog {
    return this.#ring.since(seq);
  }

  // ------------------------------------------------------------- prompts

  /** Queues a prompt for the SDK, which reads it as soon as it asks for the next one. */
  push({ content, priority, uuid }: Push): { ok: true; uuid: string } | { ok: false; why: string } {
    if (this.#cause) return refused('The session has ended.');
    if (typeof content === 'string' ? !content.trim() : !(Array.isArray(content) && content[0])) {
      return refused('nothing to send');
    }
    if (priority !== undefined && priority !== 'next' && priority !== 'now') {
      return refused(`not a priority: ${priority}`);
    }
    const id = uuid ?? randomUUID();
    if (!isUuid(id)) return refused(`not a uuid: ${id}`);
    if (this.#waiting().some((entry) => entry.message.uuid === id))
      return refused('queued already');
    const urgency = priority ?? (this.#turn ? 'next' : null);
    const entry: Entry = {
      message: {
        type: 'user',
        message: { role: 'user', content },
        parent_tool_use_id: null,
        uuid: id,
        ...(urgency ? { priority: urgency } : {}),
      },
      at: this.#clock.now(),
    };
    const behind = this.#queue.findIndex((queued) => queued.message.priority !== 'now');
    if (urgency === 'now' && behind >= 0) this.#queue.splice(behind, 0, entry);
    else this.#queue.push(entry);
    this.#changed();
    this.#wakeInput?.();
    return { ok: true, uuid: id };
  }

  /** What Claude has not taken up, the oldest first: in Claude Code's queue, then in this one. */
  #waiting(): Entry[] {
    return [...this.#handed, ...this.#queue];
  }

  /** The prompts Claude has not taken up yet. */
  queued(): QueuedPrompt[] {
    return this.#waiting().map(({ message, at }) => ({
      uuid: message.uuid,
      priority: message.priority === 'now' || message.priority === 'next' ? message.priority : null,
      content: message.message.content,
      at,
    }));
  }

  /** Takes back a prompt Claude has not taken up yet; Claude Code is asked for one it holds. */
  async withdraw(uuid: string): Promise<Done> {
    const at = this.#queue.findIndex((entry) => entry.message.uuid === uuid);
    if (at >= 0) {
      this.#queue.splice(at, 1);
      this.#changed();
      return { ok: true };
    }
    if (!this.#handed.some((entry) => entry.message.uuid === uuid)) return refused(READ_ALREADY);
    const said = await this.#ask(async (query) => (await takeBackOf(query)?.(uuid)) ?? false);
    if (!said.ok) return said;
    if (!said.value) return refused(READ_ALREADY);
    this.#takenUp(uuid);
    return { ok: true };
  }

  /** One that waited in Claude Code's queue no longer does. */
  #takenUp(uuid: string): void {
    const left = this.#handed.filter((entry) => entry.message.uuid !== uuid);
    if (left.length === this.#handed.length) return;
    this.#handed = left;
    this.#changed();
  }

  async *#input(): AsyncGenerator<SDKUserMessage, void> {
    while (!this.#inputOver) {
      const entry = this.#queue.shift();
      if (entry) {
        // Handed over in a turn it waits there until that turn takes it up, or the next one.
        if (this.#turn && this.#saysLifecycle && takeBackOf(this.#query)) this.#handed.push(entry);
        this.#turn = true;
        this.#changed();
        yield entry.message;
        continue;
      }
      await new Promise<void>((resolve) => {
        this.#wakeInput = resolve;
      });
      this.#wakeInput = null;
    }
  }

  // ------------------------------------------------------------- requests

  /** The requests that wait, oldest first. */
  pending(): HeldRequest[] {
    return [...this.#held.values()].map((held) => held.request);
  }

  /**
   * Answers a held request: a PermissionResult for a tool (an allow without updatedInput gets the
   * request's own), an ElicitationResult for an elicitation. One that does not fit is refused and
   * the request stays held.
   */
  answer(requestId: string, result: unknown): Done {
    const held = this.#held.get(requestId);
    if (!held) {
      const how = this.#settled.get(requestId);
      return refused(how ? LATE[how] : 'No such request.');
    }
    const why = held.answer(result);
    if (why) return refused(why);
    this.#release(held, 'answered');
    return { ok: true };
  }

  #hold<T extends object>(
    asked: Pick<HeldRequest, 'kind' | 'tool' | 'input' | 'options'>,
    signal: AbortSignal,
    answers: Answers<T>,
  ): Promise<T> {
    if (this.#cause) return Promise.resolve(answers.none('lost'));
    if (signal.aborted) return Promise.resolve(answers.none('cancelled'));
    const named = asked.options.requestId;
    const requestId =
      typeof named === 'string' && named && !this.#held.has(named) ? named : randomUUID();
    const request: HeldRequest = { requestId, ...asked, arrivedAt: this.#clock.now() };
    return new Promise<T>((resolve) => {
      const withdrawn = () => this.#unanswered(requestId, 'cancelled');
      signal.addEventListener('abort', withdrawn, { once: true });
      this.#held.set(requestId, {
        request,
        answer(result) {
          const read = answers.read(result);
          if (typeof read === 'string') return read;
          resolve(read);
          return null;
        },
        none: (how) => resolve(answers.none(how)),
        unlisten: () => signal.removeEventListener('abort', withdrawn),
      });
      this.#tell(() => this.#host.onRequest(request));
      this.#changed();
    });
  }

  #unanswered(requestId: string, how: 'cancelled' | 'lost'): void {
    const held = this.#held.get(requestId);
    if (!held) return;
    held.none(how);
    this.#release(held, how);
  }

  #release({ request: { requestId }, unlisten }: Held, how: Settled): void {
    unlisten();
    this.#held.delete(requestId);
    this.#settled.set(requestId, how);
    const [oldest] = this.#settled.keys();
    if (this.#settled.size > SETTLED && oldest !== undefined) this.#settled.delete(oldest);
    this.#tell(() => this.#host.onSettled(requestId, how));
    this.#changed();
  }

  // -------------------------------------------------------------- control

  /** Relays one of CONTROLS with its arguments; never rejects. */
  async control(method: string, args: readonly unknown[] = []): Promise<Controlled> {
    if (method === 'interrupt') return this.interrupt();
    const call = controlCall(method, args);
    const changesFiles = method === 'rewindFiles' && !readsOnly(method, args);
    if (changesFiles && (this.#turn || this.#waiting().length > 0)) return refused(REWIND_WORKS);
    return typeof call === 'string' ? refused(call) : this.#ask(call);
  }

  /** Interrupts the running turn, whose `result` still follows; with none, says so. */
  async interrupt(): Promise<Interrupted> {
    if (!this.#turn) return { ok: true, value: { interrupted: false, why: 'no turn runs' } };
    const said = await this.#ask((query) => query.interrupt());
    if (!said.ok) return said;
    const stillQueued = said.value?.still_queued;
    return { ok: true, value: { interrupted: true, ...(stillQueued ? { stillQueued } : {}) } };
  }

  async #ask<T>(
    call: (query: Query) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; why: string }> {
    const query = this.#query;
    if (!query || this.#cause) return refused('The session does not run.');
    try {
      return await Promise.race([
        call(query).then((value) => ({ ok: true as const, value })),
        this.#over.then(() => refused('The session ended first.')),
      ]);
    } catch (error) {
      return refused(wordsOf(error));
    }
  }

  // ------------------------------------------------------------ the query

  async #open(): Promise<void> {
    if (this.#cause) return;
    this.#queryOver = false;
    try {
      const sdk = await this.#host.load();
      if (this.#cause) {
        this.#queryEnded(null);
        return;
      }
      const query = sdk.query({ prompt: this.#input(), options: this.#options() });
      this.#query = query;
      this.#follow(query).then(
        () => this.#queryEnded(null),
        (error: unknown) => this.#queryEnded(wordsOf(error)),
      );
    } catch (error) {
      this.#queryEnded(wordsOf(error));
    }
  }

  #options(): Options {
    const given = this.#given;
    return {
      ...given,
      includePartialMessages: given.includePartialMessages ?? true,
      perTaskStopAffordance: given.perTaskStopAffordance ?? true,
      abortController: this.#abort,
      canUseTool: (tool, input, { signal, ...options }) =>
        this.#hold({ kind: 'tool', tool, input, options }, signal, permission(input)),
      onElicitation: (request, { signal, ...options }) =>
        this.#hold(
          { kind: 'elicitation', tool: request.serverName, input: { ...request }, options },
          signal,
          elicitation,
        ),
      supportedDialogKinds: [...DIALOGS],
      onUserDialog: async ({ dialogKind, payload, toolUseID }, { signal, ...options }) =>
        DIALOGS.includes(dialogKind)
          ? this.#hold(
              {
                kind: 'dialog',
                tool: dialogKind,
                input: { ...payload },
                options: { ...options, toolUseID },
              },
              signal,
              dialog,
            )
          : dialog.none('cancelled'),
      spawnClaudeCodeProcess: (options) => this.#spawn(options),
    };
  }

  async #follow(query: Query): Promise<void> {
    for await (const message of query) {
      if (this.#exit) return;
      const seq = this.#ring.add(message);
      this.#read(message);
      this.#tell(() => this.#host.onMessage(message, seq));
      this.#changed();
    }
  }

  /** What the state takes from a message. */
  #read(message: SDKMessage): void {
    const prompt = lifecycleOf(message);
    if (prompt) {
      this.#saysLifecycle = true;
      if (!prompt.waits) this.#takenUp(prompt.uuid);
      return;
    }
    switch (message.type) {
      case 'system':
        // One `init` comes with every turn: the settings in effect, not a start.
        if (message.subtype === 'init') {
          this.#sessionId = message.session_id;
          this.#mode = message.permissionMode;
          this.#model = message.model;
        } else if (message.subtype === 'status' && message.permissionMode) {
          this.#mode = message.permissionMode;
        }
        return;
      case 'stream_event':
      case 'assistant': {
        // A subagent in the background goes on writing after the turn's result.
        if (message.parent_tool_use_id) return;
        this.#turn = true;
        if (message.type === 'stream_event' || message.aborted) return;
        const { content } = message.message;
        if (!Array.isArray(content)) return;
        const text = content.map((block) => (block.type === 'text' ? block.text : '')).join('');
        if (text) this.#lastText = text;
        return;
      }
      case 'result':
        // With prompts still in the CLI's queue the next turn follows at once.
        this.#turn = (message.queued_turn_count ?? 0) > 0;
        if (!this.#turn) this.#handed = [];
        this.#error = turnError(message);
        return;
      default:
        return;
    }
  }

  #spawn(options: SpawnOptions): SpawnedProcess {
    if (this.#cause) throw new Error('The session is ending.');
    const child: RuntimeChild =
      this.#given.spawnClaudeCodeProcess?.(options) ??
      this.#host.spawn?.(options) ??
      spawnClaude(options);
    this.#child = child;
    this.#childExit = null;
    child.once('exit', (code, signal) => this.#childEnded(child, { code, signal }));
    // An 'error' event nobody listens to is thrown at the whole process. With a pid the child did
    // start, and its 'exit' follows.
    child.on('error', (error) => {
      if (child.pid === undefined) this.#childEnded(child, { code: null, signal: null, error });
    });
    child.stdin.on('error', () => {});
    child.stdout.on('error', () => {});
    child.stderr?.on('error', () => {});
    child.stderr?.on('data', (chunk: unknown) => {
      this.#stderr = (this.#stderr + String(chunk)).slice(-STDERR_CHARS);
      this.#tell(() => this.#given.stderr?.(String(chunk)));
    });
    this.#changed();
    return child;
  }

  // ------------------------------------------------------------- the end

  /**
   * Ends the session: its input first, then, when that takes too long, the abort, then SIGKILL to
   * its own child. A running turn is not interrupted first: call interrupt() before for a clean
   * end of it. Resolves with how it ended, always.
   */
  close(): Promise<RuntimeExit> {
    this.#end({ by: 'asked' });
    return this.#over;
  }

  /** Ends its child at once, for a caller that cannot wait for close() to get there. */
  kill(): void {
    this.#forced = 'signal';
    this.#end({ by: 'asked' });
    this.#kill();
  }

  #queryEnded(words: string | null): void {
    this.#queryOver = true;
    this.#end({ by: 'query', words });
    this.#noteGone();
  }

  #childEnded(child: RuntimeChild, exit: ChildExit): void {
    if (child !== this.#child || this.#childExit) return;
    this.#childExit = exit;
    this.#end({ by: 'child' });
    this.#changed();
    this.#noteGone();
  }

  #end(cause: Cause): void {
    if (this.#cause) return;
    this.#cause = cause;
    this.#shut().catch(() => this.#finish());
  }

  async #shut(): Promise<void> {
    for (const requestId of [...this.#held.keys()]) this.#unanswered(requestId, 'lost');
    this.#inputOver = true;
    this.#wakeInput?.();
    if (!(await this.#gone(CLOSE_MS))) {
      this.#forced = 'abort';
      this.#abort.abort();
      if (!(await this.#gone(ABORT_MS))) {
        this.#forced = 'signal';
        this.#kill();
        await this.#gone(KILL_MS);
      }
    }
    this.#finish();
  }

  #kill(): void {
    try {
      if (!this.#childExit) this.#child?.kill('SIGKILL');
    } catch {
      // gone in the meantime
    }
    try {
      this.#query?.close();
    } catch {
      // nothing left to end
    }
  }

  #isGone(): boolean {
    return this.#queryOver && (!this.#child || this.#childExit !== null);
  }

  /** Whether the query and its child have both ended, waiting for them up to `ms`. */
  #gone(ms: number): Promise<boolean> {
    if (this.#isGone()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const cancel = this.#clock.after(ms, () => {
        this.#onGone = null;
        resolve(false);
      });
      this.#onGone = () => {
        this.#onGone = null;
        cancel();
        resolve(true);
      };
    });
  }

  #noteGone(): void {
    if (this.#isGone()) this.#onGone?.();
  }

  #finish(): void {
    if (this.#exit) return;
    const exit = this.#howItEnded();
    this.#exit = exit;
    this.#turn = false;
    if (exit.error) this.#error = exit.error;
    this.#changed();
    this.#tell(() => this.#host.onExit(exit));
    this.#resolveOver(exit);
  }

  #howItEnded(): RuntimeExit {
    const cause = this.#cause;
    const left = this.#child && !this.#childExit ? (this.#child.pid ?? null) : null;
    const facts = {
      code: this.#childExit?.code ?? null,
      signal: this.#childExit?.signal ?? null,
      forced: this.#forced,
      left,
    };
    if (!cause || cause.by === 'asked') {
      const error =
        left === null ? null : `Claude Code (process ${left}) did not end when told to.`;
      return { how: 'closed', error, ...facts };
    }
    if (cause.by === 'host') return { how: 'failed', error: cause.words, ...facts };
    if (cause.by === 'query' && cause.words) {
      return { how: 'failed', error: cause.words, ...facts };
    }
    if (this.#childExit && !(cause.by === 'query' && this.#forced)) {
      const how = this.#childExit.error ? 'failed' : 'died';
      return { how, error: this.#deathWords(this.#childExit), ...facts };
    }
    return { how: 'failed', error: 'The Agent SDK ended the session by itself.', ...facts };
  }

  #deathWords({ code, signal, error }: ChildExit): string {
    if (error) return `Claude Code did not start: ${wordsOf(error)}`;
    const how = signal ? `on ${signal}` : `with exit code ${code}`;
    const last = this.#stderr.trim().split('\n').slice(-3).join('\n');
    return `Claude Code ended by itself, ${how}${last ? `: ${wordsOf(last)}` : '.'}`;
  }

  // -------------------------------------------------------- the callbacks

  /** Calls the host; one that throws or rejects ends this runtime, and nothing else. */
  #tell(call: () => Told): void {
    const broken = (error: unknown) =>
      this.#end({ by: 'host', words: `A callback failed: ${wordsOf(error)}` });
    try {
      const told = call();
      if (told instanceof Promise) told.catch(broken);
    } catch (error) {
      broken(error);
    }
  }

  /** Tells the state when it is not what was told last. */
  #changed(): void {
    const state = this.state();
    const told = this.#told;
    const keys = Object.keys(state) as (keyof RuntimeState)[];
    if (keys.every((key) => state[key] === told[key])) return;
    this.#told = state;
    this.#tell(() => this.#host.onState({ ...state }));
  }
}
