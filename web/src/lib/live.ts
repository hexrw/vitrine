// Which cached answers a server `change` event makes stale (api/live.ts applies it).
import type { ChangeEvent, MissedEvent } from '@shared/types';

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
  'team',
  'todo',
  'record-versions',
  'inbox',
  'chat-requests',
  'slot',
  'machine-load',
  'suggestions',
  'blocked',
  'computers',
  'system',
  'map',
  'ticket-board',
  'review',
  'review-brief',
  'review-diff',
] as const;

/**
 * Whether only a change that names no session makes the answer stale: the heavy slot, whose file
 * the hook and `vitrine slot` write, and the settings themselves (a write of one, here or by another
 * process, names none). A busy session's transcript changes every second or two and moves neither;
 * the settings, a small answer, were asked again on each. What hangs under the settings' key does
 * follow the sessions (Keep this Mac awake). The linked computers' list holds no session of this
 * computer, and has a signal of its own (`only: ['computers']`), and so have the places on the map.
 */
const unnamedOnly = ([kind, id]: readonly unknown[]): boolean =>
  kind === 'slot' ||
  kind === 'machine-load' ||
  kind === 'computers' ||
  kind === 'map' ||
  (kind === 'settings' && id === undefined);

/**
 * The small answers a person waits for: the hosted sessions' list, whose statuses (busy, waiting,
 * idle) Claude's live files and the session daemon change without naming a session, and the
 * settings themselves, changed in another tab or by `vitrine settings`. Changes that name no
 * session ask for these in rounds of their own, shorter than the rest's (lib/change-rounds.ts).
 */
export const isQuick = ([kind, id]: readonly unknown[]): boolean =>
  kind === 'hosted-sessions' || (kind === 'settings' && id === undefined);

/** Keys of one session's answers: [key, sessionId]. */
const SESSION_KEYS: readonly string[] = [
  'session',
  'activity',
  'report',
  'plan',
  'decisions',
  'usage',
  'spend',
  'review',
  'review-brief',
  'review-diff',
];

const strings = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((s): s is string => typeof s === 'string') ? value : null;

/**
 * A change event's data; a list that cannot be read stands for "anything may have changed".
 * `only`: the kinds of answers that alone changed (the heavy slot's), else null.
 */
export function parseChange(data: string): {
  at: number;
  sessions: string[] | null;
  only: string[] | null;
} {
  let parsed: Partial<ChangeEvent> | null = null;
  try {
    parsed = JSON.parse(data) as Partial<ChangeEvent>;
  } catch {
    parsed = null;
  }
  const at = typeof parsed?.at === 'number' ? parsed.at : 0;
  return { at, sessions: strings(parsed?.sessions), only: strings(parsed?.only) };
}

/**
 * Whether the last change, told as the stream opened (a `missed` event's data), came after the page
 * began, `age` milliseconds ago: an answer it already holds may be from before that change.
 */
export function missedChange(data: string, age: number): boolean {
  try {
    const { ago } = JSON.parse(data) as Partial<MissedEvent>;
    return typeof ago === 'number' && ago < age;
  } catch {
    return false;
  }
}

/**
 * Whether a cached answer is stale after a change. `sessions` names the
 * sessions that changed (null: anything may have): their own answers go
 * stale, other sessions' stay; the board and every list go stale either way,
 * the heavy slot, the linked computers and the settings only when no session is named. `only` names
 * the kinds that alone changed (a change of the heavy slot): those, and nothing else.
 */
export function isStale(
  queryKey: readonly unknown[],
  sessions: readonly string[] | null,
  only: readonly string[] | null = null,
): boolean {
  const [kind, id] = queryKey;
  if (typeof kind !== 'string' || !(LIVE_KEYS as readonly string[]).includes(kind)) return false;
  if (only) return only.includes(kind);
  if (sessions === null) return true;
  if (unnamedOnly(queryKey)) return false;
  if (!SESSION_KEYS.includes(kind)) return true;
  return typeof id === 'string' && sessions.includes(id);
}

/**
 * Answers large enough to be asked again at most every LARGE_MS when the server names the sessions
 * that changed: the board, a session with its items and records, its activity and spend, the usage
 * pages, To do, a team with what each member last wrote, and what git is asked about a review. A busy session's transcript changes every
 * second or two. The small answers are asked at once; an unchanged answer costs a 304 with no body.
 * Changes that name no session are gathered into rounds that ask for everything
 * (lib/change-rounds.ts).
 */
const LARGE_KEYS: readonly string[] = [
  'board',
  'session',
  'activity',
  'spend',
  'usage',
  'usage-rollup',
  'usage-history',
  'days',
  'todo',
  'team',
  'ticket-board',
  // Small, but git is asked for them.
  'review',
  'review-diff',
];
export const LARGE_MS = 10_000;

/**
 * How long a stale answer waits before it is asked again: a large one, until LARGE_MS have passed
 * since it came (at once when they have, when it was never read, or when `urgent`: a round for
 * changes that named no session); a small one, not at all. Null while the page is hidden, which asks again as it shows.
 */
export function refetchIn(
  queryKey: readonly unknown[],
  dataUpdatedAt: number,
  now: number,
  { hidden, urgent = false }: { hidden: boolean; urgent?: boolean },
): number | null {
  if (hidden) return null;
  const kind = queryKey[0];
  if (urgent || typeof kind !== 'string' || !LARGE_KEYS.includes(kind)) return 0;
  return Math.max(0, dataUpdatedAt + LARGE_MS - now);
}
