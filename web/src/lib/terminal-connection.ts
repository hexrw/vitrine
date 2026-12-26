// One hosted session's terminal connection, as the page holds it: connect with the terminal
// token, hand the server's frames on, send keys and sizes, and come back after a drop without
// ever leaving the screen blank. The socket, the token, the timers and the REST probe are given
// to it, so the whole life of a connection runs (and is tested) without a browser.
import type { HostedSession } from '@shared/types';
import {
  CLOSE_NO_DAEMON,
  encodeBinaryInput,
  encodeInput,
  encodeMessage,
  parseServerFrame,
  reconnectDelay,
  type TerminalSize,
} from './terminal-protocol';

/**
 * Where the link stands. `connecting`: the first attempt, nothing shown yet. `live`: attached.
 * `reconnecting`: dropped, trying again (the screen keeps what it had). `daemon-down`: the
 * session daemon is not running; tried again now and then. `removed`: the record is gone.
 * `failed`: refused for good until `retry()`. `closed`: this page closed it.
 */
export type LinkState =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'daemon-down'
  | 'removed'
  | 'failed'
  | 'closed';

export interface ExitInfo {
  code: number | null;
  signal: string | null;
  stopped: boolean;
}

/** What the connection tells the terminal on the page. */
export interface TerminalSink {
  link(state: LinkState, detail: string | null): void;
  attached(session: HostedSession): void;
  /** The terminal's one size changed (any viewer may have changed it). */
  size(size: TerminalSize): void;
  output(bytes: Uint8Array): void;
  /** Reset the terminal, resize it to `size`, then write `bytes`. */
  snapshot(bytes: Uint8Array, size: TerminalSize | null): void;
  state(session: HostedSession): void;
  exit(info: ExitInfo): void;
  /**
   * Fit to this phone (lib/phone-fit.ts): whether the terminal is at this device's size, as the
   * server said it; false as the socket goes (the server gave the size back as it ended).
   */
  fitted?(fitted: boolean): void;
}

/** The part of a WebSocket the connection uses. */
export interface SocketLike {
  binaryType: 'arraybuffer' | 'blob';
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(code?: number, reason?: string): void;
}

/** What the REST API says when a socket closed before it opened. */
export type Probe = 'ok' | 'removed' | 'daemon-down' | { refused: string };

/** What the page asks after a refused handshake. */
export interface ProbeCalls {
  list(): Promise<{ sessions: readonly { id: string }[]; daemon: boolean }>;
  /** The terminal's address without a socket: its refusal has words, a socket's has none. */
  terminal(): Promise<unknown>;
  /** The words of an answer that will not change by asking again; null for any other error. */
  refused(error: unknown): string | null;
}

/** Why a session's socket was refused; 'ok' when nothing says so, and it is tried again. */
export async function probeTerminal(id: string, calls: ProbeCalls): Promise<Probe> {
  try {
    const list = await calls.list();
    if (!list.sessions.some((s) => s.id === id)) return 'removed';
    if (!list.daemon) return 'daemon-down';
    await calls.terminal();
    return 'ok';
  } catch (error) {
    const words = calls.refused(error);
    return words === null ? 'ok' : { refused: words };
  }
}

export interface ConnectionDeps {
  /** The terminal token; `fresh` after a refused handshake (the token may have changed). */
  token(fresh: boolean): Promise<string>;
  url(token: string, size: TerminalSize | null): string;
  socket(url: string): SocketLike;
  /**
   * The size to attach with, asked at each attach; null attaches without one, which leaves the
   * terminal at the size it has (it may not be said now, lib/terminal-size.ts, or not measured).
   */
  size(): TerminalSize | null;
  probe(): Promise<Probe>;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  random?: () => number;
  /**
   * A paired device's view (remote access): its size is never sent, neither on attaching nor as
   * a resize, so a phone never shrinks the Mac's terminal. The server drops one too.
   */
  holdSize?: boolean;
}

const OPEN = 1;

export class TerminalConnection {
  readonly #sink: TerminalSink;
  readonly #deps: ConnectionDeps;
  #socket: SocketLike | null = null;
  #timer: unknown = null;
  #attempt = 0;
  #state: LinkState | null = null;
  #lastSize: TerminalSize | null = null;
  #told: TerminalSize | null = null;
  #stopped = false;
  /** Let go while the page is hidden (pause), until it shows again (resume). */
  #paused = false;
  /** Asks for a fresh snapshot once attached again after a pause. */
  #snapshotOnAttach = false;
  #freshToken = false;
  /** Bumped per socket, so a late event of an old socket changes nothing. */
  #generation = 0;

  constructor(sink: TerminalSink, deps: ConnectionDeps) {
    this.#sink = sink;
    this.#deps = deps;
  }

  get state(): LinkState | null {
    return this.#state;
  }

  /** The terminal's size as the server last said it. */
  get size(): TerminalSize | null {
    return this.#lastSize;
  }

  /**
   * The size this viewer last told on the present attach, which the daemon draws the terminal at
   * again whenever this viewer types; null when it told none.
   */
  get told(): TerminalSize | null {
    return this.#told;
  }

  start(): void {
    this.#link('connecting', null);
    void this.#connect();
  }

  /** Connect now: after a failure, or to stop waiting for the next attempt. */
  retry(): void {
    if (this.#stopped) return;
    this.#clearTimer();
    this.#closeSocket();
    this.#attempt = 0;
    this.#link(this.#state === 'live' ? 'reconnecting' : (this.#state ?? 'connecting'), null);
    void this.#connect();
  }

  /**
   * The page is hidden on a remote client (api/page-shown.ts): detaches and lets go of the socket
   * without trying again, until `resume()`. The screen keeps what it had.
   */
  pause(): void {
    if (this.#stopped || this.#paused) return;
    this.#paused = true;
    this.#clearTimer();
    const socket = this.#socket;
    if (socket && socket.readyState === OPEN) socket.send(encodeMessage({ t: 'detach' }));
    this.#closeSocket();
  }

  /** The page shows again: attaches anew at once and asks for a fresh snapshot of the screen. */
  resume(): void {
    if (this.#stopped || !this.#paused) return;
    this.#paused = false;
    this.#snapshotOnAttach = true;
    this.retry();
  }

  /** Detaches and stops for good. */
  close(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#clearTimer();
    const socket = this.#socket;
    if (socket && socket.readyState === OPEN) socket.send(encodeMessage({ t: 'detach' }));
    this.#closeSocket();
    this.#link('closed', null);
  }

  /** Typed text; dropped while not attached. */
  input(text: string): void {
    this.#sendRaw(encodeInput(text));
  }

  /** Mouse reports and other raw bytes from the terminal. */
  binary(data: string): void {
    this.#sendRaw(encodeBinaryInput(data));
  }

  /** Asks for this size; returns whether it went out. */
  resize(size: TerminalSize): boolean {
    if (this.#deps.holdSize) return false;
    const sent = this.#sendRaw(encodeMessage({ t: 'resize', cols: size.cols, rows: size.rows }));
    if (sent) this.#told = size;
    return sent;
  }

  /**
   * Fit to this phone (docs/remote.md): a paired device asks for the terminal at `size`, or with
   * null gives the size back. The one resize a device sends, and only when asked; returns whether
   * it went out. The server answers with `fit`.
   */
  fit(size: TerminalSize | null): boolean {
    if (!this.#deps.holdSize) return false;
    return this.#sendRaw(
      encodeMessage(
        size
          ? { t: 'resize', cols: size.cols, rows: size.rows, fit: true }
          : { t: 'resize', cols: 0, rows: 0, fit: false },
      ),
    );
  }

  requestSnapshot(): void {
    this.#sendRaw(encodeMessage({ t: 'snapshot' }));
  }

  #sendRaw(data: string | Uint8Array<ArrayBuffer>): boolean {
    const socket = this.#socket;
    if (this.#state !== 'live' || !socket || socket.readyState !== OPEN) return false;
    socket.send(data);
    return true;
  }

  #link(state: LinkState, detail: string | null): void {
    this.#state = state;
    this.#sink.link(state, detail);
  }

  #clearTimer(): void {
    if (this.#timer !== null) this.#deps.clearTimer(this.#timer);
    this.#timer = null;
  }

  #closeSocket(): void {
    const socket = this.#socket;
    this.#socket = null;
    this.#generation++;
    if (!socket) return;
    // The server gives a fitted size back as the socket ends.
    this.#sink.fitted?.(false);
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    try {
      socket.close(1000, 'detached');
    } catch {
      // closing a socket that never opened
    }
  }

  #schedule(slow: boolean): void {
    if (this.#stopped || this.#paused) return;
    this.#clearTimer();
    const ms = reconnectDelay(this.#attempt++, slow, this.#deps.random);
    this.#timer = this.#deps.setTimer(() => {
      this.#timer = null;
      void this.#connect();
    }, ms);
  }

  async #connect(): Promise<void> {
    if (this.#stopped || this.#paused) return;
    const generation = ++this.#generation;
    let token: string;
    try {
      token = await this.#deps.token(this.#freshToken);
    } catch {
      if (generation !== this.#generation || this.#stopped) return;
      // The server did not answer: it may be restarting.
      if (this.#state !== 'daemon-down' && this.#state !== 'connecting') {
        this.#link('reconnecting', null);
      }
      this.#schedule(false);
      return;
    }
    if (generation !== this.#generation || this.#stopped) return;
    this.#freshToken = false;
    const size = this.#deps.holdSize ? null : this.#deps.size();
    this.#told = size;
    const socket = this.#deps.socket(this.#deps.url(token, size));
    this.#socket = socket;
    socket.binaryType = 'arraybuffer';
    let opened = false;
    let attached = false;
    let removed = false;
    let error: string | null = null;
    const current = () => generation === this.#generation && !this.#stopped;
    socket.onopen = () => {
      if (current()) opened = true;
    };
    socket.onmessage = (event) => {
      if (!current()) return;
      const frame = parseServerFrame(event.data);
      if (frame.kind === 'output') this.#sink.output(frame.bytes);
      else if (frame.kind === 'snapshot') this.#sink.snapshot(frame.bytes, this.#lastSize);
      else if (frame.kind === 'message') {
        const m = frame.message;
        if (m.t === 'attached') {
          attached = true;
          this.#attempt = 0;
          this.#sink.attached(m.session);
          this.#link('live', null);
          if (this.#snapshotOnAttach) {
            this.#snapshotOnAttach = false;
            this.requestSnapshot();
          }
        } else if (m.t === 'size') {
          this.#lastSize = { cols: m.cols, rows: m.rows };
          this.#sink.size(this.#lastSize);
        } else if (m.t === 'fit') this.#sink.fitted?.(m.fitted);
        else if (m.t === 'state') this.#sink.state(m.session);
        else if (m.t === 'exit') {
          this.#sink.exit({ code: m.code, signal: m.signal, stopped: m.stopped === true });
        } else if (m.t === 'removed') removed = true;
        else if (m.t === 'error') error = m.message;
      }
    };
    socket.onerror = () => {};
    socket.onclose = (event) => {
      if (!current()) return;
      this.#socket = null;
      this.#sink.fitted?.(false);
      if (removed) {
        this.#link('removed', null);
        return;
      }
      if (event.code === CLOSE_NO_DAEMON) {
        this.#link('daemon-down', error);
        this.#schedule(true);
        return;
      }
      if (error !== null && !attached) {
        // Attaching was refused (no such session, a wake that cannot happen): asking again
        // would be refused again.
        this.#link('failed', error);
        return;
      }
      if (!opened) {
        void this.#afterRefusal(generation);
        return;
      }
      this.#link('reconnecting', null);
      this.#schedule(false);
    };
  }

  /** The handshake failed: the REST API tells a dropped server from a refusal. */
  async #afterRefusal(generation: number): Promise<void> {
    let probe: Probe;
    try {
      probe = await this.#deps.probe();
    } catch {
      probe = 'ok';
    }
    if (generation !== this.#generation || this.#stopped) return;
    if (probe === 'removed') this.#link('removed', null);
    else if (probe === 'daemon-down') {
      this.#link('daemon-down', null);
      this.#schedule(true);
    } else if (typeof probe === 'object') this.#link('failed', probe.refused);
    else {
      this.#freshToken = true;
      if (this.#state !== 'connecting') this.#link('reconnecting', null);
      this.#schedule(false);
    }
  }
}
