// One request to a linked computer (docs/computers.md, "On the wire"): over HTTPS under a certificate
// that proves its name (plain http to 127.0.0.1 for a test alone, linkAddress in
// src/core/computer.ts), never sent on to where an answer points, with a deadline, and its answer
// read no further than a limit. What comes back is another computer's word: every reader checks it.
export type LinkFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Nothing came back that can be read. */
export class NoAnswer extends Error {
  constructor(readonly why: 'network' | 'certificate' | 'late' | 'size') {
    super(`no answer: ${why}`);
  }
}

export interface AskOptions {
  method?: 'GET' | 'POST';
  /** The `Authorization` header (keyHeader); none for the request that links. */
  key?: string;
  body?: string;
  /** The version held already. */
  etag?: string | null;
  /** How long until the answer begins; its body is the reader's to limit. */
  timeoutMs: number;
  /** Ends the request, and an answer still being read. */
  signal?: AbortSignal;
  fetch?: LinkFetch;
}

/** The most of an answer's body that is read. */
export const ANSWER_MAX = 8 * 1024 * 1024;

const whyOf = (error: unknown): NoAnswer['why'] => {
  const code = String((error as { code?: unknown })?.code ?? '');
  return /CERT|TLS|SSL|ISSUER|SELF_SIGNED/i.test(code) ? 'certificate' : 'network';
};

export async function askOther(url: string, options: AskOptions): Promise<Response> {
  const { method = 'GET', key, body, etag, timeoutMs, signal, fetch: ask = fetch } = options;
  const ending = new AbortController();
  const end = () => ending.abort();
  if (signal?.aborted) end();
  signal?.addEventListener('abort', end, { once: true });
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    end();
  }, timeoutMs);
  let res: Response;
  try {
    res = await ask(url, {
      method,
      headers: {
        ...(key === undefined ? {} : { Authorization: key }),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(etag ? { 'If-None-Match': etag } : {}),
      },
      body,
      // The key goes to the address it was given for, never to where an answer points. Not 'error',
      // which in Bun makes one of a 304 too.
      redirect: 'manual',
      signal: ending.signal,
      // Whatever the environment says of certificates.
      tls: { rejectUnauthorized: true },
    } as RequestInit);
  } catch (error) {
    signal?.removeEventListener('abort', end);
    throw new NoAnswer(late ? 'late' : whyOf(error));
  } finally {
    clearTimeout(timer);
  }
  if (res.status >= 300 && res.status < 400 && res.status !== 304) {
    await res.body?.cancel().catch(() => {});
    throw new NoAnswer('network');
  }
  return res;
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
