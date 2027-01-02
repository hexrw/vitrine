// Talking to the session daemon over its socket: one-off calls, and attached connections that
// stream a session's terminal (the `vitrine session attach` client and the web server's bridge).
import { typedWords } from '../shared/typed-words.ts';
import { socketPath } from './paths.ts';
import {
  type Calls,
  type ClientMessage,
  encodeFrame,
  FRAME_DATA,
  FRAME_JSON,
  FRAME_SCREEN,
  FrameReader,
  jsonFrame,
  type Method,
  parseMessage,
  type ServerMessage,
} from './protocol.ts';

/** The daemon is not running (or its socket cannot be reached). */
export class DaemonUnavailable extends Error {
  constructor(readonly socket: string) {
    super(
      `the session daemon is not running (no answer on ${socket}). It runs as a service once ` +
        './install.sh has run; start it by hand with: vitrine session daemon',
    );
  }
}

/** The daemon answered a call with an error. */
export class DaemonError extends Error {
  constructor(
    message: string,
    /** 400 bad input, 404 no such session, 409 not possible now, 500 anything else. */
    readonly status = 500,
  ) {
    super(message);
  }
}

type Answer = { ok: true; value: unknown } | { ok: false; error: string; status: number };

type Socket = Bun.Socket<undefined>;

interface Handlers {
  message(message: ServerMessage): void;
  output(bytes: Uint8Array): void;
  screen(bytes: Uint8Array): void;
  close(): void;
}

/** One connection to the daemon, with write buffering. */
export class DaemonConnection {
  readonly #reader = new FrameReader();
  readonly #queue: Uint8Array[] = [];
  #socket: Socket | null = null;
  #closed = false;

  private constructor(private readonly handlers: Handlers) {}

  static async open(handlers: Handlers, socket = socketPath()): Promise<DaemonConnection> {
    const conn = new DaemonConnection(handlers);
    try {
      conn.#socket = await Bun.connect({
        unix: socket,
        socket: {
          binaryType: 'uint8array',
          data: (_s, data) => conn.#receive(data),
          drain: () => conn.#flush(),
          close: () => conn.#ended(),
          error: () => conn.#ended(),
        },
      });
    } catch {
      throw new DaemonUnavailable(socket);
    }
    return conn;
  }

  get closed(): boolean {
    return this.#closed;
  }

  send(message: ClientMessage): void {
    this.#write(jsonFrame(message));
  }

  /** Keyboard input for the attached session. */
  input(bytes: Uint8Array | string): void {
    this.#write(encodeFrame(FRAME_DATA, bytes));
  }

  close(): void {
    if (this.#closed) return;
    this.#socket?.end();
    this.#ended();
  }

  #receive(chunk: Uint8Array): void {
    let frames: ReturnType<FrameReader['push']>;
    try {
      frames = this.#reader.push(chunk);
    } catch {
      this.close();
      return;
    }
    for (const frame of frames) {
      if (frame.type === FRAME_DATA) this.handlers.output(frame.payload);
      else if (frame.type === FRAME_SCREEN) this.handlers.screen(frame.payload);
      else if (frame.type === FRAME_JSON) {
        const message = parseMessage(frame.payload);
        if (message) this.handlers.message(message as ServerMessage);
      }
    }
  }

  #write(frame: Uint8Array): void {
    if (this.#closed || !this.#socket) return;
    if (this.#queue.length > 0) {
      this.#queue.push(frame);
      return;
    }
    const n = this.#socket.write(frame);
    if (n >= 0 && n < frame.byteLength) this.#queue.push(frame.subarray(n));
  }

  #flush(): void {
    while (this.#socket && this.#queue.length > 0) {
      const head = this.#queue[0];
      if (!head) break;
      const n = this.#socket.write(head);
      if (n < 0) return;
      if (n < head.byteLength) {
        this.#queue[0] = head.subarray(n);
        return;
      }
      this.#queue.shift();
    }
  }

  #ended(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.handlers.close();
  }
}

/** One call; throws DaemonUnavailable or DaemonError. */
export async function call<M extends Method>(
  method: M,
  params: Calls[M]['params'],
  { socket = socketPath(), timeoutMs = 120_000 }: { socket?: string; timeoutMs?: number } = {},
): Promise<Calls[M]['result']> {
  let settle: (result: Answer) => void = () => {};
  const answer = new Promise<Answer>((resolve) => {
    settle = resolve;
  });
  const conn = await DaemonConnection.open(
    {
      message: (message) => {
        if (message.t === 'result' && message.id === 1) {
          settle(
            message.ok
              ? { ok: true, value: message.value }
              : { ok: false, error: message.error, status: message.status ?? 500 },
          );
        } else if (message.t === 'error')
          settle({ ok: false, error: message.message, status: 500 });
      },
      output: () => {},
      screen: () => {},
      close: () =>
        settle({ ok: false, error: 'the session daemon closed the connection', status: 503 }),
    },
    socket,
  );
  const timer = setTimeout(
    () =>
      settle({
        ok: false,
        error: `no answer from the session daemon in ${timeoutMs / 1000} s`,
        status: 503,
      }),
    timeoutMs,
  );
  conn.send({ t: 'call', id: 1, method, params: asText(method, params) });
  const result = await answer;
  clearTimeout(timer);
  conn.close();
  if (!result.ok) throw new DaemonError(result.error, result.status);
  return result.value as Calls[M]['result'];
}

/**
 * A prompt goes out as text alone, whoever sends it, so that a daemon of an older build types no key
 * either. What presses keys on purpose has a call of its own (`send`).
 */
function asText<M extends Method>(method: M, params: Calls[M]['params']): Calls[M]['params'] {
  if (method !== 'prompt') return params;
  const prompt = params as Calls['prompt']['params'];
  return { ...prompt, text: typedWords(prompt.text) } as Calls[M]['params'];
}

/**
 * Prompts typed into hosted sessions through the daemon's prompt call, which wakes a sleeping
 * session first and waits until Claude takes input (answers sent now, src/core/answers.ts).
 */
export const promptSender = (socket = socketPath()) => ({
  prompt: async (id: string, text: string): Promise<void> => {
    await call('prompt', { id, text }, { socket });
  },
});

/** Whether a daemon answers on the socket, and what it says about itself. */
export async function hello(socket = socketPath()): Promise<Calls['hello']['result'] | null> {
  try {
    return await call('hello', {}, { socket, timeoutMs: 3000 });
  } catch {
    return null;
  }
}
