// A fake Agent SDK for the session runtime (src/daemon/sdk.ts): a `query` that follows a script,
// the `claude` child it would start, and a clock moved by hand. No process, no model.
//
// The script's steps run in order. After the last one the query does what the real one does while
// idle: it reads each prompt as it comes and ends once its input has ended. An abort, close() or
// the child's death ends it at any step but `hang`, as the real one ends.
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type {
  CanUseTool,
  ElicitationRequest,
  Options,
  SDKMessage,
  SDKUserMessage,
  SpawnedProcess,
  UserDialogRequest,
} from '@anthropic-ai/claude-agent-sdk';
import type { AgentSdk } from '../src/core/agent/driver.ts';
import type { RuntimeChild, RuntimeClock } from '../src/daemon/sdk.ts';

type Obj = Record<string, unknown>;

export type Step =
  | { do: 'say'; message: SDKMessage }
  /** Reads the next prompt; the query ends when there is none to come. */
  | { do: 'read' }
  /** Calls canUseTool and goes on with its answer, or at once with `wait: false` (see `answers`). */
  | { do: 'ask'; tool: string; input: Obj; options: Obj; signal?: AbortSignal; wait: boolean }
  | { do: 'elicit'; request: ElicitationRequest; options: Obj; signal?: AbortSignal }
  /** Calls onUserDialog, as Claude Code does for a dialog of its own. */
  | { do: 'dialog'; request: UserDialogRequest; options: Obj; signal?: AbortSignal }
  /** Waits for the answers of every `ask` that did not wait. */
  | { do: 'answers' }
  /** Waits for interrupt() to be called. */
  | { do: 'interrupted' }
  | { do: 'throw'; error: unknown }
  | { do: 'end' }
  /** Says nothing more, and goes on when its input ends: `abort` and `close` end it, or nothing. */
  | { do: 'hang'; until: 'abort' | 'close' | 'never' };

export const say = (...messages: SDKMessage[]): Step[] =>
  messages.map((message) => ({ do: 'say', message }));
export const read: Step = { do: 'read' };
export const ask = (tool: string, input: Obj, options: Obj = {}, signal?: AbortSignal): Step => ({
  do: 'ask',
  tool,
  input,
  options,
  signal,
  wait: true,
});
export const askOn = (tool: string, input: Obj, options: Obj = {}, signal?: AbortSignal): Step => ({
  do: 'ask',
  tool,
  input,
  options,
  signal,
  wait: false,
});

const ENDED = Symbol('ended');

export class FakeSdk {
  /** What the runtime opened the query with. */
  options: Options | null = null;
  opened = 0;
  /** The prompts read, in order. */
  readonly pushed: SDKUserMessage[] = [];
  /** Each request's answer by its requestId (`r1`, `r2`... unless the step names one). */
  readonly answers = new Map<string, unknown>();
  /** The query's methods called, `interrupt` and `close` included. */
  readonly calls: { method: string; args: unknown[] }[] = [];
  /** What a method answers; absent: undefined (interrupt: nothing still queued). */
  readonly control: Record<string, (...args: unknown[]) => unknown> = {
    interrupt: () => ({ still_queued: [] }),
  };
  inputEnded = false;
  closed = false;
  aborted = false;
  /** The query is over: it returned or threw. */
  over = false;

  readonly #steps: readonly Step[];
  readonly #spawns: boolean;
  #asked: Promise<unknown>[] = [];
  #requests = 0;
  #interrupted = Promise.withResolvers<void>();
  /** Rejects when the query is ended from outside. */
  #stopped = Promise.withResolvers<never>();
  #closing = Promise.withResolvers<never>();

  /** `spawns`: it starts its child through the options' spawnClaudeCodeProcess, as the SDK does. */
  constructor(steps: readonly Step[] = [], { spawns = false } = {}) {
    this.#steps = steps;
    this.#spawns = spawns;
    this.#stopped.promise.catch(() => {});
    this.#closing.promise.catch(() => {});
  }

  readonly load = async (): Promise<Pick<AgentSdk, 'query'>> =>
    ({ query: this.#query }) as unknown as Pick<AgentSdk, 'query'>;

  readonly #query = (asked: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => {
    const { prompt, options } = asked;
    this.options = options;
    this.opened += 1;
    const child = this.#spawns ? this.#spawn(options) : null;
    options.abortController?.signal.addEventListener('abort', () => {
      this.aborted = true;
      child?.kill('SIGTERM');
      this.#stopped.reject(new Error('Claude Code process aborted by user'));
    });
    const method =
      (name: string) =>
      async (...args: unknown[]) => {
        this.calls.push({ method: name, args });
        if (name === 'interrupt') this.#interrupted.resolve();
        return this.control[name]?.(...args);
      };
    return Object.assign(this.#run(prompt[Symbol.asyncIterator](), options, child), {
      interrupt: method('interrupt'),
      setPermissionMode: method('setPermissionMode'),
      setModel: method('setModel'),
      stopTask: method('stopTask'),
      supportedCommands: method('supportedCommands'),
      getContextUsage: method('getContextUsage'),
      rewindFiles: method('rewindFiles'),
      cancelAsyncMessage: method('cancelAsyncMessage'),
      close: () => {
        this.calls.push({ method: 'close', args: [] });
        this.closed = true;
        this.#stopped.reject(ENDED);
        this.#closing.reject(ENDED);
      },
    });
  };

  #spawn(options: Options): SpawnedProcess | null {
    const child = options.spawnClaudeCodeProcess?.({
      command: 'claude',
      args: [],
      cwd: options.cwd,
      env: options.env ?? {},
      signal: new AbortController().signal,
    });
    child?.once('exit', (code, signal) => {
      const how = signal ? `terminated by signal ${signal}` : `exited with code ${code}`;
      this.#stopped.reject(code === 0 ? ENDED : new Error(`Claude Code process ${how}`));
    });
    return child ?? null;
  }

  async *#run(
    input: AsyncIterator<SDKUserMessage>,
    options: Options,
    child: SpawnedProcess | null,
  ): AsyncGenerator<SDKMessage, void> {
    try {
      for (const step of this.#steps) {
        if (step.do === 'end') return;
        if (step.do === 'throw') throw step.error;
        if (step.do === 'say') yield step.message;
        else if (step.do === 'read') await this.#read(input);
        else if (step.do === 'hang') await this.#hang(step.until);
        else if (step.do === 'answers') await this.#unlessStopped(Promise.all(this.#asked));
        else if (step.do === 'interrupted') await this.#unlessStopped(this.#interrupted.promise);
        else {
          const answer = this.#request(step, options);
          if (step.do !== 'ask' || step.wait) await this.#unlessStopped(answer);
          else this.#asked.push(answer);
        }
      }
      for (;;) await this.#read(input);
    } catch (error) {
      if (error !== ENDED) throw error;
    } finally {
      this.over = true;
      child?.stdin.end();
    }
  }

  #unlessStopped<T>(wait: Promise<T>): Promise<T> {
    return Promise.race([wait, this.#stopped.promise]);
  }

  async #read(input: AsyncIterator<SDKUserMessage>): Promise<void> {
    const next = await this.#unlessStopped(input.next());
    if (next.done) {
      this.inputEnded = true;
      throw ENDED;
    }
    this.pushed.push(next.value);
  }

  #hang(until: 'abort' | 'close' | 'never'): Promise<never> {
    if (until === 'abort') return this.#stopped.promise;
    return until === 'close' ? this.#closing.promise : new Promise<never>(() => {});
  }

  async #request(
    step: Extract<Step, { do: 'ask' | 'elicit' | 'dialog' }>,
    options: Options,
  ): Promise<unknown> {
    this.#requests += 1;
    const requestId = `r${this.#requests}`;
    const signal = step.signal ?? new AbortController().signal;
    const said = { signal, requestId, ...step.options };
    const answer =
      step.do === 'ask'
        ? await options.canUseTool?.(step.tool, step.input, {
            toolUseID: `toolu_${this.#requests}`,
            ...said,
          } as Parameters<CanUseTool>[2])
        : step.do === 'elicit'
          ? await options.onElicitation?.(step.request, said)
          : await options.onUserDialog?.(step.request, said);
    this.answers.set(said.requestId, answer);
    return answer;
  }
}

/** The `claude` child: it exits when its input ends or on a signal, unless it survives them. */
export class FakeChild extends EventEmitter implements RuntimeChild {
  readonly pid: number | undefined;
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  readonly signals: NodeJS.Signals[] = [];
  readonly #survives: 'nothing' | 'term' | 'kill';

  /**
   * `pid` null: it never started. `term`: it outlives the end of its input and SIGTERM; `kill`:
   * SIGKILL too.
   */
  constructor(pid: number | null = 4321, survives: 'nothing' | 'term' | 'kill' = 'nothing') {
    super();
    this.pid = pid ?? undefined;
    this.#survives = survives;
    this.stdin.on('finish', () => {
      if (survives === 'nothing') this.exit(0);
    });
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.signals.push(signal);
    if (this.exitCode !== null || this.signalCode !== null) return false;
    if (this.#survives === 'kill') return true;
    if (this.#survives === 'term' && signal !== 'SIGKILL') return true;
    this.killed = true;
    this.exit(null, signal);
    return true;
  }

  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.exitCode !== null || this.signalCode !== null) return;
    this.exitCode = code;
    this.signalCode = signal;
    this.emit('exit', code, signal);
  }
}

/** Lets everything that can go on without the clock go on. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await Bun.sleep(0);
}

export class FakeClock implements RuntimeClock {
  #now: number;
  #timers: { at: number; then: () => void }[] = [];

  constructor(now = Date.UTC(2026, 11, 1, 12)) {
    this.#now = now;
  }

  now(): number {
    return this.#now;
  }

  /** Timers set and neither run nor cancelled. */
  get waiting(): number {
    return this.#timers.length;
  }

  after(ms: number, then: () => void): () => void {
    const timer = { at: this.#now + ms, then };
    this.#timers.push(timer);
    return () => {
      this.#timers = this.#timers.filter((other) => other !== timer);
    };
  }

  /** Moves on, running each timer due on the way at its own time, and what follows from it. */
  async advance(ms: number): Promise<void> {
    const to = this.#now + ms;
    await settle();
    for (;;) {
      const [next] = this.#timers.filter(({ at }) => at <= to).sort((a, b) => a.at - b.at);
      if (!next) break;
      this.#timers = this.#timers.filter((other) => other !== next);
      this.#now = next.at;
      next.then();
      await settle();
    }
    this.#now = to;
  }
}

// ------------------------------------------------------------- the messages

const message = (fields: Obj): SDKMessage =>
  ({
    uuid: crypto.randomUUID(),
    session_id: 's1',
    ...fields,
  }) as unknown as SDKMessage;

export const init = (fields: Obj = {}): SDKMessage =>
  message({
    type: 'system',
    subtype: 'init',
    model: 'claude-haiku-5-5',
    permissionMode: 'default',
    cwd: '/Users/me/work',
    slash_commands: [],
    ...fields,
  });

/** A streamed piece of text. */
export const delta = (text: string, fields: Obj = {}): SDKMessage =>
  message({
    type: 'stream_event',
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    parent_tool_use_id: null,
    ...fields,
  });

/** A finished assistant message of one text block. */
export const said = (text: string, fields: Obj = {}): SDKMessage =>
  message({
    type: 'assistant',
    message: { id: 'msg_1', role: 'assistant', content: [{ type: 'text', text }] },
    parent_tool_use_id: null,
    ...fields,
  });

export const result = (fields: Obj = {}): SDKMessage =>
  message({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: '',
    terminal_reason: 'completed',
    queued_turn_count: 0,
    permission_denials: [],
    ...fields,
  });

// ------------------------------------------------------------ the recording

/** One real run of the SDK with invented names and paths: six turns, one row a line. */
export const RECORDING = join(import.meta.dir, 'fixtures', 'sdk-recorded.jsonl');

export interface RecordedRow {
  /** Milliseconds since the run started. */
  at: number;
  /**
   * 1 a short answer, 2 a Bash call that asked nothing, 3 a Write that was denied, 4 a question
   * answered, 5 interrupted while it wrote, 6 a short answer after that.
   */
  turn: number;
  message?: SDKMessage;
  /** What the recording script did or was asked, in place of a message. */
  event?: string;
  tool?: string;
  input?: Obj;
  options?: Obj;
}

export async function recorded(): Promise<RecordedRow[]> {
  const lines = (await Bun.file(RECORDING).text()).split('\n').filter(Boolean);
  return lines.map((line) => JSON.parse(line) as RecordedRow);
}

/** The messages of a recorded turn, or of all of them. */
export async function recordedMessages(turn?: number): Promise<SDKMessage[]> {
  return (await recorded()).flatMap((row) =>
    row.message && (turn === undefined || row.turn === turn) ? [row.message] : [],
  );
}

/** A recorded turn as steps: its prompt read, its messages, its request, its interrupt awaited. */
export async function replay(turn: number): Promise<Step[]> {
  return (await recorded()).flatMap((row): Step[] => {
    if (row.turn !== turn) return [];
    if (row.message) return say(row.message);
    if (row.event === 'pushed') return [read];
    if (row.event === 'interruptCalled') return [{ do: 'interrupted' }];
    if (row.event === 'canUseTool' && row.tool && row.input) {
      return [ask(row.tool, row.input, row.options)];
    }
    return [];
  });
}
