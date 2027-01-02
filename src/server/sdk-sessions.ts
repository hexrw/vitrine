// The server's side of the sessions the session daemon runs through the Agent SDK (docs/
// sessions.md, "Sessions through the Agent SDK"): one subscription per running session, whatever
// the number of pages. It reads what the daemon relays (sdk-live.ts) and answers for the session
// in ChatLive, so pages, To do and the master meet it as they meet one in a terminal.
//
// A session is followed while its record says it runs. Its subscription asks hello (nothing more
// is asked of a daemon without the feature), then sdkPending and sdkSince from the last message
// seen, then attaches with the view `sdk`; a connection that ends is made again after a wait that
// doubles. A sleeping session's state is dropped, but for the card that closed last.
//
// Nothing here throws into the server: each frame, timer and call has its own try.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { type LimitInfo, limitInfoOf } from '../core/agent/limits.ts';
import { type Db, storeVersion } from '../core/db.ts';
import { runningSdk } from '../core/hosted.ts';
import type { LimitStop } from '../core/limit-stop.ts';
import { homeDir } from '../core/paths.ts';
import { markSdkSessions } from '../core/sdk-mark.ts';
import { followLive } from '../core/sessions.ts';
import { timed } from '../core/timed.ts';
import { call, DaemonConnection, DaemonError, hello } from '../daemon/client.ts';
import { socketPath } from '../daemon/paths.ts';
import {
  type Calls,
  SDK_FEATURE,
  SDK_HOLD_FEATURE,
  type ServerMessage,
} from '../daemon/protocol.ts';
import { ELICIT_ANSWER_MS, NO_EXPIRY } from '../shared/elicitation.ts';
import { REFUSAL_DIALOG } from '../shared/refusal.ts';
import { RESTART_FIRST } from '../shared/start-options.ts';
import type {
  AutoAcceptRule,
  ChatAnswer,
  ChatAnswerResponse,
  ChatLiveState,
  ChatRequest,
  SdkAnswerResult,
  SdkHeld,
  SdkRelayed,
  SdkState,
} from '../shared/types.ts';
import {
  ChatAnswerError,
  type ChatLive,
  ENDED_MS,
  type HeldCall,
  type SdkSource,
} from './chat-live.ts';
import {
  acceptSdkRequest,
  answerSdkElicitation,
  answerSdkRefusal,
  answerSdkRequest,
  closeSdkRequest,
  holdSdkElicitation,
  holdSdkRefusal,
  holdSdkRequest,
  keepSdkRequest,
  readSdkMessage,
  readSdkState,
  type SdkAuto,
  type SdkLive,
  type SdkStep,
  sdkAsleep,
  sdkLive,
  sdkLiveState,
  sdkRequestOf,
  sdkWaitsFor,
  settleSdk,
  timeSdkElicitation,
} from './sdk-live.ts';

/** At most one `live` event per session in this long; the last one always goes out. */
export const GROUP_MS = 50;
const FOLLOW_MS = 1000;
/** The records are read at least this often, whatever the store's version says. */
const FOLLOW_ANYWAY_MS = 30_000;
const RETRY_MS = 500;
const RETRY_MAX_MS = 5000;
/** How long until a daemon without the feature is asked again: only a restart gives it one. */
const RETRY_OLD_MS = 30_000;
const ANSWER_MS = 15_000;
/** How long after a failed try a request is accepted by itself again. */
const AUTO_AGAIN_MS = 5000;
/** Requests kept for a person that are remembered past a restart of the server. */
const KEPT_MAX = 200;

/** An older daemon's answer to a call it does not have. */
export const isUnknownMethod = (error: unknown): boolean =>
  error instanceof DaemonError && /unknown method/.test(error.message);

/** What the daemon's own sdk calls answer, an older daemon's `unknown method` in words. */
export async function sdkCall<T>(ask: Promise<T>): Promise<T> {
  try {
    return await ask;
  } catch (error) {
    if (isUnknownMethod(error)) throw new DaemonError(RESTART_FIRST, 409);
    throw error;
  }
}

export interface SdkSessionsOptions {
  db: Db;
  chat: ChatLive;
  /** The session daemon's socket. */
  socket?: string;
  /** Tells the pages that what waits on the owner, or whether it works, changed. */
  notify?: (sessions: string[]) => void;
  /** What decides whether a session's request is accepted by itself; none when not given. */
  auto?: (session: { id: string; cwd: string }) => SdkAuto | null;
  /** A request was accepted by itself: keep it, say so (as a hook's input, and the rule). */
  onAuto?: (input: Record<string, unknown>, rule: AutoAcceptRule) => void;
  /** What a session's stream said of a plan limit, and when it said so. */
  onLimit?: (limit: LimitInfo, at: number) => void;
  /** Where the requests kept for a person are remembered between runs of the server. */
  keptFile?: string;
  now?: () => number;
  /** How often the records are read, and the waits; tests shorten them. */
  followMs?: number;
  groupMs?: number;
  retryMs?: number;
}

type Context = Omit<SdkSessionsOptions, 'keptFile' | 'followMs'> & {
  socket: string;
  now: () => number;
  groupMs: number;
  retryMs: number;
  kept: Kept;
};

/**
 * The requests the owner kept for a person (Don't accept on the card). The daemon holds a request
 * past a restart of the server, whose countdown is over by then: without this it would be accepted
 * all the same.
 */
class Kept {
  #ids: string[] = [];

  constructor(private readonly file: string) {
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(raw)) this.#ids = raw.filter((id): id is string => typeof id === 'string');
    } catch {
      // none kept yet
    }
  }

  has(id: string): boolean {
    return this.#ids.includes(id);
  }

  add(id: string): void {
    if (this.has(id)) return;
    this.#ids = [...this.#ids, id].slice(-KEPT_MAX);
    try {
      writeFileSync(this.file, JSON.stringify(this.#ids), { mode: 0o600 });
    } catch (error) {
      console.error('vitrine: a request kept for you is not remembered past a restart:', error);
    }
  }
}

/** Follows every session that runs through the Agent SDK. */
export class SdkSessions {
  readonly #context: Context;
  readonly #followMs: number;
  readonly #followed = new Map<string, Subscription>();
  #timer: ReturnType<typeof setInterval> | null = null;
  /** The store's version when the records were last read, and when that was; null: not read. */
  #read: { version: string; at: number } | null = null;

  constructor({ keptFile, followMs, ...options }: SdkSessionsOptions) {
    this.#followMs = followMs ?? FOLLOW_MS;
    this.#context = {
      ...options,
      socket: options.socket ?? socketPath(),
      now: options.now ?? Date.now,
      groupMs: options.groupMs ?? GROUP_MS,
      retryMs: options.retryMs ?? RETRY_MS,
      kept: new Kept(keptFile ?? join(homeDir(), 'sdk-kept.json')),
    };
  }

  start(): void {
    this.follow();
    this.#timer ??= setInterval(() => {
      if (this.#mayDiffer()) timed('sdk sessions', () => this.follow());
    }, this.#followMs);
  }

  /**
   * Whether the records may say something else than when they were last read. Whatever starts,
   * wakes, switches or ends a session (the daemon, a command, this server) writes its record, so
   * the store's version says so without a look at the table; one whose subscription ended may be
   * followed anew without a write.
   */
  #mayDiffer(): boolean {
    const read = this.#read;
    if (!read || performance.now() - read.at >= FOLLOW_ANYWAY_MS) return true;
    for (const subscription of this.#followed.values()) if (subscription.over) return true;
    try {
      return storeVersion(this.#context.db) !== read.version;
    } catch {
      return true;
    }
  }

  /** One subscription per record that runs through the SDK, as the daemon wrote them; no more. */
  follow(): void {
    // Before the version is read: its own write is no reason to look again.
    try {
      markSdkSessions(this.#context.db, this.#context.now());
    } catch (error) {
      console.error('vitrine: the sessions through the Agent SDK could not be marked:', error);
    }
    try {
      // Read before the records: a write in between has them read again.
      const read = { version: storeVersion(this.#context.db), at: performance.now() };
      const rows = new Map(runningSdk(this.#context.db).map((row) => [row.id, row]));
      for (const [id, subscription] of this.#followed) {
        if (rows.has(id) && !subscription.over) continue;
        subscription.end();
        this.#followed.delete(id);
      }
      for (const row of rows.values()) {
        if (this.#followed.has(row.id)) continue;
        this.#followed.set(row.id, new Subscription(this.#context, row));
      }
      this.#read = read;
    } catch (error) {
      console.error('vitrine: the sessions through the Agent SDK could not be read:', error);
    }
  }

  /**
   * The plan limit that stopped this session, from its stream; null when its last turn says
   * otherwise, undefined when nothing was heard of one (asleep, in a terminal, not followed yet).
   */
  limitStop(id: string): LimitStop | null | undefined {
    return this.#followed.get(id)?.limitStop;
  }

  /** The server stops: the daemon keeps the sessions and what they ask. */
  close(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    for (const subscription of this.#followed.values()) subscription.close();
    this.#followed.clear();
  }
}

/** An answer: the next state, and what goes back to the SDK; null for a request held no more. */
type Apply = (state: SdkLive, now: number) => SdkStep & { result: unknown };

/** One session's subscription, from its record running to its sleep. */
class Subscription implements SdkSource {
  readonly #c: Context;
  readonly #id: string;
  readonly #cwd: string;
  #live: SdkLive;
  /** The Claude session ChatLive has it under; null while Claude Code has not said it. */
  #key: string | null = null;
  #conn: DaemonConnection | null = null;
  /** The newest message read. */
  #seq = 0;
  /** The daemon that counted it. */
  #daemon: number | null = null;
  #pid: number | null = null;
  /** The daemon lets a server hold an MCP server's question past its time (sdkHold). */
  #canHold = false;
  /** The holds asked for on this connection and not answered, by the call's number. */
  readonly #holding = new Map<number, SdkHeld>();
  #calls = 0;
  #tries = 0;
  /** What the daemon last refused an attach with. */
  #refused: string | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  /** The countdowns of requests accepted by themselves. */
  readonly #autos = new Map<string, ReturnType<typeof setTimeout>>();
  /** Answers on their way to the daemon, and what each makes of the state once it took them. */
  readonly #answering = new Map<string, Apply>();
  #pushedAt = 0;
  #push: ReturnType<typeof setTimeout> | null = null;
  #lapse: ReturnType<typeof setTimeout> | null = null;
  /** Changes are gathered, for one event at the end. */
  #gathering = false;
  /** What the pages were last told by `notify`, and the status since when. */
  #told = '';
  #status: { word: 'busy' | 'waiting' | 'idle'; at: number };
  /** Ended: the next look at the records may follow the session anew. */
  over = false;
  #closed = false;

  constructor(context: Context, row: { id: string; cwd: string; claudeSessionId: string | null }) {
    this.#c = context;
    this.#id = row.id;
    this.#cwd = row.cwd;
    this.#live = sdkLive(row.claudeSessionId ?? '');
    this.#status = { word: 'idle', at: context.now() };
    this.#place();
    void this.#connect();
  }

  get limitStop(): LimitStop | null | undefined {
    return this.over ? undefined : this.#live.stop;
  }

  // -------------------------------------------------------- the connection

  #guard(what: string, run: () => void): void {
    try {
      run();
    } catch (error) {
      console.error(`vitrine: ${what} of ${this.#id} (Agent SDK):`, error);
    }
  }

  async #connect(): Promise<void> {
    const { socket } = this.#c;
    let again = this.#wait();
    this.#tries++;
    try {
      const said = await hello(socket);
      if (this.over) return;
      if (said && !said.features?.includes(SDK_FEATURE)) {
        again = RETRY_OLD_MS;
      } else if (said) {
        const params = { id: this.#id };
        const restarted = this.#daemon !== null && this.#daemon !== said.startedAt;
        // A restarted daemon counts anew.
        if (restarted) this.#seq = 0;
        this.#daemon = said.startedAt;
        this.#canHold = said.features?.includes(SDK_HOLD_FEATURE) ?? false;
        const pending = await call('sdkPending', params, { socket });
        const since = await call('sdkSince', { ...params, seq: this.#seq }, { socket });
        if (this.over) return;
        this.#gather(() => this.#catchUp(pending, since, restarted));
        await this.#attach();
        return;
      }
    } catch (error) {
      if (isUnknownMethod(error)) again = RETRY_OLD_MS;
      // Not running (any more), or the daemon went: asked again while the record says it runs.
    }
    this.#later(again);
  }

  /** The wait before the next try: it doubles until an attach is taken. */
  #wait(): number {
    return Math.min(this.#c.retryMs * 2 ** this.#tries, RETRY_MAX_MS);
  }

  #later(ms: number): void {
    if (this.over || this.#retry) return;
    this.#retry = setTimeout(() => {
      this.#retry = null;
      void this.#connect();
    }, ms);
  }

  /** What happened while nobody listened: at a server's start, or with the daemon gone. */
  #catchUp(
    pending: { requests: SdkHeld[]; state: SdkState },
    since: { messages: SdkRelayed[]; seq: number },
    restarted: boolean,
  ): void {
    // The turn and its requests went with the daemon that ran them.
    if (restarted) this.#take(settleSdk(this.#live, this.#c.now()));
    const held = new Set(pending.requests.map((r) => r.requestId));
    for (const { request } of this.#live.held) {
      if (held.has(request.id)) continue;
      this.#settle(request.id, restarted ? 'restart' : 'elsewhere', null);
    }
    // The state first: it is older than the messages asked for after it, and a turn that began
    // in between must not be ended by it. The attach says the newest one last.
    this.#state(pending.state);
    // Some may be gone (`gap`): the transcript has them, and what is here stays as it is.
    for (const relayed of since.messages) this.#read(relayed);
    // Lower than what was read when the daemon counts anew: its next message is not an old one.
    this.#seq = since.seq;
    for (const request of pending.requests) this.#hold(request);
    this.#armAll();
  }

  async #attach(): Promise<void> {
    let opened: DaemonConnection | null = null;
    const conn = await DaemonConnection.open(
      {
        message: (m) => {
          if (opened && this.#conn === opened) this.#guard('a frame', () => this.#frame(m));
        },
        output: () => {},
        screen: () => {},
        close: () => {
          if (!opened || this.#conn !== opened) return;
          this.#conn = null;
          this.#guard('a lost connection', () => this.#letGo());
          this.#later(this.#wait());
        },
      },
      this.#c.socket,
    );
    if (this.over) {
      conn.close();
      return;
    }
    if (conn.closed) {
      this.#later(this.#wait());
      return;
    }
    opened = conn;
    this.#conn = conn;
    conn.send({ t: 'attach', session: this.#id, view: 'sdk', since: this.#seq });
  }

  #frame(m: ServerMessage): void {
    switch (m.t) {
      case 'attached':
        this.#tries = 0;
        break;
      case 'sdk':
        this.#read(m);
        break;
      case 'sdk-request':
        this.#hold(m.request);
        this.#armAll();
        break;
      case 'result':
        this.#held(m);
        break;
      case 'sdk-settled':
        this.#settle(
          m.requestId,
          m.how === 'cancelled' ? 'interrupted' : m.how === 'lost' ? 'restart' : 'elsewhere',
          m.how === 'answered' ? null : (m.why ?? null),
        );
        break;
      case 'sdk-state':
        this.#state(m.state);
        break;
      case 'state':
        if (m.session.state !== 'running') this.end();
        break;
      case 'exit':
      case 'removed':
        this.end();
        break;
      case 'error':
        // Said once: it is asked again while the record says the session runs.
        if (m.message !== this.#refused) {
          console.warn(`vitrine: the session daemon does not relay ${this.#id}: ${m.message}`);
        }
        this.#refused = m.message;
        break;
      default:
        // sdk-gap: what it has stays, and the transcript has the rest.
        break;
    }
  }

  // --------------------------------------------------------------- its state

  #read({ seq, at, message }: SdkRelayed): void {
    if (seq <= this.#seq) return;
    this.#seq = seq;
    const heard = message as SDKMessage;
    this.#take(readSdkMessage(this.#live, heard, at));
    if (heard.type !== 'rate_limit_event') return;
    const limit = limitInfoOf(heard.rate_limit_info);
    if (limit) this.#guard('a plan limit', () => this.#c.onLimit?.(limit, at));
  }

  #state(said: SdkState): void {
    this.#pid = said.pid;
    this.#take(readSdkState(this.#live, said, this.#c.now()));
    // The process may be another with nothing else changed.
    this.#follow();
  }

  #hold(held: SdkHeld): void {
    // Only a person answers an MCP server's question; an older daemon declines it in its time.
    if (held.kind === 'elicitation') {
      const until = this.#canHold ? NO_EXPIRY : undefined;
      this.#take(holdSdkElicitation(this.#live, held, this.#c.now(), until));
      this.#claim(held);
      return;
    }
    // Claude Code's own dialogs: the daemon asks for the one this build draws, a newer one may hold
    // another. That one is left alone, and closed by the daemon in its time.
    if (held.kind === 'dialog') {
      if (held.tool !== REFUSAL_DIALOG) return;
      const until = this.#canHold ? NO_EXPIRY : undefined;
      this.#take(holdSdkRefusal(this.#live, held, this.#c.now(), until));
      this.#claim(held);
      return;
    }
    const asked = sdkRequestOf(held);
    if (!asked) return;
    let auto: SdkAuto | null = null;
    try {
      const { kept } = this.#c;
      if (!kept.has(asked.requestId)) {
        auto = this.#c.auto?.({ id: this.#id, cwd: this.#cwd }) ?? null;
      }
    } catch (error) {
      console.error('vitrine: accepting a prompt by itself could not be decided:', error);
    }
    this.#take(holdSdkRequest(this.#live, asked, this.#c.now(), auto));
  }

  /**
   * Tells the daemon that a card shows the question, so that it does not decline it. The hold ends
   * with the connection it is made on, so it is this one, and made again on the next: an attach is
   * told every request held (those of sdkPending, after a restart of the server too).
   */
  #claim(held: SdkHeld): void {
    if (!this.#canHold || !this.#conn) return;
    const id = ++this.#calls;
    this.#holding.set(id, held);
    const params = { id: this.#id, requestId: held.requestId };
    this.#conn.send({ t: 'call', id, method: 'sdkHold', params });
  }

  /** The answer to a claim: a question the daemon does not hold for the card keeps its time. */
  #held(answer: Extract<ServerMessage, { t: 'result' }>): void {
    const asked = this.#holding.get(answer.id);
    this.#holding.delete(answer.id);
    if (!asked) return;
    if (answer.ok && (answer.value as Calls['sdkHold']['result']).ok) return;
    const until = asked.arrivedAt + ELICIT_ANSWER_MS;
    this.#take(timeSdkElicitation(this.#live, asked.requestId, until, this.#c.now()));
  }

  /** The connection went, and its holds with it: the daemon counts their time anew. */
  #letGo(): void {
    this.#holding.clear();
    if (!this.#canHold) return;
    const now = this.#c.now();
    for (const { id } of this.requests()) {
      this.#take(timeSdkElicitation(this.#live, id, now + ELICIT_ANSWER_MS, now));
    }
  }

  /** The daemon says a request is over; one answered from here ends as that answer says. */
  #settle(
    requestId: string,
    why: 'interrupted' | 'elsewhere' | 'restart',
    said: string | null,
  ): void {
    const mine = why === 'elsewhere' ? this.#answering.get(requestId) : undefined;
    const now = this.#c.now();
    this.#take(
      mine ? mine(this.#live, now) : closeSdkRequest(this.#live, requestId, why, now, said),
    );
  }

  /** The next state: the pages hear of it when it changed anything they show. */
  #take({ state, events }: SdkStep): void {
    this.#live = state;
    for (const id of this.#autos.keys()) {
      if (!state.held.some((h) => h.request.id === id && h.request.auto)) this.#disarm(id);
    }
    if (events.length > 0) this.#changed();
  }

  #gather(run: () => void): void {
    this.#gathering = true;
    try {
      run();
    } finally {
      this.#gathering = false;
      this.#changed();
    }
  }

  #changed(): void {
    if (this.#gathering || this.#closed) return;
    this.#place();
    this.#follow();
    this.#watchEnded();
    if (this.#push) return;
    const wait = this.#pushedAt + this.#c.groupMs - Date.now();
    if (wait <= 0) this.#tell();
    else this.#push = setTimeout(() => this.#guard('an event', () => this.#tell()), wait);
  }

  #tell(): void {
    if (this.#push) clearTimeout(this.#push);
    this.#push = null;
    this.#pushedAt = Date.now();
    if (this.#key !== null) this.#c.chat.tell(this.#key);
  }

  /** Under its Claude session's id in ChatLive: known from its start, or another after /clear. */
  #place(): void {
    const id = this.#live.sessionId || null;
    if (id === this.#key) return;
    const old = this.#key;
    this.#key = id;
    this.#told = '';
    if (old !== null) {
      followLive(old, null);
      this.#c.chat.release(old, this);
    }
    if (id !== null) this.#c.chat.adopt(id, this);
  }

  /** What every reader of Claude's live files is told of it, and the pages when it changed. */
  #follow(): void {
    if (this.#key === null || this.#gathering || this.over || this.#closed) return;
    const oldest = this.#live.held[0]?.request;
    const word = oldest ? 'waiting' : this.#live.turn ? 'busy' : 'idle';
    if (oldest) this.#status = { word, at: oldest.at };
    else if (word !== this.#status.word) this.#status = { word, at: this.#c.now() };
    if (this.#pid !== null) {
      followLive(this.#key, {
        sessionId: this.#key,
        pid: this.#pid,
        cwd: this.#cwd,
        status: word,
        waitingFor: oldest ? sdkWaitsFor(oldest) : null,
        statusAt: this.#status.at,
      });
    }
    const told = [word, ...this.#live.held.map((h) => h.request.id)].join('\n');
    if (told === this.#told) return;
    this.#told = told;
    this.#c.notify?.([this.#key]);
  }

  /** The card that closed goes after its while. */
  #watchEnded(): void {
    const { ended } = this.#live;
    if (this.#lapse) clearTimeout(this.#lapse);
    this.#lapse = null;
    if (!ended) return;
    const left = ended.at + ENDED_MS - this.#c.now();
    if (left <= 0) return;
    this.#lapse = setTimeout(
      () =>
        this.#guard('a closed card', () => {
          this.#lapse = null;
          if (this.over) this.#release();
          else this.#tell();
        }),
      left + 1,
    );
    this.#lapse.unref();
  }

  // ------------------------------------------------------------ the requests

  state(): ChatLiveState {
    return sdkLiveState(this.#live, this.#c.now());
  }

  requests(): readonly ChatRequest[] {
    return this.#live.held.map((h) => h.request);
  }

  #holds(requestId: string): boolean {
    return this.#live.held.some((h) => h.request.id === requestId);
  }

  #gone(requestId: string): ChatAnswerResponse {
    const { ended } = this.#live;
    return { outcome: 'gone', ended: ended?.id === requestId ? ended : null };
  }

  /** Hands the daemon an answer; true once it took it, and the card closed as `apply` says. */
  async #send(
    requestId: string,
    result: SdkAnswerResult,
    apply: Apply,
  ): Promise<{ ok: true } | { ok: false; why: string }> {
    this.#answering.set(requestId, apply);
    try {
      const { socket } = this.#c;
      const said = await sdkCall(
        call('sdkAnswer', { id: this.#id, requestId, result }, { socket, timeoutMs: ANSWER_MS }),
      );
      // Its frame may have come first and closed the card already.
      if (said.ok) this.#take(apply(this.#live, this.#c.now()));
      return said;
    } finally {
      this.#answering.delete(requestId);
    }
  }

  async answer(requestId: string, given: ChatAnswer): Promise<ChatAnswerResponse> {
    const asked = this.requests().find((r) => r.id === requestId);
    const apply: Apply = (state, now) => {
      if (asked?.kind === 'elicitation') return answerSdkElicitation(state, requestId, given, now);
      if (asked?.kind === 'refusal') return answerSdkRefusal(state, requestId, given, now);
      return answerSdkRequest(state, requestId, given, now);
    };
    const { result } = apply(this.#live, this.#c.now());
    if (!result) return this.#gone(requestId);
    if (this.#answering.has(requestId)) {
      throw new ChatAnswerError('This request is being answered already.', 409);
    }
    this.#disarm(requestId);
    let refused: string | null = null;
    try {
      const said = await this.#send(requestId, result as SdkAnswerResult, apply);
      if (!said.ok) refused = said.why;
    } catch (error) {
      // The owner gave an answer: the setting must not give another in its place.
      this.keep(requestId);
      throw error;
    }
    if (refused === null) return { ...this.#gone(requestId), outcome: 'answered' };
    if (!this.#holds(requestId)) return this.#gone(requestId);
    this.keep(requestId);
    throw new ChatAnswerError(refused, 409);
  }

  keep(requestId: string): boolean {
    if (!this.#holds(requestId)) return false;
    this.#c.kept.add(requestId);
    this.#take(keepSdkRequest(this.#live, requestId, this.#c.now()));
    return true;
  }

  callOf(requestId: string): HeldCall | null {
    const held = this.#live.held.find((h) => h.request.id === requestId);
    if (!held || held.request.kind === 'elicitation' || held.request.kind === 'refusal') {
      return null;
    }
    return { tool: held.request.tool, input: held.input, cwd: this.#cwd };
  }

  /** A countdown for each held request the setting accepts, from when it reached the daemon. */
  #armAll(): void {
    for (const { request } of this.#live.held) {
      if (request.auto && !this.#autos.has(request.id)) this.#arm(request.id, request.auto.at);
    }
  }

  #arm(requestId: string, at: number): void {
    this.#disarm(requestId);
    const wait = Math.max(0, at - this.#c.now());
    this.#autos.set(
      requestId,
      setTimeout(() => {
        this.#autos.delete(requestId);
        void this.#accept(requestId);
      }, wait),
    );
  }

  #disarm(requestId: string): void {
    const timer = this.#autos.get(requestId);
    if (timer) clearTimeout(timer);
    this.#autos.delete(requestId);
  }

  /** The wait is over and nobody answered: the setting accepts it, once. */
  async #accept(requestId: string): Promise<void> {
    const held = this.#live.held.find((h) => h.request.id === requestId);
    const auto = held?.request.auto;
    if (!held || !auto || this.#answering.has(requestId) || this.over || this.#closed) return;
    // A timer may fire a moment early.
    if (this.#c.now() < auto.at) return this.#arm(requestId, auto.at);
    const apply: Apply = (state, now) => acceptSdkRequest(state, requestId, now);
    const { result } = apply(this.#live, this.#c.now());
    if (!result) return;
    try {
      const said = await this.#send(requestId, result as SdkAnswerResult, apply);
      if (!said.ok) {
        // Not taken: a person's, unless it is over already.
        this.keep(requestId);
        return;
      }
      this.#c.onAuto?.(
        {
          session_id: this.#key ?? '',
          cwd: this.#cwd,
          tool_name: held.request.tool,
          tool_input: held.input,
        },
        auto.rule,
      );
    } catch (error) {
      console.error(`vitrine: a request of ${this.#id} could not be accepted by itself:`, error);
      if (this.#holds(requestId) && !this.over && !this.#closed) {
        this.#arm(requestId, this.#c.now() + AUTO_AGAIN_MS);
      }
    }
  }

  // ------------------------------------------------------------------ its end

  #stop(): void {
    this.over = true;
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    for (const id of [...this.#autos.keys()]) this.#disarm(id);
    const conn = this.#conn;
    this.#conn = null;
    conn?.close();
    if (this.#key !== null) followLive(this.#key, null);
  }

  #release(): void {
    if (this.#lapse) clearTimeout(this.#lapse);
    this.#lapse = null;
    if (this.#push) clearTimeout(this.#push);
    this.#push = null;
    if (this.#key !== null) this.#c.chat.release(this.#key, this);
  }

  /** It sleeps, exited or was removed: its requests close, its state goes. */
  end(): void {
    if (this.over) return;
    this.#guard('the end', () => {
      const why = this.#conn ? 'stopped' : 'restart';
      this.#stop();
      const now = this.#c.now();
      for (const { request } of this.#live.held) {
        this.#live = closeSdkRequest(this.#live, request.id, why, now).state;
      }
      this.#live = sdkAsleep(this.#live, now).state;
      const { ended } = this.state();
      if (ended) {
        this.#watchEnded();
        this.#tell();
      } else this.#release();
      if (this.#key !== null) this.#c.notify?.([this.#key]);
    });
  }

  /** The server stops: nothing is told, the session goes on. */
  close(): void {
    this.#closed = true;
    this.#stop();
    this.#release();
  }
}
