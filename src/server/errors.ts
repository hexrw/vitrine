// What a request that fails unexpectedly answers: 500 with a short id, which the server also writes
// to its log with the error's stack, so the details a page shows can be matched to a log line.
// Neither the stack nor the error's message (which may name a file) leaves the server.
import type { Context } from 'hono';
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
