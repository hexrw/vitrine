// A terminal on a linked computer, in a page here (docs/computers.md, "A terminal over the link"):
// the page's WebSocket ends at this server, which opens one of its own to the other computer's relay
// under this computer's key. No terminal token goes across: the other computer's gate reads the key,
// asks its table for the route, and holds the socket until the link ends or its level goes down.
//
// Frames pass as they are, both ways, in the shape every terminal's have (terminals.ts). A page that
// falls behind is treated as one there is: its output is dropped, and once it has caught up a
// snapshot is asked for in its place.
import type { ServerWebSocket } from 'bun';

/** Frames from the server to a page begin with their kind (terminals.ts, #send). */
const OUTPUT = 2;
const SCREEN = 3;
/** The page's buffered bytes past which it gets no output until it drains. */
const PAGE_HIGH = 1024 * 1024;
/** Frames of the page kept while the way there opens. */
const EARLY_MAX = 100;
const OPEN_MS = 15_000;
/** What a WebSocket may be closed with; the rest say only that a line broke. */
const mayClose = (code: number): boolean =>
  [1000, 1001, 1008, 1011, 1012, 1013].includes(code) || (code >= 3000 && code <= 4999);
const BROKE = 1012;

export interface FarTerminalOptions {
  /** The terminal's address on the other computer's relay, `ws:` or `wss:`. */
  url: string;
  headers: Record<string, string>;
  /** Why it could not be opened, in words for the page. */
  why: () => Promise<string>;
  /** Holds it while it is open: what ends it from here, and what lets it go. */
  hold: (end: (reason: string) => void) => () => void;
  /** It was opened there. */
  opened: () => void;
  openMs?: number;
}

type Page = Pick<ServerWebSocket<unknown>, 'readyState' | 'send' | 'close' | 'getBufferedAmount'>;

export class FarTerminal {
  readonly #options: FarTerminalOptions;
  #far: WebSocket | null = null;
  #early: (string | Uint8Array<ArrayBuffer>)[] = [];
  #release = () => {};
  #over = false;
  /** Output was dropped; a snapshot has been or will be asked for. */
  #behind = false;
  #asked = false;

  constructor(options: FarTerminalOptions) {
    this.#options = options;
  }

  /** The page's socket is open: now the one to the other computer. */
  open(page: Page): void {
    const { url, headers, hold, opened, openMs = OPEN_MS } = this.#options;
    this.#release = hold((reason) => {
      this.#end();
      page.close(1008, reason);
    });
    if (this.#over) return;
    let stood = false;
    // Bun's own options beside the standard's: the key, and a certificate that proves the name.
    const far = new WebSocket(url, {
      headers,
      tls: { rejectUnauthorized: true },
    } as unknown as string[]);
    this.#far = far;
    far.binaryType = 'arraybuffer';
    const late = setTimeout(() => far.close(), openMs);
    far.onopen = () => {
      clearTimeout(late);
      stood = true;
      opened();
      for (const frame of this.#early.splice(0)) far.send(frame);
    };
    far.onmessage = ({ data }) => this.#toPage(page, data as string | ArrayBuffer);
    far.onclose = ({ code, reason }) => {
      clearTimeout(late);
      const mine = this.#over;
      this.#end();
      if (stood) {
        if (!mine) page.close(mayClose(code) ? code : BROKE, reason || 'the link broke');
        return;
      }
      if (mine) return;
      this.#options
        .why()
        .catch(() => 'The terminal there could not be opened.')
        .then((message) => {
          if (page.readyState !== 1) return;
          page.send(JSON.stringify({ t: 'error', message }));
          page.close(1011, 'not opened there');
        });
    };
  }

  /** A frame of the page's: keys, a size, a question. */
  message(data: string | Uint8Array): void {
    const frame = typeof data === 'string' ? data : new Uint8Array(data);
    if (this.#far?.readyState === WebSocket.OPEN) this.#far.send(frame);
    else if (!this.#over && this.#early.length < EARLY_MAX) this.#early.push(frame);
  }

  /** The page took what waited for it. */
  drain(page: Page): void {
    if (!this.#behind || this.#asked || page.getBufferedAmount() > PAGE_HIGH / 4) return;
    if (this.#far?.readyState !== WebSocket.OPEN) return;
    this.#asked = true;
    this.#far.send(JSON.stringify({ t: 'snapshot' }));
  }

  /** The page closed. */
  close(): void {
    this.#end();
  }

  #toPage(page: Page, data: string | ArrayBuffer): void {
    if (page.readyState !== 1) return;
    if (typeof data === 'string') {
      page.send(data);
      return;
    }
    const frame = new Uint8Array(data);
    if (frame[0] === SCREEN) {
      this.#behind = false;
      this.#asked = false;
    } else if (frame[0] === OUTPUT && (this.#behind || page.getBufferedAmount() > PAGE_HIGH)) {
      this.#behind = true;
      this.drain(page);
      return;
    }
    if (page.send(frame) === 0) this.#behind = true;
  }

  #end(): void {
    this.#over = true;
    this.#early = [];
    this.#release();
    this.#far?.close();
  }
}
