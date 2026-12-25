// The master's endpoints (src/shared/types.ts, the master agent). They pass the hosted sessions'
// checks, so every call carries the terminal token, asked for once per page.
import type {
  MasterDirect,
  MasterEvent,
  MasterMemoryEdit,
  MasterMemoryState,
  MasterMemoryVersion,
  MasterPress,
  MasterSend,
  MasterState,
} from '@shared/types';
import { splitLines } from '@/lib/helper';
import { parseEvent } from '@/lib/master';
import { wordsBody } from '@/lib/words-body';
import { ApiError, api, jsonBody } from './client';
import { terminalToken } from './hosted';

const wrongToken = (error: unknown) =>
  error instanceof ApiError && error.status === 403 && /terminal token/.test(error.message);

async function masterApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const call = async (fresh: boolean) => {
    const headers = new Headers(init.headers);
    headers.set('X-Vitrine-Token', await terminalToken(fresh));
    return api<T>(`/api/master${path}`, { ...init, headers });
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

export const masterState = () => masterApi<MasterState>('');
export const sendMaster = (body: MasterSend) =>
  masterApi<MasterState>('/messages', { method: 'POST', ...wordsBody(body) });
export const stopMaster = () => masterApi<MasterState>('/stop', post());
export const newMasterConversation = () => masterApi<MasterState>('/new', post());
export const masterOff = () => masterApi<MasterState>('/off', post());
export const masterOn = () => masterApi<MasterState>('/on', post());
/** Check in now: one check-in by the scheduled path and its holds; held is refused with why. */
export const masterCheckIn = () => masterApi<MasterState>('/check-in', post());
export const pressCard = (id: string, body: MasterPress = {}) =>
  masterApi<MasterState>(`/cards/${encodeURIComponent(id)}`, post(body));
export const undoAct = (id: string) =>
  masterApi<MasterState>(`/actions/${encodeURIComponent(id)}/undo`, post());
export const undoChanges = (message: string) =>
  masterApi<MasterState>(`/messages/${encodeURIComponent(message)}/undo`, post());
export const sendAsMine = (body: MasterDirect) => masterApi<MasterState>('/direct', post(body));

// The Memory page.
export const masterMemory = () => masterApi<MasterMemoryState>('/memory');
export const editMemory = (id: string, body: MasterMemoryEdit) =>
  masterApi<MasterMemoryState>(`/memory/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: jsonBody(body),
  });
export const forgetMemory = (id: string) =>
  masterApi<MasterMemoryState>(`/memory/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const forgetProjectMemory = (project: string) =>
  masterApi<MasterMemoryState>('/memory/forget-project', post({ project }));
export const addInstruction = (text: string) =>
  masterApi<MasterMemoryState>('/memory', post({ text }));
export const memoryVersions = (id: string) =>
  masterApi<{ versions: MasterMemoryVersion[] }>(`/memory/${encodeURIComponent(id)}/versions`);
export const restoreMemory = (id: string, version: string) =>
  masterApi<MasterMemoryState>(`/memory/${encodeURIComponent(id)}/restore`, post({ version }));

/**
 * Follows the master's stream until `signal` aborts or the server ends it: one event a line, the
 * state first. Throws when it cannot be opened or breaks off.
 */
export async function followMaster(
  onEvent: (event: MasterEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/master/stream', {
    headers: { 'X-Vitrine-Token': await terminalToken(), Accept: 'application/x-ndjson' },
    signal,
  });
  if (!res.ok || !res.body) {
    if (res.status === 403) await terminalToken(true);
    throw new ApiError(res.status, res.statusText || `HTTP ${res.status}`, {
      path: '/api/master/stream',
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
