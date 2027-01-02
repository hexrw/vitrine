// What blocks a session and what was refused, as plain data for the pages (docs/blocked.md): which
// session stands blocked now, the refusals grouped by what was tried, and the filters of the page
// across sessions. No DOM, no component.
import { BLOCKED_BY, refuserName } from '@shared/blocked-words';
import type { BlockedBy, BlockedEvent } from '@shared/types';

/** The refusals of one thing, newest first. */
export interface BlockedGroup {
  key: string;
  /** What was tried: the command, the file, the address; the tool where nothing says. */
  what: string;
  tool: string;
  /** Who refused it last. */
  by: string;
  reason: string | null;
  at: number;
  count: number;
  /** The last one went through after all. */
  lifted: boolean;
  events: BlockedEvent[];
}

const keyOf = (e: BlockedEvent, perSession: boolean): string =>
  [perSession ? e.sessionId : '', e.tool, e.target ?? ''].join('\n');

/**
 * Refusals by what was tried, the group refused last first. `perSession`: on the page across
 * sessions the same command of two sessions is two groups.
 */
export function groupEvents(
  events: readonly BlockedEvent[],
  { perSession = false } = {},
): BlockedGroup[] {
  const groups = new Map<string, BlockedEvent[]>();
  for (const e of [...events].sort((a, b) => b.at - a.at)) {
    const key = keyOf(e, perSession);
    const own = groups.get(key);
    if (own) own.push(e);
    else groups.set(key, [e]);
  }
  return [...groups].flatMap(([key, own]) => {
    const last = own[0];
    if (!last) return [];
    return [
      {
        key,
        what: last.target ?? last.tool,
        tool: last.tool,
        by: refuserName(last),
        reason: last.reason,
        at: last.at,
        count: own.length,
        lifted: last.liftedAt !== null,
        events: own,
      },
    ];
  });
}

export interface BlockedSearch {
  by?: BlockedBy;
  session?: string;
}

/** The page's filters as its address holds them; anything else in it is dropped. */
export function parseBlockedSearch(search: Record<string, unknown>): BlockedSearch {
  const by = BLOCKED_BY.find((one) => one === search.by);
  const session =
    typeof search.session === 'string' && /^[\w.-]{1,100}$/.test(search.session)
      ? search.session
      : undefined;
  return { ...(by ? { by } : {}), ...(session ? { session } : {}) };
}
