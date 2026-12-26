// An event stream that comes back (docs/web.md, "Data"). The browser retries a dropped connection
// by itself, but closes the stream for good when it is answered with an error status, and that is
// what a proxy in front of a stopped server does (502, through remote access). So a stream closed
// for good is opened again here, after a wait that grows from 1 s to 30 s, until the server says
// this device is no longer let in. A connection may also hang with no error (a phone that left its
// Wi-Fi): on a paired device a stream whose heartbeats stopped (src/shared/heartbeat.ts) counts as
// closed for good. Pure: api/event-stream.ts runs it on the browser's EventSource.

/** EventSource's readyState once it will not retry by itself. */
export const CLOSED = 2;

const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 30_000;

/** How long to wait before the next try, after `tries` that failed in a row. */
export const retryWait = (tries: number): number =>
  Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** Math.min(tries, 10));

/** How long a stream may be quiet: two heartbeats missed, and half of one for a slow road. */
export const quietLimit = (beatMs: number): number => beatMs * 2.5;

/** What a KeptStream needs of an EventSource. */
export interface StreamSource {
  readonly readyState: number;
  close(): void;
}

export interface KeptStreamOptions {
  /**
   * Opens one connection, and says when it opened, each time it failed, and each heartbeat with
   * the time until the next.
   */
  connect(opened: () => void, failed: () => void, beat: (ms: number) => void): StreamSource;
  /** Whether a stream whose heartbeats stopped is opened again. */
  watched?(): boolean;
  /** Whether the server still lets this device in; asked before each new try. */
  letIn(): Promise<boolean>;
  /** The stream is open. `again`: after a gap since open(), so what happened meanwhile is unknown. */
  onOpen?(again: boolean): void;
  /** The connection failed; it is tried again unless onRefused follows. */
  onLost?(): void;
  /** The device is no longer let in: nothing is tried any more. */
  onRefused?(): void;
  /** Runs `then` after `ms`; the returned function calls it off. */
  after(ms: number, then: () => void): () => void;
  now?(): number;
}

export class KeptStream {
  private readonly options: KeptStreamOptions;
  private source: StreamSource | null = null;
  /** Calls off the wait before the next try; null when none runs. */
  private callOff: (() => void) | null = null;
  /** Calls off the watch for the next heartbeats; null when none runs. */
  private unwatch: (() => void) | null = null;
  /** The time between heartbeats, once one came. */
  private beatMs: number | null = null;
  /** Counts connections and closes, so that a late word from an earlier one is not heard. */
  private turn = 0;
  private tries = 0;
  private wanted = false;
  private opened = false;
  private refused = false;

  constructor(options: KeptStreamOptions) {
    this.options = options;
  }

  /** Opens the stream at once, and keeps it open until close(). */
  open(): void {
    if (this.wanted || this.refused) return;
    this.wanted = true;
    this.tries = 0;
    this.opened = false;
    this.connect();
  }

  /** Lets go of the connection, and of any try to come. */
  close(): void {
    this.wanted = false;
    this.turn++;
    this.callOff?.();
    this.callOff = null;
    this.drop();
  }

  /** Ends a wait between two tries: it tries now. */
  hurry(): void {
    if (!this.callOff) return;
    this.callOff();
    this.callOff = null;
    this.tries = 0;
    this.connect();
  }

  private drop(): void {
    this.watch(null);
    this.source?.close();
    this.source = null;
  }

  /** Heartbeats are due from now on, every `beatMs`: without them the stream is opened again. */
  private watch(beatMs: number | null): void {
    this.unwatch?.();
    this.unwatch = null;
    if (beatMs === null || !this.options.watched?.()) return;
    const now = this.options.now ?? Date.now;
    const due = now() + quietLimit(beatMs);
    this.unwatch = this.options.after(quietLimit(beatMs), () => {
      this.unwatch = null;
      // Far too late: the page itself slept, and what came meanwhile may not have been read yet.
      if (now() - due > beatMs) this.watch(beatMs);
      else this.lost();
    });
  }

  /** The connection is of no use any more: another is made, after a wait. */
  private lost(): void {
    const { turn } = this;
    this.options.onLost?.();
    // Closed by what heard it: nothing is tried any more.
    if (turn !== this.turn) return;
    this.drop();
    void this.comeBack(++this.turn);
  }

  private connect(): void {
    const turn = ++this.turn;
    // A connection that never opens says no more than one that hangs.
    this.watch(this.beatMs);
    this.source = this.options.connect(
      () => {
        if (turn !== this.turn) return;
        const again = this.opened;
        this.opened = true;
        this.tries = 0;
        // An older server sends no heartbeat, a newer one its first at once.
        this.watch(null);
        this.options.onOpen?.(again);
      },
      () => {
        if (turn !== this.turn) return;
        if (this.source?.readyState === CLOSED) return this.lost();
        // Not closed: the browser tries again by itself.
        this.watch(this.beatMs);
        this.options.onLost?.();
      },
      (ms) => {
        if (turn !== this.turn) return;
        this.beatMs = ms;
        this.watch(ms);
      },
    );
  }

  private async comeBack(turn: number): Promise<void> {
    const letIn = await this.options.letIn().catch(() => true);
    if (turn !== this.turn) return;
    if (!letIn) {
      this.wanted = false;
      this.refused = true;
      this.options.onRefused?.();
      return;
    }
    this.callOff = this.options.after(retryWait(this.tries++), () => {
      this.callOff = null;
      if (turn === this.turn) this.connect();
    });
  }
}
