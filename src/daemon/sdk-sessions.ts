// The daemon's sessions through the Agent SDK (hosted records with backing 'chat'): one SdkRuntime
// (sdk.ts) for each that runs, what the daemon's calls and attached servers see of it, and what it
// writes to the record. daemon.ts asks here wherever a record is of this kind.
//
// A session's messages are numbered from 1 for as long as the daemon runs, through its sleeps: a
// runtime counts from 1 itself, and `base` is what came before it.
//
// Nothing that goes wrong with one session leaves this file: a callback's failure is logged, a
// call's failure is that call's answer in words, and a listener that cannot be written to is
// dropped. The SDK itself runs in this process, though: sdk-load.ts guards the process.
import { basename } from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { claudeVersion, compareVersions, MIN_CLAUDE } from '../core/agent/claude.ts';
import { sessionOptions } from '../core/agent/session-options.ts';
import type { Db } from '../core/db.ts';
import {
  getHosted,
  HostedError,
  type HostedPatch,
  type HostedRow,
  toHosted,
  updateHosted,
} from '../core/hosted.ts';
import { carryIcon } from '../core/icon-store.ts';
import { localUrl } from '../core/paths.ts';
import { clip } from '../core/redact.ts';
import { pidAlive } from '../core/sessions.ts';
import type {
  HostedSdkState,
  HostedStartOptions,
  SdkContentBlock,
  SdkHeld,
  SdkQueued,
  SdkSettledHow,
  SdkState,
  SessionStatus,
} from '../shared/types.ts';
import type { SdkPlan } from './launch.ts';
import type { Notice } from './notify.ts';
import {
  type Calls,
  jsonFrame,
  MAX_FRAME,
  type ReadResult,
  SDK_NO_TERMINAL,
  type ServerMessage,
} from './protocol.ts';
import {
  type HeldRequest,
  type QueuedPrompt,
  type RuntimeExit,
  type RuntimeHost,
  type RuntimeState,
  readsOnly,
  SdkRuntime,
  systemClock,
  wordsOf,
} from './sdk.ts';
import type { SwitchFacts } from './switch.ts';

/** A stop's interrupt of a running turn is given this long before the session is closed anyway. */
const INTERRUPT_MS = 2000;
/** All sessions together, when the daemon ends: then their processes are killed. */
export const SHUTDOWN_MS = 4000;
/** ...and this long for the kill to be seen. */
const KILLED_MS = 500;
/** Messages remembered by their uuid, so that one sent again is not run twice. */
const SENT = 1000;
/** Queued messages named in the state, and characters of each: it must fit in a frame. */
const QUEUED = 50;
const QUEUED_CHARS = 4000;
/**
 * An MCP server's question, or a dialog of Claude Code's own, is told to the owner once it has waited
 * this long: a server that cannot show it declines it at once, and then there is nothing to tell.
 */
const ELICIT_NOTICE_MS = 3000;
/**
 * ...and one that nobody answered by then is declined here, unless a server says that it shows it
 * (sdkHold): an attached server that knows no such request, or none at all, would leave its turn
 * waiting for good.
 */
const ELICIT_DECLINE_MS = 30_000;
/** The owner did something in the session this recently: a finished turn is no news. */
const THERE_MS = 10_000;

export const SDK_IN_TERMINAL = 'This session runs in a terminal.';
const NOT_RUNNING = 'The session is not running (wake it first).';
const WAITS =
  'Claude is waiting on a question in this session: answer it there, or force the prompt';

/** The calls that only sessions of this kind take (protocol.ts). */
export const SDK_CALLS = [
  'sdkPending',
  'sdkAnswer',
  'sdkHold',
  'sdkControl',
  'sdkSend',
  'sdkWithdraw',
  'sdkSince',
] as const;
export type SdkCall = (typeof SDK_CALLS)[number];
export const isSdkCall = (method: string): method is SdkCall =>
  SDK_CALLS.some((known) => known === method);

/** One attached server's connection. */
export interface SdkListener {
  send(message: ServerMessage): void;
  /** One message's frame. A listener that is behind drops it, and gets `sdk-gap` once it is not. */
  relay(frame: Uint8Array): void;
}

export interface SdkStart {
  startOptions: HostedStartOptions;
  prompt?: string | null;
  model?: string | null;
  sshAuthSock?: string | null;
}

/** What the daemon gives. */
export interface SdkSessionsOptions {
  db: Db;
  /** Loads the Agent SDK, at the first start of a session. */
  load: RuntimeHost['load'];
  /** The claude to run and its environment, found as for a terminal (launch.ts, planSdk). */
  place(row: HostedRow, sshAuthSock: string | null): Promise<SdkPlan>;
  /** Starts the session in its turn in the wake queue. */
  wake(id: string): Promise<unknown>;
  /** Throws when another process runs this Claude session. */
  refuseDuplicate(claudeSessionId: string, own: string): void;
  /** The daemon is ending: what ends now sleeps until the next one wakes it. */
  stopping(): boolean;
  /** What runs, or works, changed: lifecycle.json is to say so. */
  record(): void;
  /** Tells the session's viewers its new state. */
  announce(row: HostedRow): void;
  notify(notice: Notice): void;
  /** A turn longer than this raises a notification when it ends. */
  notifyAfterMs: number;
  log(line: string): void;
  /** `claude --version`'s number; null when it does not say. */
  version?(claude: string): Promise<string | null>;
  /** The clock (the runtimes' too) and the runtimes' children, in tests. */
  runtime?: Pick<RuntimeHost, 'clock' | 'spawn'>;
}

/** An MCP server's question that is held. */
interface Question {
  readonly request: HeldRequest;
  /** The connections whose servers show it; it is declined in its time while there is none. */
  readonly shownBy: Set<object>;
  /** Each ends its timer, if that still runs. */
  readonly endNotice: () => void;
  endDecline: () => void;
}

interface Entry {
  readonly id: string;
  /** The one that runs, or the last one that did, for what it still holds; null once freed. */
  runtime: SdkRuntime | null;
  /** The number of the last message before this runtime's first. */
  base: number;
  /** Of the runtimes freed since. */
  lastText: string | null;
  error: string | null;
  readonly listeners: Set<SdkListener>;
  /** The MCP servers' questions held, by request id; each leaves as it settles. */
  readonly questions: Map<string, Question>;
  /** start() is at work: an end now is its answer, and no change of the record. */
  starting: boolean;
  /** The stop under way. */
  ending: Promise<void> | null;
  /** Since when a turn runs; null while none does. */
  busySince: number | null;
  /** Background tasks running, as Claude Code last said. */
  background: number;
  /** When someone last answered, interrupted or changed something in it. */
  inputAt: number;
  endedAt: number;
  /** A process of its last run that was not seen to end. */
  left: number | null;
  readonly sent: Set<string>;
}

/** `work`'s answer, or null when it takes longer than `ms`. */
export async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

const no = (why: string): { ok: false; why: string } => ({ ok: false, why });

/** What the SDK says of a request that SdkHeld has a field for; the rest goes into `extra`. */
const HELD_KEYS = new Set([
  'toolUseID',
  'suggestions',
  'title',
  'displayName',
  'description',
  'blockedPath',
  'decisionReason',
  'agentID',
  'defaultToNo',
  'suppressAlwaysAllowRule',
  'matchedAskRule',
  'requiresUserInteraction',
]);

/** A held request as it goes over the socket. */
export function heldOf(request: HeldRequest): SdkHeld {
  const named: Record<string, unknown> = {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(request.options)) {
    if (value === undefined || key === 'requestId') continue;
    (HELD_KEYS.has(key) ? named : extra)[key] = value;
  }
  const { requestId, kind, tool, input, arrivedAt } = request;
  return {
    ...(named as Partial<SdkHeld>),
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
    requestId,
    kind,
    tool,
    input,
    arrivedAt,
  };
}

/** A message not read yet, as the pages show it; its images are left out. */
function queuedOf({ uuid, content }: QueuedPrompt): SdkQueued {
  const text =
    typeof content === 'string'
      ? content
      : content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
  return { uuid, text: clip(text, QUEUED_CHARS) };
}

/** What the session waits for, in Claude Code's own words where it has them. */
function waitsFor(request: HeldRequest): string {
  if (request.kind === 'elicitation') return `what the MCP server ${request.tool} asks for`;
  if (request.kind === 'dialog') return 'your choice: the model refused to answer';
  if (request.tool === 'AskUserQuestion') return 'an answer to its question';
  if (request.tool === 'ExitPlanMode') return 'approval of its plan';
  return `permission to run ${request.tool}`;
}

const SETTLED_WHY: Record<Exclude<SdkSettledHow, 'answered'>, string> = {
  cancelled: 'The turn was interrupted',
  lost: 'The session ended before it was answered',
};
const STOPPED = 'The session was stopped';
const DIALOG_OVER = 'Claude Code waited no longer, or the turn was interrupted';

const IMAGES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

/** A message's blocks as SdkContentBlock has them; throws (400) on anything else. */
function contentOf(value: unknown): SdkContentBlock[] {
  if (!Array.isArray(value)) throw new HostedError('content is a list of blocks');
  return value.map((block: unknown): SdkContentBlock => {
    const b = (block && typeof block === 'object' ? block : {}) as Record<string, unknown>;
    if (b.type === 'text' && typeof b.text === 'string') return { type: 'text', text: b.text };
    const source = (b.source && typeof b.source === 'object' ? b.source : {}) as Record<
      string,
      unknown
    >;
    if (
      b.type === 'image' &&
      source.type === 'base64' &&
      typeof source.data === 'string' &&
      IMAGES.includes(String(source.media_type))
    ) {
      return block as SdkContentBlock;
    }
    throw new HostedError('a block is a text, or an image as base64 (jpeg, png, gif, webp)');
  });
}

const hasContent = (blocks: SdkContentBlock[]): boolean =>
  blocks.some((block) => block.type !== 'text' || block.text.trim() !== '');

export class SdkSessions {
  readonly #given: SdkSessionsOptions;
  readonly #entries = new Map<string, Entry>();
  /** When each message came; a message leaves with the runtime's ring that holds it. */
  readonly #times = new WeakMap<object, number>();

  constructor(options: SdkSessionsOptions) {
    this.#given = options;
  }

  // ------------------------------------------------------------ what runs

  /** Whether it runs now; one that is being stopped does not. */
  runs(id: string): boolean {
    const entry = this.#entries.get(id);
    return entry !== undefined && this.#runtime(entry) !== null && !entry.starting && !entry.ending;
  }

  /** The `claude` of a session of this kind, while it lives. */
  pid(id: string): number | null {
    return this.#entries.get(id)?.runtime?.state().pid ?? null;
  }

  /** What a switch to a terminal asks of it (switch.ts); of one that does not run, nothing. */
  facts(id: string): Omit<SwitchFacts, 'draft'> & { background: number } {
    const entry = this.#entries.get(id);
    const state = entry ? this.#runtime(entry)?.state() : undefined;
    return {
      starting: entry?.starting ?? false,
      ending: Boolean(entry?.ending),
      waits: (state?.pending ?? 0) > 0,
      works: state?.turn ?? false,
      queued: (state?.queued ?? 0) > 0,
      left: this.left(id),
      background: entry?.background ?? 0,
    };
  }

  /** The process of its last run, when that one has still not ended. */
  left(id: string): number | null {
    const pid = this.#entries.get(id)?.left ?? null;
    return pid !== null && pidAlive(pid) ? pid : null;
  }

  /** Those that run and whether in the middle of a turn, for lifecycle.json. */
  running(): { id: string; busy: boolean }[] {
    return [...this.#entries.values()].flatMap((entry) => {
      const runtime = this.#runtime(entry);
      return runtime && !entry.starting ? [{ id: entry.id, busy: runtime.state().turn }] : [];
    });
  }

  #runtime(entry: Entry): SdkRuntime | null {
    return entry.runtime && !entry.runtime.exit ? entry.runtime : null;
  }

  #running(id: string): { entry: Entry; runtime: SdkRuntime } {
    const entry = this.#entries.get(id);
    const runtime = entry && !entry.ending ? this.#runtime(entry) : null;
    if (!entry || !runtime) throw new HostedError(NOT_RUNNING, 409);
    return { entry, runtime };
  }

  #entry(id: string): Entry {
    let entry = this.#entries.get(id);
    if (!entry) {
      entry = {
        id,
        runtime: null,
        base: 0,
        lastText: null,
        error: null,
        listeners: new Set(),
        questions: new Map(),
        starting: false,
        ending: null,
        busySince: null,
        background: 0,
        inputAt: 0,
        endedAt: Date.now(),
        left: null,
        sent: new Set(),
      };
      this.#entries.set(id, entry);
    }
    return entry;
  }

  // ----------------------------------------------------- start, stop, end

  /**
   * Starts it, resuming its Claude session when the record has one. Throws a HostedError, in
   * words, when it cannot; the record then stays as it was. The caller keeps starts one at a time
   * (the wake queue).
   */
  async start(row: HostedRow, start: SdkStart): Promise<HostedRow> {
    const { db } = this.#given;
    const entry = this.#entry(row.id);
    if (entry.ending) await entry.ending;
    if (this.#runtime(entry)) return getHosted(db, row.id) ?? row;
    // Two processes on one Claude session would corrupt it.
    const left = this.left(row.id);
    if (left !== null) {
      throw new HostedError(
        `Claude Code from its last run (process ${left}) has not ended yet`,
        409,
      );
    }
    const plan = await this.#given.place(row, start.sshAuthSock ?? null);
    if (!plan.ok) throw new HostedError(plan.why, 409);
    if (plan.note) this.#given.log(plan.note);
    const version = await (this.#given.version ?? claudeVersion)(plan.claude);
    // One that does not say its version (a slow machine, a wrapper) is let through.
    if (version !== null && compareVersions(version, MIN_CLAUDE) < 0) {
      throw new HostedError(
        `A session through the Agent SDK needs Claude Code ${MIN_CLAUDE} or newer; this machine ` +
          `has ${version}. Update it with claude update.`,
        409,
      );
    }
    const made = sessionOptions({
      record: row,
      startOptions: start.startOptions,
      env: plan.env,
      claude: plan.claude,
      model: start.model,
      prompt: start.prompt,
    });
    if (!made.ok) throw new HostedError(made.why, 409);
    // What may have changed while the environment was read.
    if (this.#given.stopping()) throw new HostedError('the daemon is stopping', 409);
    if (!getHosted(db, row.id)) throw new HostedError(`no session ${row.id}`, 404);
    if (row.claudeSessionId) this.#given.refuseDuplicate(row.claudeSessionId, row.id);

    this.#retire(entry);
    entry.error = null;
    const runtime: SdkRuntime = new SdkRuntime(
      { id: row.id, options: made.options, first: made.first },
      this.#host(entry, () => entry.runtime === runtime),
    );
    entry.runtime = runtime;
    entry.starting = true;
    try {
      await runtime.start();
    } finally {
      entry.starting = false;
    }
    if (runtime.exit) {
      throw new HostedError(runtime.exit.error ?? 'Claude Code did not start.', 409);
    }
    const next = updateHosted(db, row.id, {
      state: 'running',
      pid: runtime.state().pid,
      startedAt: Date.now(),
      exitCode: null,
      exitedAt: null,
      exitReason: null,
    });
    if (!next) {
      this.forget(row.id);
      throw new HostedError(`no session ${row.id}`, 404);
    }
    this.#given.log(
      `started ${row.id} through the Agent SDK (pid ${next.pid ?? 'not known yet'}) in ${row.cwd}` +
        (row.claudeSessionId ? `, resuming ${row.claudeSessionId}` : ''),
    );
    // What the runtime said while the record did not say `running` yet.
    this.#safely(row.id, 'its state', () => this.#follow(entry, runtime.state()));
    return getHosted(db, row.id) ?? next;
  }

  /** Ends it as a stop asked for: the running turn first, then the session. Never throws. */
  async stop(id: string): Promise<void> {
    const entry = this.#entries.get(id);
    if (!entry) return;
    const runtime = this.#runtime(entry);
    if (!entry.ending && runtime) {
      // Closing starts once `ending` is set: what waits is settled at once, and by a stop.
      entry.ending = Promise.resolve()
        .then(() => this.#close(runtime))
        .catch((error: unknown) => this.#given.log(`stopping ${id}: ${wordsOf(error)}`))
        .finally(() => {
          entry.ending = null;
        });
    }
    if (entry.ending) await entry.ending;
  }

  async #close(runtime: SdkRuntime): Promise<void> {
    // Closed in the middle of a turn, the SDK lets that turn go on until the runtime aborts it.
    if (runtime.state().turn) await within(runtime.interrupt(), INTERRUPT_MS);
    await runtime.close();
  }

  /**
   * The daemon ends: every session with it, in `ms` at most. What has not ended by then is
   * killed, since no claude may outlive the daemon that holds its session. Never throws.
   */
  async closeAll(ms = SHUTDOWN_MS): Promise<void> {
    const open = [...this.#entries.values()].filter((entry) => this.#runtime(entry));
    if (open.length === 0) return;
    await within(Promise.all(open.map((entry) => this.stop(entry.id))), ms);
    const late = open.flatMap((entry) => {
      const runtime = this.#runtime(entry);
      return runtime ? [{ entry, runtime }] : [];
    });
    if (late.length === 0) return;
    for (const { entry, runtime } of late) {
      const { pid } = runtime.state();
      this.#given.log(`${entry.id} did not end in ${ms} ms: killing ${pid ?? 'it'}`);
      this.#safely(entry.id, 'its kill', () => runtime.kill());
    }
    await within(Promise.all(late.map(({ runtime }) => runtime.close())), KILLED_MS);
    for (const { entry, runtime } of late) {
      if (runtime.exit) continue;
      this.#safely(entry.id, 'its end', () =>
        this.#ended(entry, {
          how: 'closed',
          error: null,
          code: null,
          signal: 'SIGKILL',
          forced: 'signal',
          left: null,
        }),
      );
    }
  }

  /** Its record is gone. One that still runs is let go of once it ended: closeAll must find it. */
  forget(id: string): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    entry.listeners.clear();
    if (this.#runtime(entry)) void this.stop(id).then(() => this.#entries.delete(id));
    else this.#entries.delete(id);
  }

  /** Frees the messages of sessions that do not run and that nobody watches. */
  freeIdle(idleMs: number): void {
    for (const entry of this.#entries.values()) {
      if (!entry.runtime?.exit || entry.listeners.size > 0) continue;
      if (Date.now() - entry.endedAt >= idleMs) this.#retire(entry);
    }
  }

  /** Lets go of a runtime that ended, and keeps what outlives it. */
  #retire(entry: Entry): void {
    const { runtime } = entry;
    if (!runtime) return;
    const { lastText, error } = runtime.state();
    entry.base = this.#last(entry);
    entry.lastText = lastText ?? entry.lastText;
    entry.error = error;
    entry.runtime = null;
  }

  // ------------------------------------------------------- the callbacks

  /** Runs `then`; what it throws is logged and goes no further (it would end the runtime). */
  #safely(id: string, what: string, then: () => void): void {
    try {
      then();
    } catch (error) {
      this.#given.log(`${id}: ${what} could not be handled: ${wordsOf(error)}`);
    }
  }

  /** `current`: the runtime is still the entry's own. */
  #host(entry: Entry, current: () => boolean): RuntimeHost {
    const safely = (what: string, then: () => void): void => {
      if (current()) this.#safely(entry.id, what, then);
    };
    return {
      load: () => this.#given.load(),
      onMessage: (message, seq) => safely('a message', () => this.#message(entry, message, seq)),
      onRequest: (request) => safely('a request', () => this.#asked(entry, request)),
      onSettled: (requestId, how) =>
        safely('a settled request', () => this.#settled(entry, requestId, how)),
      onState: (state) =>
        safely('its state', () => {
          this.#tellState(entry);
          this.#follow(entry, state);
        }),
      onExit: (exit) => safely('its end', () => this.#ended(entry, exit)),
      ...this.#given.runtime,
    };
  }

  #message(entry: Entry, message: SDKMessage, own: number): void {
    const at = Date.now();
    this.#times.set(message, at);
    if (entry.listeners.size > 0) {
      const frame = jsonFrame({ t: 'sdk', seq: entry.base + own, at, message });
      // One over the limit would cut every attached server off.
      if (frame.byteLength - 5 > MAX_FRAME) this.#tell(entry, { t: 'sdk-gap' });
      else this.#each(entry, (listener) => listener.relay(frame));
    }
    if (message.type === 'system' && message.subtype === 'background_tasks_changed') {
      const running = message.tasks.filter((task) => !task.ambient).length;
      if (running === entry.background) return;
      entry.background = running;
      this.#tellState(entry);
    }
  }

  #asked(entry: Entry, request: HeldRequest): void {
    this.#tell(entry, { t: 'sdk-request', request: heldOf(request) });
    const notify = (): void => {
      const row = getHosted(this.#given.db, entry.id);
      if (row) this.#notify(row, 'needs you', `Claude waits for ${waitsFor(request)}`);
    };
    if (request.kind === 'tool') {
      notify();
      return;
    }
    entry.questions.set(request.requestId, {
      request,
      shownBy: new Set(),
      endNotice: this.#later(entry, request, ELICIT_NOTICE_MS, 'a notification', notify),
      endDecline: this.#declineLater(entry, request),
    });
  }

  /** Runs `act` in `ms` if the request is held then; the answer calls it off. */
  #later(
    entry: Entry,
    request: HeldRequest,
    ms: number,
    what: string,
    act: () => void,
  ): () => void {
    return (this.#given.runtime?.clock ?? systemClock).after(ms, () =>
      this.#safely(entry.id, what, () => {
        if (this.#held(entry).includes(request)) act();
      }),
    );
  }

  #declineLater(entry: Entry, request: HeldRequest): () => void {
    return this.#later(entry, request, ELICIT_DECLINE_MS, 'an unanswered question', () => {
      if (request.kind === 'dialog') {
        // The turn then ends with the refusal, as where no dialog is drawn.
        this.#given.log(`${entry.id}: closed the dialog ${request.tool}: nobody answered it`);
        entry.runtime?.answer(request.requestId, { behavior: 'cancelled' });
        return;
      }
      this.#given.log(
        `${entry.id}: declined a question of the MCP server ${request.tool}: nobody answered it`,
      );
      entry.runtime?.answer(request.requestId, { action: 'decline' });
    });
  }

  /** Its question is over, and its timers with it. */
  #dropQuestion(entry: Entry, requestId: string): void {
    const question = entry.questions.get(requestId);
    entry.questions.delete(requestId);
    question?.endNotice();
    question?.endDecline();
  }

  #settled(entry: Entry, requestId: string, settled: SdkSettledHow): void {
    const isDialog = entry.questions.get(requestId)?.request.kind === 'dialog';
    this.#dropQuestion(entry, requestId);
    // A stop interrupts the turn first: what waited is lost with the session, not with the turn.
    const how = settled === 'cancelled' && entry.ending ? 'lost' : settled;
    let why = how === 'answered' ? null : SETTLED_WHY[how];
    if (how === 'cancelled' && isDialog) why = DIALOG_OVER;
    // With the daemon it is not the owner's stop: the server has its own words for a restart.
    if (how === 'lost' && this.#given.stopping()) why = null;
    else if (how === 'lost' && entry.ending) why = STOPPED;
    this.#tell(entry, { t: 'sdk-settled', requestId, how, ...(why ? { why } : {}) });
  }

  /** Brings the record up to what the runtime says, once the record says it runs. */
  #follow(entry: Entry, state: RuntimeState): void {
    const { db } = this.#given;
    const row = getHosted(db, entry.id);
    if (row?.state !== 'running' || entry.starting) return;
    const patch: HostedPatch = {};
    if (state.pid !== null && state.pid !== row.pid) patch.pid = state.pid;
    if (state.sessionId && state.sessionId !== row.claudeSessionId) {
      patch.claudeSessionId = state.sessionId;
    }
    // Cut off in the middle of a turn by a forced restart: working again ends that.
    if (state.turn && row.cutBusy === 1) patch.cutBusy = 0;
    if (Object.keys(patch).length > 0) {
      const next = updateHosted(db, entry.id, patch);
      if (patch.claudeSessionId) carryIcon(db, row.claudeSessionId, patch.claudeSessionId);
      if (next) this.#given.announce(next);
    }
    const since = entry.busySince;
    if (state.turn === (since !== null)) return;
    const now = Date.now();
    entry.busySince = state.turn ? now : null;
    this.#given.record();
    if (since === null || entry.ending || state.pid === null) return;
    const worked = now - since;
    if (worked < this.#given.notifyAfterMs || now - entry.inputAt < THERE_MS) return;
    const minutes = Math.round(worked / 60_000);
    this.#notify(
      row,
      'finished',
      `after ${minutes < 1 ? `${Math.round(worked / 1000)} s` : `${minutes} min`}`,
    );
  }

  #ended(entry: Entry, exit: RuntimeExit): void {
    // Each settled before this, but in a runtime that was given up on.
    for (const requestId of [...entry.questions.keys()]) this.#dropQuestion(entry, requestId);
    entry.left = exit.left;
    entry.background = 0;
    entry.busySince = null;
    entry.endedAt = Date.now();
    // What was never read may be sent again.
    for (const prompt of entry.runtime?.queued() ?? []) entry.sent.delete(prompt.uuid);
    if (entry.starting) return;
    const stopping = this.#given.stopping();
    const asked = exit.how === 'closed' || stopping;
    const next = updateHosted(this.#given.db, entry.id, {
      state: stopping ? 'sleeping' : 'exited',
      pid: null,
      exitCode: exit.code,
      exitedAt: Date.now(),
      exitReason: asked ? 'stopped' : exit.how === 'died' && exit.code === 0 ? 'exited' : 'crashed',
    });
    this.#given.log(
      `${entry.id} ${asked ? 'stopped' : `ended (${exit.how})`}${exit.error ? `: ${exit.error}` : ''}`,
    );
    this.#tellState(entry);
    this.#tell(entry, { t: 'exit', code: exit.code, signal: exit.signal, stopped: asked });
    this.#given.record();
    if (next) this.#given.announce(next);
  }

  #notify(row: HostedRow, what: string, body: string): void {
    this.#given.notify({
      session: row.id,
      title: `${row.title ?? basename(row.cwd)} ${what}`,
      body,
      // Opened on this machine, from its notification: its own address (paths.ts, localUrl).
      ...(row.claudeSessionId ? { url: `${localUrl()}/s/${row.claudeSessionId}` } : {}),
    });
  }

  // ------------------------------------------------------- the listeners

  /**
   * Streams the session to one attached server: what it asked for of the past (`since`), the
   * requests held, the state, then everything as it comes. In one go, so that nothing slips
   * between.
   */
  attach(id: string, listener: SdkListener, since: number | null): void {
    const entry = this.#entry(id);
    if (since !== null) {
      const past = this.#since(entry, since);
      if (past.gap) listener.send({ t: 'sdk-gap' });
      for (const message of past.messages) listener.send({ t: 'sdk', ...message });
    }
    for (const request of this.#held(entry)) {
      listener.send({ t: 'sdk-request', request: heldOf(request) });
    }
    listener.send({ t: 'sdk-state', state: this.#state(entry) });
    entry.listeners.add(listener);
  }

  detach(id: string, listener: SdkListener): void {
    this.#entries.get(id)?.listeners.delete(listener);
  }

  /** A connection closed, attached or not: a question only it held has its whole time again. */
  closed(conn: object): void {
    for (const entry of this.#entries.values()) {
      this.#safely(entry.id, 'a closed connection', () => {
        for (const question of entry.questions.values()) {
          if (!question.shownBy.delete(conn) || question.shownBy.size > 0) continue;
          question.endDecline = this.#declineLater(entry, question.request);
        }
      });
    }
  }

  #each(entry: Entry, tell: (listener: SdkListener) => void): void {
    for (const listener of [...entry.listeners]) {
      try {
        tell(listener);
      } catch (error) {
        entry.listeners.delete(listener);
        this.#given.log(`${entry.id}: dropped a viewer: ${wordsOf(error)}`);
      }
    }
  }

  #tell(entry: Entry, message: ServerMessage): void {
    this.#each(entry, (listener) => listener.send(message));
  }

  #tellState(entry: Entry): void {
    if (entry.listeners.size > 0) this.#tell(entry, { t: 'sdk-state', state: this.#state(entry) });
  }

  // ------------------------------------------------------- what it shows

  /** The requests a person can answer, oldest first. */
  #held(entry: Entry): HeldRequest[] {
    return this.#runtime(entry)?.pending() ?? [];
  }

  #state(entry: Entry): SdkState {
    const state = entry.runtime?.state();
    const queued = this.#runtime(entry)?.queued() ?? [];
    return {
      turn: state?.turn ?? false,
      pending: this.#held(entry).length,
      mode: state?.mode ?? null,
      model: state?.model ?? null,
      background: entry.background,
      error: state ? state.error : entry.error,
      queued: queued.length,
      queuedMessages: queued.slice(0, QUEUED).map(queuedOf),
      sessionId: state?.sessionId ?? null,
      pid: state?.pid ?? null,
    };
  }

  /** The number of its newest message. */
  #last(entry: Entry): number {
    return entry.base + (entry.runtime?.since(0).last ?? 0);
  }

  /** The messages after `seq`, and whether some of them are gone. */
  #since(entry: Entry, seq: number): Calls['sdkSince']['result'] {
    if (!entry.runtime) return { messages: [], gap: seq !== entry.base, seq: entry.base };
    const { base } = entry;
    const { messages, gap, last } = entry.runtime.since(seq - base);
    return {
      messages: messages.map(({ seq: own, message }) => ({
        seq: base + own,
        at: this.#times.get(message) ?? Date.now(),
        message,
      })),
      gap,
      seq: base + last,
    };
  }

  /**
   * What only the daemon knows of it, for toHosted. It names no viewers: what listens is servers'
   * own subscriptions, there while nobody looks, and a session with a viewer never sleeps idle.
   */
  look(row: HostedRow): NonNullable<Parameters<typeof toHosted>[1]> {
    const entry = this.#entries.get(row.id);
    const inputAt = entry?.inputAt || null;
    if (!entry || row.state !== 'running' || !this.#runtime(entry)) {
      return { status: null, waitingFor: null, inputAt, sdk: null };
    }
    const { turn, pending, mode, model, background, error, queued } = this.#state(entry);
    const [first] = this.#held(entry);
    const status: SessionStatus = first ? 'waiting' : turn || queued > 0 ? 'busy' : 'idle';
    const sdk: HostedSdkState = { turn, pending, mode, model, background, error };
    return { status, waitingFor: first ? waitsFor(first) : null, inputAt, sdk };
  }

  /** Its last reply; it has no screen and no input box. */
  read(row: HostedRow, size: { cols: number; rows: number }): ReadResult {
    const entry = this.#entries.get(row.id);
    return {
      text: entry?.runtime?.state().lastText ?? entry?.lastText ?? '',
      ...size,
      state: toHosted(row).state,
      draft: null,
    };
  }

  // -------------------------------------------------------- what it is told

  /** Sends a prompt to a session that runs, as `prompt` types one into a terminal. */
  prompt(id: string, text: string, force: boolean): void {
    const { entry, runtime } = this.#running(id);
    if (!force && this.#held(entry).length > 0) throw new HostedError(WAITS, 409);
    const sent = runtime.push({ content: text, priority: 'next' });
    if (!sent.ok) throw new HostedError(sent.why, 409);
    updateHosted(this.#given.db, id, { promptedAt: Date.now() });
  }

  /** `send` types into a terminal; here a lone Esc interrupts the turn, and there is no more. */
  async send(id: string, data: string): Promise<{ sent: number }> {
    if (data !== '\x1b') throw new HostedError(SDK_NO_TERMINAL, 409);
    const { entry, runtime } = this.#running(id);
    entry.inputAt = Date.now();
    const said = await runtime.interrupt();
    if (!said.ok) throw new HostedError(said.why, 409);
    return { sent: data.length };
  }

  /**
   * One of SDK_CALLS. Throws what does not fit the call; the rest it answers in words. `conn` is
   * the connection that asks, whose end is told to `closed`: sdkHold lasts as long as it does.
   */
  async call(
    method: SdkCall,
    id: string,
    p: Record<string, unknown>,
    conn?: object,
  ): Promise<Calls[SdkCall]['result']> {
    const row = getHosted(this.#given.db, id);
    if (!row) throw new HostedError(`no session ${id}`, 404);
    if (row.backing !== 'chat') throw new HostedError(SDK_IN_TERMINAL, 409);
    const text = (key: string): string => {
      const value = p[key];
      if (typeof value !== 'string' || !value) throw new HostedError(`give ${key}`);
      return value;
    };
    if (method === 'sdkSince') {
      if (typeof p.seq !== 'number' || !Number.isFinite(p.seq)) throw new HostedError('give seq');
      return this.#since(this.#entry(id), p.seq);
    }
    if (method === 'sdkPending') {
      const entry = this.#entry(id);
      const requests = this.#held(entry).map(heldOf);
      return { requests, seq: this.#last(entry), state: this.#state(entry) };
    }
    if (method === 'sdkSend') {
      const content = contentOf(p.content);
      const { priority, uuid } = p;
      if (priority !== undefined && priority !== 'next' && priority !== 'now') {
        throw new HostedError('priority: next or now');
      }
      if (uuid !== undefined && typeof uuid !== 'string') throw new HostedError('uuid is text');
      return this.#answered(() => this.#send(id, content, priority ?? 'next', uuid));
    }
    if (method === 'sdkWithdraw') {
      const uuid = text('uuid');
      return this.#answered(async () => {
        const { entry, runtime } = this.#running(id);
        const done = await runtime.withdraw(uuid);
        if (done.ok) entry.sent.delete(uuid);
        return done;
      });
    }
    if (method === 'sdkAnswer') {
      const requestId = text('requestId');
      return this.#answered(() => {
        const { entry, runtime } = this.#running(id);
        const done = runtime.answer(requestId, p.result);
        if (done.ok) entry.inputAt = Date.now();
        return done;
      });
    }
    if (method === 'sdkHold') {
      const requestId = text('requestId');
      return this.#answered(() => this.#hold(id, requestId, conn));
    }
    const control = text('method');
    const args: unknown[] = Array.isArray(p.args) ? p.args : [];
    return this.#answered(() => {
      const { entry, runtime } = this.#running(id);
      if (!readsOnly(control, args)) entry.inputAt = Date.now();
      return runtime.control(control, args);
    });
  }

  /** The server on `conn` shows a question: it is not declined while that connection is there. */
  #hold(id: string, requestId: string, conn: object | undefined): Calls['sdkHold']['result'] {
    const { entry } = this.#running(id);
    if (!this.#held(entry).some((request) => request.requestId === requestId)) {
      return no('This request is not held any more.');
    }
    const question = entry.questions.get(requestId);
    if (!question) return no('This request has no time limit: it waits until it is answered.');
    if (!conn) return no('Only a connection can hold a request.');
    question.shownBy.add(conn);
    question.endDecline();
    return { ok: true };
  }

  /** What `act` answers; what it throws becomes a refusal in its words. */
  async #answered<T extends { ok: boolean }>(
    act: () => T | Promise<T>,
  ): Promise<T | { ok: false; why: string }> {
    try {
      return await act();
    } catch (error) {
      return no(wordsOf(error));
    }
  }

  async #send(
    id: string,
    content: SdkContentBlock[],
    priority: 'next' | 'now',
    uuid: string | undefined,
  ): Promise<Calls['sdkSend']['result']> {
    if (!hasContent(content)) return no('There is nothing to send.');
    if (uuid && this.#entries.get(id)?.sent.has(uuid)) return { ok: true, uuid };
    if (!this.runs(id)) {
      await this.#given.wake(id);
      // The wake waited for a switch, which made it a session in a terminal.
      if (getHosted(this.#given.db, id)?.backing !== 'chat') return no(SDK_IN_TERMINAL);
    }
    const { entry, runtime } = this.#running(id);
    // The same message, sent twice while the session woke.
    if (uuid && entry.sent.has(uuid)) return { ok: true, uuid };
    const sent = runtime.push({ content, priority, uuid });
    if (!sent.ok) return sent;
    entry.sent.add(sent.uuid);
    const [oldest] = entry.sent;
    if (entry.sent.size > SENT && oldest !== undefined) entry.sent.delete(oldest);
    updateHosted(this.#given.db, id, { promptedAt: Date.now() });
    return sent;
  }
}
