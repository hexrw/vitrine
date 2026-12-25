// The helper's endpoints (src/shared/types.ts, helper). They pass the hosted sessions' checks, so
// every call carries the terminal token, asked for once per page.
import type {
  HelperContinue,
  HelperEvent,
  HelperSend,
  HelperState,
  HelperUndo,
} from '@shared/types';
import { parseEvent, splitLines } from '@/lib/helper';
import { wordsBody } from '@/lib/words-body';
import { ApiError, api, jsonBody } from './client';
import { terminalToken } from './hosted';

const wrongToken = (error: unknown) =>
  error instanceof ApiError && error.status === 403 && /terminal token/.test(error.message);

async function helperApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const call = async (fresh: boolean) => {
    const headers = new Headers(init.headers);
    headers.set('X-Vitrine-Token', await terminalToken(fresh));
    return api<T>(`/api/helper${path}`, { ...init, headers });
  };
  try {
    return await call(false);
  } catch (error) {
    if (wrongToken(error)) return call(true);
    throw error;
  }
}

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  ...(body === undefined ? {} : { body: jsonBody(body) }),
});

export const helperState = () => helperApi<HelperState>('');
export const sendHelper = (body: HelperSend) =>
  helperApi<HelperState>('/messages', { method: 'POST', ...wordsBody(body) });
export const stopHelper = () => helperApi<HelperState>('/stop', post());
export const newHelperConversation = () => helperApi<HelperState>('/new', post());
export const continueHelper = (body: HelperContinue) =>
  helperApi<HelperState>('/continue', post(body));
export const undoHelper = (body: HelperUndo) => helperApi<HelperState>('/undo', post(body));

/**
 * Follows the helper's stream until `signal` aborts or the server ends it: one event a line, the
 * state first. Throws when it cannot be opened or breaks off.
 */
export async function followHelper(
  onEvent: (event: HelperEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/helper/stream', {
    headers: { 'X-Vitrine-Token': await terminalToken(), Accept: 'application/x-ndjson' },
    signal,
  });
  if (!res.ok || !res.body) {
    if (res.status === 403) await terminalToken(true);
    throw new ApiError(res.status, res.statusText || `HTTP ${res.status}`, {
      path: '/api/helper/stream',
    });
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const { lines, rest } = splitLines(buffer);
    buffer = rest;
    for (const line of lines) {
      const event = parseEvent(line);
      if (event) onEvent(event);
    }
  }
}
