// Which cached answers a server `change` event makes stale (api/live.ts applies it).
import type { ChangeEvent } from '@shared/types';

/**
 * Keys the server's change events make stale. Diffs are not among them: git
 * is asked again when the session's commits change (their key holds the
 * count) or on request. Search results stay as they were found, and the Data
 * page reads the database only when asked.
 */
export const LIVE_KEYS = [
  'board',
  'session',
  'activity',
  'settings',
  'projects',
  'project',
  'trash',
  'report',
  'plan',
  'decisions',
  'usage',
  'usage-rollup',
  'usage-history',
  'spend',
  'days',
  'work-item',
  'work-items',
  'storage',
  'providers',
  'hosted-sessions',
  'hosted-replies',
  'todo',
  'record-versions',
  'inbox',
  'chat-requests',
] as const;

/** Keys of one session's answers: [key, sessionId]. */
const SESSION_KEYS: readonly string[] = [
  'session',
  'activity',
  'report',
  'plan',
  'decisions',
  'usage',
  'spend',
];

/** A change event's data; a list that cannot be read stands for "anything may have changed". */
export function parseChange(data: string): { at: number; sessions: string[] | null } {
  let parsed: Partial<ChangeEvent> | null = null;
  try {
    parsed = JSON.parse(data) as Partial<ChangeEvent>;
  } catch {
    parsed = null;
  }
  const at = typeof parsed?.at === 'number' ? parsed.at : 0;
  const list = parsed?.sessions;
  const sessions =
    Array.isArray(list) && list.every((s): s is string => typeof s === 'string') ? list : null;
  return { at, sessions };
}

/**
 * Whether a cached answer is stale after a change. `sessions` names the
 * sessions that changed (null: anything may have): their own answers go
 * stale, other sessions' stay; the board and every list go stale either way.
 */
export function isStale(queryKey: readonly unknown[], sessions: readonly string[] | null): boolean {
  const [kind, id] = queryKey;
  if (typeof kind !== 'string' || !(LIVE_KEYS as readonly string[]).includes(kind)) return false;
  if (sessions === null || !SESSION_KEYS.includes(kind)) return true;
  return typeof id === 'string' && sessions.includes(id);
}
