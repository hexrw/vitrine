// One request to a linked computer (docs/computers.md, "On the wire"): over HTTPS under a certificate
// that proves its name (plain http to 127.0.0.1 for a test alone, linkAddress in
// src/core/computer.ts), never sent on to where an answer points, with a deadline, and its answer
// read no further than a limit. What comes back is another computer's word: every reader checks it.
//
// The other side closes a connection that was quiet for some seconds. A request on its way on one
// then gets no answer, and nothing tells whether it arrived. Bun asks a GET again by itself, on a
// new connection, and no other request. So a write is one of two kinds (`repeatable`): one that may
// go twice is asked once more, and any other goes on a connection opened for it, which is not
// closing yet, and once. Whoever asked hears of what may have arrived without an answer
// (NoAnswer.sent), and no write is sent twice that would be done twice.
export type LinkFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Nothing came back that can be read. `sent`: what was asked may have arrived all the same. */
export class NoAnswer extends Error {
  constructor(
    readonly why: 'network' | 'certificate' | 'late' | 'size',
    readonly sent = true,
  ) {
    super(`no answer: ${why}`);
  }
}

export interface AskOptions {
  method?: string;
  /** The `Authorization` header (keyHeader); none for the request that links. */
  key?: string;
  /** JSON, unless `headers` says of what kind it is. */
  body?: string | ArrayBuffer;
  headers?: Readonly<Record<string, string>>;
  /** The version held already. */
  etag?: string | null;
  /** How long until the answer begins; its body is the reader's to limit. */
  timeoutMs: number;
  /** Ends the request, and an answer still being read. */
  signal?: AbortSignal;
  /**
   * A write that does no more when it is sent twice: it carries a one-time id, or finds the second
   * time that it was done. Said by the caller, who knows the route; unsaid, a write goes once.
   */
  repeatable?: boolean;
  fetch?: LinkFetch;
}

/** The most of an answer's body that is read. */
export const ANSWER_MAX = 8 * 1024 * 1024;

/** No connection stood yet, so nothing was sent on one. */
const NOT_OPENED =
  /^(ConnectionRefused|FailedToOpenSocket|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)$/;

const noAnswer = (error: unknown): NoAnswer => {
  const code = String((error as { code?: unknown })?.code ?? '');
  return /CERT|TLS|SSL|ISSUER|SELF_SIGNED/i.test(code)
    ? new NoAnswer('certificate', false)
    : new NoAnswer('network', !NOT_OPENED.test(code));
};

export async function askOther(url: string, options: AskOptions): Promise<Response> {
  const { method = 'GET', key, body, headers, etag, timeoutMs, signal } = options;
  const { fetch: ask = fetch, repeatable = false } = options;
  const write = method !== 'GET';
  const ending = new AbortController();
  const end = () => ending.abort();
  if (signal?.aborted) end();
  signal?.addEventListener('abort', end, { once: true });
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    end();
  }, timeoutMs);
  const send = (ownConnection: boolean) =>
    ask(url, {
      method,
      headers: {
        ...(key === undefined ? {} : { Authorization: key }),
        ...(body === undefined || headers !== undefined
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...(etag ? { 'If-None-Match': etag } : {}),
        ...headers,
      },
      body,
      // The key goes to the address it was given for, never to where an answer points. Not 'error',
      // which in Bun makes one of a 304 too.
      redirect: 'manual',
      signal: ending.signal,
      ...(ownConnection ? { keepalive: false } : {}),
      // Whatever the environment says of certificates.
      tls: { rejectUnauthorized: true },
    } as RequestInit);
  /** The first request of two may have arrived, whatever became of the second. */
  let before = false;
  try {
    const res = await send(write && !repeatable).catch((error: unknown) => {
      const { why, sent } = noAnswer(error);
      if (!write || !repeatable || why !== 'network' || !sent || ending.signal.aborted) throw error;
      before = true;
      return send(true);
    });
    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      res.body?.cancel().catch(() => {});
      throw new NoAnswer('network');
    }
    return res;
  } catch (error) {
    signal?.removeEventListener('abort', end);
    if (error instanceof NoAnswer) throw error;
    const { why, sent } = late ? new NoAnswer('late') : noAnswer(error);
    throw new NoAnswer(why, sent || before);
  } finally {
    clearTimeout(timer);
  }
}

/** An answer's body as JSON, within `max` bytes and `timeoutMs`; null when it is none. */
export async function readJson(
  res: Response,
  { max = ANSWER_MAX, timeoutMs = 10_000 }: { max?: number; timeoutMs?: number } = {},
): Promise<unknown> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  let why: NoAnswer['why'] | null = null;
  const stop = (reason: NoAnswer['why']) => {
    why = reason;
    reader.cancel().catch(() => {});
  };
  const timer = setTimeout(() => stop('late'), timeoutMs);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (why !== null) throw new NoAnswer(why);
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        stop('size');
        throw new NoAnswer('size');
      }
      chunks.push(value);
    }
  } catch (error) {
    throw error instanceof NoAnswer ? error : new NoAnswer(why ?? 'network');
  } finally {
    clearTimeout(timer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}
