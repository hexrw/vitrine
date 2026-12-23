// A fake session daemon that runs sessions through the Agent SDK, on a real Unix socket: the
// contract's calls (src/daemon/protocol.ts) answered from what a test sets up, and its frames sent
// to whoever attached with the view `sdk`. It starts no process and knows no `claude`. For the
// server's tests, and for the page's: `new SdkDaemonFake(socket)`, then `add`, `relay`, `hold`.
//
// `features` and `unknown` make it an older daemon; `restart` a new one that counts anew.
import { rmSync } from 'node:fs';
import type { HostedRow } from '../src/core/hosted.ts';
import { HostedError, toHosted } from '../src/core/hosted.ts';
import {
  type CreateParams,
  FRAME_JSON,
  FrameReader,
  jsonFrame,
  parseMessage,
  SDK_FEATURE,
  SDK_HOLD_FEATURE,
  SDK_NO_TERMINAL,
  SDK_SWITCH_FEATURE,
  type ServerMessage,
} from '../src/daemon/protocol.ts';
import type {
  HostedBacking,
  HostedSession,
  SdkAnswerResult,
  SdkHeld,
  SdkRelayed,
  SdkSettledHow,
  SdkState,
} from '../src/shared/types.ts';

interface Peer {
  reader: FrameReader;
  /** The session it attached to, with the view. */
  session: string | null;
  /** What the socket's buffer (8 kB on macOS) had no room for yet. */
  unsent: Uint8Array;
}
type Socket = Bun.Socket<Peer>;

const NOTHING = new Uint8Array(0);
const ESC = '\x1b';
/** The daemon's own words for a prompt while a request is held (src/daemon/sdk-sessions.ts). */
export const FAKE_WAITS =
  'Claude is waiting on a question in this session: answer it there, or force the prompt';

/** Writes what the socket takes; the rest goes out as it drains. */
function flush(s: Socket): void {
  const { unsent } = s.data;
  if (unsent.byteLength > 0) s.data.unsent = unsent.subarray(Math.max(0, s.write(unsent)));
}

function write(s: Socket, message: ServerMessage): void {
  s.data.unsent = Buffer.concat([s.data.unsent, jsonFrame(message)]);
  flush(s);
}

export interface FakeSdkSession {
  session: HostedSession;
  state: SdkState;
  held: SdkHeld[];
  /** What the ring still holds. */
  ring: SdkRelayed[];
  /** The newest message's number. */
  seq: number;
}

export interface Asked {
  method: string;
  params: Record<string, unknown>;
}

const IDLE: SdkState = {
  turn: false,
  pending: 0,
  mode: 'default',
  model: 'model-one',
  error: null,
  queued: 0,
  sessionId: null,
  pid: null,
};

/** A request as `canUseTool` was asked it: a command, unless the test says otherwise. */
export const heldRequest = (over: Partial<SdkHeld> & { requestId: string }): SdkHeld => ({
  kind: 'tool',
  tool: 'Bash',
  input: { command: 'ls -la' },
  arrivedAt: Date.now(),
  ...over,
});

export class SdkDaemonFake {
  features: string[] = [
    'wake-queue',
    'model',
    'start-options',
    SDK_FEATURE,
    SDK_SWITCH_FEATURE,
    SDK_HOLD_FEATURE,
  ];
  startedAt = 1;
  /** What `read` answers: the last reply it still knows. */
  said = 'Its last reply.';
  /** What `read` says a terminal's input box holds unsent. */
  draft: string | null = null;
  /** Methods answered as an older daemon does. */
  readonly unknown = new Set<string>();
  /** Why a call is answered `ok: false` (`prompt`: refused with 409), by method. */
  readonly refuses = new Map<string, string>();
  /** Makes the record of a session it is told to create, which it then runs; null: it keeps none. */
  creates: ((params: CreateParams) => HostedRow) | null = null;
  /** Every call, in order. */
  readonly asked: Asked[] = [];
  /** Every attach, in order. */
  readonly attaches: { session: string; view: unknown; since: unknown }[] = [];
  /** Every answer given to a held request. */
  readonly answers: { requestId: string; result: SdkAnswerResult }[] = [];
  /** Every sdkHold it took, and whether the connection it came on is attached to the session. */
  readonly holds: { requestId: string; attached: boolean }[] = [];
  readonly sessions = new Map<string, FakeSdkSession>();
  readonly #peers = new Set<Socket>();
  #listener: Bun.UnixSocketListener<Peer> | null = null;

  constructor(readonly socket: string) {
    this.start();
  }

  start(): void {
    if (this.#listener) return;
    rmSync(this.socket, { force: true });
    this.#listener = Bun.listen<Peer>({
      unix: this.socket,
      socket: {
        open: (s) => {
          s.data = { reader: new FrameReader(), session: null, unsent: NOTHING };
          this.#peers.add(s);
        },
        data: (s, chunk) => this.#received(s, new Uint8Array(chunk)),
        drain: flush,
        close: (s) => {
          this.#peers.delete(s);
        },
      },
    });
  }

  /** Gone, with every connection. */
  stop(): void {
    this.#listener?.stop(true);
    this.#listener = null;
    this.#peers.clear();
  }

  /** A new daemon on the same socket: what it held is gone, and it counts from 1 again. */
  restart(): void {
    this.stop();
    this.startedAt++;
    for (const s of this.sessions.values()) {
      s.held = [];
      s.ring = [];
      s.seq = 0;
      s.state = { ...s.state, turn: false, pending: 0, queued: 0 };
    }
    this.start();
  }

  /** How many are attached to a session with the view now. */
  viewers(id: string): number {
    return [...this.#peers].filter((s) => s.data.session === id).length;
  }

  calls(method: string): Asked[] {
    return this.asked.filter((a) => a.method === method);
  }

  /**
   * The calls that ask for a screen or type keys: `read`, and `send` of anything but a lone Esc.
   * What acts on a session without a terminal by itself makes none.
   */
  screenCalls(): Asked[] {
    return this.asked.filter(
      ({ method, params }) => method === 'read' || (method === 'send' && params.data !== ESC),
    );
  }

  /** The prompts it was given, in order. */
  prompts(id: string): string[] {
    return this.calls('prompt')
      .filter((a) => a.params.id === id)
      .map((a) => String(a.params.text));
  }

  /** A session it runs, or one asleep, from its record. */
  add(row: HostedRow, state: Partial<SdkState> = {}): FakeSdkSession {
    const made: FakeSdkSession = {
      session: toHosted(row),
      state: { ...IDLE, sessionId: row.claudeSessionId, pid: process.pid, ...state },
      held: [],
      ring: [],
      seq: 0,
    };
    this.sessions.set(row.id, made);
    return made;
  }

  /** One message of the SDK, numbered, kept and sent. */
  relay(id: string, message: unknown, at = Date.now()): void {
    const s = this.#session(id);
    const relayed = { seq: ++s.seq, at, message };
    s.ring.push(relayed);
    this.#send(id, { t: 'sdk', ...relayed });
  }

  say(id: string, state: Partial<SdkState>): void {
    const s = this.#session(id);
    s.state = { ...s.state, ...state };
    this.#send(id, { t: 'sdk-state', state: s.state });
  }

  hold(id: string, request: SdkHeld): void {
    const s = this.#session(id);
    s.held.push(request);
    this.#send(id, { t: 'sdk-request', request });
    this.say(id, { pending: s.held.length });
  }

  settle(id: string, requestId: string, how: SdkSettledHow, why?: string): void {
    const s = this.#session(id);
    s.held = s.held.filter((r) => r.requestId !== requestId);
    this.#send(id, { t: 'sdk-settled', requestId, how, ...(why ? { why } : {}) });
    this.say(id, { pending: s.held.length });
  }

  /** Its `claude` ended, as asked: what it held is lost first. */
  exit(id: string): void {
    const s = this.#session(id);
    for (const { requestId } of [...s.held]) this.settle(id, requestId, 'lost');
    s.state = { ...s.state, turn: false, pid: null };
    this.#send(id, { t: 'exit', code: 0, signal: null, stopped: true });
  }

  #session(id: string): FakeSdkSession {
    const s = this.sessions.get(id);
    if (!s) throw new Error(`the fake daemon has no session ${id}`);
    return s;
  }

  #send(id: string, message: ServerMessage): void {
    for (const s of this.#peers) if (s.data.session === id) write(s, message);
  }

  #received(s: Socket, chunk: Uint8Array): void {
    for (const frame of s.data.reader.push(chunk)) {
      if (frame.type !== FRAME_JSON) continue;
      const m = parseMessage(frame.payload);
      if (m?.t === 'attach') this.#attach(s, m);
      if (m?.t !== 'call') continue;
      const id = Number(m.id);
      const method = String(m.method);
      const params = (m.params ?? {}) as Record<string, unknown>;
      this.asked.push({ method, params });
      try {
        write(s, { t: 'result', id, ok: true, value: this.#answer(method, params, s) });
      } catch (error) {
        const said = error instanceof Error ? error.message : String(error);
        const own = error instanceof HostedError ? error.status : 400;
        const status = said.startsWith('no session') ? 404 : own;
        write(s, { t: 'result', id, ok: false, error: said, status });
      }
    }
  }

  #attach(s: Socket, m: Record<string, unknown>): void {
    const id = String(m.session);
    this.attaches.push({ session: id, view: m.view, since: m.since });
    const known = this.sessions.get(id);
    if (!known) {
      write(s, { t: 'error', message: `no session ${id}` });
      s.end();
      return;
    }
    s.data.session = id;
    const { session, ring, held, state } = known;
    const since = typeof m.since === 'number' ? m.since : null;
    write(s, { t: 'attached', session });
    for (const relayed of ring) {
      if (since !== null && relayed.seq > since) write(s, { t: 'sdk', ...relayed });
    }
    for (const request of held) write(s, { t: 'sdk-request', request });
    write(s, { t: 'sdk-state', state });
  }

  #answer(method: string, params: Record<string, unknown>, from: Socket): unknown {
    if (this.unknown.has(method)) throw new Error(`unknown method ${method}`);
    if (method === 'hello') {
      const { socket, startedAt, features } = this;
      const counts = { running: this.sessions.size, sessions: this.sessions.size };
      return { protocol: 1, pid: 1, startedAt, socket, features, ...counts };
    }
    if (method === 'list') return [...this.sessions.values()].map((s) => this.#listed(s));
    if (method === 'create') return this.#created(params as unknown as CreateParams);
    const s = this.#session(String(params.id));
    const why = this.refuses.get(method);
    switch (method) {
      case 'get':
        return this.#listed(s);
      case 'wake':
      case 'queueWake':
        this.#woken(s);
        return this.#listed(s);
      case 'prompt':
        if (why) throw new HostedError(why, 409);
        if (s.held.length > 0 && params.force !== true) throw new HostedError(FAKE_WAITS, 409);
        this.#woken(s);
        // As the real one: a turn runs from the prompt on, or the message waits for the one there.
        if (s.session.backing === 'chat') {
          const { turn, queued } = s.state;
          this.say(s.session.id, turn ? { queued: queued + 1 } : { turn: true });
        }
        return this.#listed(s);
      case 'stop':
        this.exit(s.session.id);
        s.session = { ...s.session, state: 'sleeping', pid: null };
        return this.#listed(s);
      case 'send':
        if (s.session.backing === 'chat') {
          if (params.data !== ESC) throw new HostedError(SDK_NO_TERMINAL, 409);
          this.say(s.session.id, { turn: false });
        }
        return { sent: 1 };
      case 'read':
        return { text: this.said, cols: 80, rows: 24, state: s.session.state, draft: this.draft };
      case 'sdkPending':
        return { requests: s.held, seq: s.seq, state: s.state };
      case 'sdkSince': {
        const after = Number(params.seq);
        const oldest = s.ring[0]?.seq ?? s.seq + 1;
        return {
          messages: s.ring.filter((r) => r.seq > after),
          gap: after > s.seq || oldest > after + 1,
          seq: s.seq,
        };
      }
      case 'sdkAnswer': {
        if (why) return { ok: false, why };
        const requestId = String(params.requestId);
        if (!s.held.some((r) => r.requestId === requestId)) {
          return { ok: false, why: 'This request is not held any more.' };
        }
        this.answers.push({ requestId, result: params.result as SdkAnswerResult });
        this.settle(s.session.id, requestId, 'answered');
        return { ok: true };
      }
      // It declines nothing by itself: a test settles what a hold did not keep.
      case 'sdkHold': {
        if (why) return { ok: false, why };
        const requestId = String(params.requestId);
        if (!s.held.some((r) => r.requestId === requestId && r.kind === 'elicitation')) {
          return { ok: false, why: 'This request is not held any more.' };
        }
        this.holds.push({ requestId, attached: from.data.session === s.session.id });
        return { ok: true };
      }
      case 'sdkSend':
        return why ? { ok: false, why } : { ok: true, uuid: String(params.uuid ?? 'uuid-made') };
      // The mode and model in effect from now on, as the daemon's state tells them.
      case 'sdkControl': {
        if (why) return { ok: false, why };
        const [value] = params.args as (string | null)[];
        if (params.method === 'setPermissionMode') s.state = { ...s.state, mode: value ?? null };
        if (params.method === 'setModel') s.state = { ...s.state, model: value ?? null };
        return { ok: true };
      }
      case 'sdkWithdraw':
        return why ? { ok: false, why } : { ok: true };
      case 'switchBacking':
        if (why) return { ok: false, why };
        if (s.session.backing === 'chat') this.exit(s.session.id);
        s.session = { ...s.session, backing: params.to as HostedBacking };
        return { ok: true };
      default:
        throw new Error(`unknown method ${method}`);
    }
  }

  #woken(s: FakeSdkSession): void {
    if (s.session.state === 'running') return;
    s.session = { ...s.session, state: 'running', pid: process.pid };
    s.state = { ...s.state, turn: false, pending: 0, queued: 0, pid: process.pid };
  }

  #listed({ session, state }: FakeSdkSession): HostedSession {
    if (session.backing !== 'chat' || session.state !== 'running') return session;
    const { turn, pending, mode, model, error } = state;
    return { ...session, sdk: { turn, pending, mode, model, error } };
  }

  #created(params: CreateParams): HostedSession {
    if (this.creates) {
      const row = this.creates(params);
      return this.#listed(this.add(row, { turn: Boolean(params.prompt) }));
    }
    const id = `fake-${this.calls('create').length}`;
    return {
      id,
      title: params.title ?? null,
      cwd: params.cwd,
      claudeSessionId: null,
      backing: params.backing ?? 'terminal',
      state: 'running',
      position: 0,
      origin: 'new',
      originRef: null,
      pid: 4242,
      exitCode: null,
      cols: null,
      rows: null,
      createdAt: 1,
      updatedAt: 1,
      startedAt: 1,
      exitedAt: null,
      lastAttachedAt: null,
      status: null,
      waitingFor: null,
      viewers: 0,
      startOptions: params.startOptions ?? null,
    };
  }
}
