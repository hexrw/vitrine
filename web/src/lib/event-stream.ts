// An event stream that comes back (docs/web.md, "Data"). The browser retries a dropped connection
// by itself, but closes the stream for good when it is answered with an error status, and that is
// what a proxy in front of a stopped server does (502, through remote access). So a stream closed
// for good is opened again here, after a wait that grows from 1 s to 30 s, until the server says
// this device is no longer let in. Pure: api/event-stream.ts runs it on the browser's EventSource.

/** EventSource's readyState once it will not retry by itself. */
export const CLOSED = 2;

const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 30_000;

/** How long to wait before the next try, after `tries` that failed in a row. */
export const retryWait = (tries: number): number =>
  Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** Math.min(tries, 10));

/** What a KeptStream needs of an EventSource. */
export interface StreamSource {
  readonly readyState: number;
  close(): void;
}

export interface KeptStreamOptions {
  /** Opens one connection, and says when it opened and each time it failed. */
  connect(opened: () => void, failed: () => void): StreamSource;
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
}

export class KeptStream {
  private readonly options: KeptStreamOptions;
  private source: StreamSource | null = null;
  /** Calls off the wait before the next try; null when none runs. */
  private callOff: (() => void) | null = null;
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
    this.source?.close();
    this.source = null;
  }

  /** Ends a wait between two tries: it tries now. */
  hurry(): void {
    if (!this.callOff) return;
    this.callOff();
    this.callOff = null;
    this.tries = 0;
    this.connect();
  }

  private connect(): void {
    const turn = ++this.turn;
    this.source = this.options.connect(
      () => {
        if (turn !== this.turn) return;
        const again = this.opened;
        this.opened = true;
        this.tries = 0;
        this.options.onOpen?.(again);
      },
      () => {
        if (turn !== this.turn) return;
        this.options.onLost?.();
        // Not closed: the browser tries again by itself.
        if (this.source?.readyState !== CLOSED) return;
        this.source.close();
        this.source = null;
        void this.comeBack(++this.turn);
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
