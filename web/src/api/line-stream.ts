// The helper's and the master's streams: one JSON event a line over fetch, for they need the
// terminal token, which an EventSource cannot send. Shared by the browser's tabs like the other
// streams (api/event-stream.ts): each begins with the whole state, whoever opens it.
import { CLOSED, KeptStream } from '@/lib/event-stream';
import { splitLines } from '@/lib/helper';
import type { Connect } from '@/lib/shared-streams';
import { ApiError } from './client';
import { after, listenTo } from './event-stream';
import { terminalToken } from './hosted';

const OPEN = 1;

/** Reads the stream at `path` line by line until it ends; throws when it cannot be opened. */
async function readLines(
  path: string,
  signal: AbortSignal,
  opened: () => void,
  onLine: (line: string) => void,
): Promise<void> {
  const res = await fetch(path, {
    headers: { 'X-Vitrine-Token': await terminalToken(), Accept: 'application/x-ndjson' },
    signal,
  });
  if (!res.ok || !res.body) {
    if (res.status === 403) await terminalToken(true);
    throw new ApiError(res.status, res.statusText || `HTTP ${res.status}`, { path });
  }
  opened();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const { lines, rest } = splitLines(buffer);
    buffer = rest;
    for (const line of lines) onLine(line);
  }
}

const connectLines =
  (path: string): Connect =>
  (hears) =>
    new KeptStream({
      connect: (opened, failed) => {
        const abort = new AbortController();
        const source = {
          readyState: 0,
          close: () => {
            source.readyState = CLOSED;
            abort.abort();
          },
        };
        const isOpen = () => {
          source.readyState = OPEN;
          opened();
        };
        void readLines(path, abort.signal, isOpen, (line) => {
          if (!abort.signal.aborted) hears.event('line', line);
        })
          .catch(() => {})
          .then(() => {
            if (abort.signal.aborted) return;
            source.readyState = CLOSED;
            failed();
          });
        return source;
      },
      letIn: () => Promise.resolve(true),
      onOpen: () => hears.opened(),
      onLost: () => hears.lost(),
      after,
    });

/**
 * Follows the stream at `path`, line by line, until `signal` aborts. Throws when it cannot be
 * opened or breaks off: the caller asks for the state and follows it again.
 */
export function followLines(
  path: string,
  onLine: (line: string) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve();
    const stream = listenTo(path, connectLines(path), {
      onEvent: (_, line) => onLine(line),
      onLost: () => {
        close();
        reject(new ApiError(0, 'The Vitrine server did not answer.', { path }));
      },
    });
    const close = () => {
      signal.removeEventListener('abort', stop);
      stream.close();
    };
    const stop = () => {
      close();
      resolve();
    };
    signal.addEventListener('abort', stop);
    stream.open();
  });
}
