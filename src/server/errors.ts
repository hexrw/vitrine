// What a request that fails unexpectedly answers: 500 with a short id, which the server also writes
// to its log with the error's stack, so the details a page shows can be matched to a log line.
// Neither the stack nor the error's message (which may name a file) leaves the server.
import type { Context } from 'hono';
import { COMPUTER_WORD } from '../core/say.ts';
import { type ComputerWord, sayComputer } from '../shared/computer-word.ts';
import type { ErrorResponse } from '../shared/types.ts';

/** Eight hex digits: short enough to read out, unique enough for one install's log. */
export function errorId(): string {
  return crypto.randomUUID().replaceAll('-', '').slice(0, 8);
}

/** The log line: "vitrine: error 3f9a1c2b on GET /api/sessions", then the stack. */
export function failureLine(id: string, method: string, path: string, error: unknown): string {
  const what =
    error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error);
  return `vitrine: error ${id} on ${method} ${path}\n${what}`;
}

/**
 * Logs the error under a new id and answers 500 `{ error: 'internal error', id }`. The path is
 * logged without its query, which may carry a token.
 */
export function internalError(
  c: Context,
  error: unknown,
  log: (line: string) => void = console.error,
): Response {
  const id = errorId();
  log(failureLine(id, c.req.method, new URL(c.req.url).pathname, error));
  return c.json({ error: 'internal error', id } satisfies ErrorResponse, 500);
}

/** What a handler gives Bun; nothing once a request became a WebSocket. */
export type Answer = Response | undefined | Promise<Response | undefined>;

/**
 * A route's answer, with the sentence of a refusal (`error` of a 4xx or 5xx in JSON) in the word for
 * this computer. Every route's answer passes here (serve.ts); on a Mac it is handed on untouched.
 */
export function errorsSaid(answer: Answer, word: ComputerWord = COMPUTER_WORD): Answer {
  if (word === 'Mac' || answer === undefined) return answer;
  return Promise.resolve(answer).then((res) => (res && res.status >= 400 ? errorSaid(res) : res));
}

async function errorSaid(res: Response): Promise<Response> {
  if (!res.headers.get('Content-Type')?.startsWith('application/json')) return res;
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null;
  const sent = body?.error;
  if (typeof sent !== 'string') return res;
  const error = sayComputer(sent);
  if (error === sent) return res;
  const headers = new Headers(res.headers);
  headers.delete('Content-Length');
  return Response.json({ ...body, error }, { status: res.status, headers });
}
