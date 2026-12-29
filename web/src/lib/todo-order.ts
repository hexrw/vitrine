// The order of To do's open items: the most urgent first, each group where its best item stands,
// with the reason in words (docs/web.md, "To do, the frame"). The order is made when the page opens
// and when an item arrives or leaves, never by the clock alone, and it is held while the person
// works in the list. Plain data, no DOM.
import { cacheAlive } from '@shared/answers';
import type { TodoItem } from '@shared/types';
import { clockTime } from './format';
import { TODO_REASON } from './glossary-todo';
import { expiryIn, groupTodo, sessionEnded, type TodoGroup, type TodoGroupBy } from './todo';

const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Where an item stands: a lower rank first, then the smaller `by`. */
export interface TodoRank {
  rank: 0 | 1 | 2 | 3 | 4 | 5;
  by: number;
}

/**
 * How urgent an open item is: 0 a call of its session waits for the answer; 1 a question whose
 * session's cache ends within the hour, the soonest first; 2 what expires within three days; 3 the
 * other questions; 4 action items; 5 items of ended sessions. The newest change first in a rank.
 */
export function urgency(item: TodoItem, now: number): TodoRank {
  const r = item.record;
  const newest = -r.updatedAt;
  const ended = sessionEnded(item.session);
  const question = r.kind === 'question';
  if (question && (r.waitingUntil ?? 0) > now) return { rank: 0, by: newest };
  const cache = item.session.cache;
  if (question && !ended && cache && cacheAlive(cache, now) && cache.expiresAt - now <= HOUR) {
    return { rank: 1, by: cache.expiresAt };
  }
  if (item.expiresAt !== null && item.expiresAt - now <= 3 * DAY) return { rank: 2, by: newest };
  if (ended) return { rank: 5, by: newest };
  return { rank: question ? 3 : 4, by: newest };
}

/** Why an item stands where it does, for its group's heading; null for the ranks that say nothing. */
export function urgencyReason(item: TodoItem, now: number): string | null {
  switch (urgency(item, now).rank) {
    case 0:
      return TODO_REASON.now;
    case 1:
      return TODO_REASON.cache(clockTime(item.session.cache?.expiresAt ?? now));
    case 2:
      return TODO_REASON.expires(expiryIn(item.expiresAt ?? now, now));
    default:
      return null;
  }
}

const compare = (a: TodoRank, b: TodoRank): number => a.rank - b.rank || a.by - b.by;

/** Each item's place as the list was last sorted, by its id, with the change it was sorted at. */
export type TodoOrder = ReadonlyMap<string, TodoRank & { at: number }>;

export interface Arranged {
  /** To be handed back the next time. */
  kept: TodoOrder;
  groups: TodoGroup[];
  /** Items that came in while the order was held and stand above the current line, left out. */
  above: number;
}

const sameItems = (kept: TodoOrder, items: readonly TodoItem[]): boolean =>
  kept.size === items.length &&
  items.every((i) => kept.get(i.record.id)?.at === i.record.updatedAt);

/**
 * The groups in their order. Sorted anew when an item arrived, changed or left; else as they stood
 * (`kept`). While the order is `held` (a line has the focus, an answer is half written) those
 * listed keep their places, one that comes in below the `current` line joins them, and one that
 * would stand above it is counted and left out until the list is sorted again.
 */
export function arrangeTodo({
  items,
  by,
  now,
  kept,
  held,
  current,
}: {
  items: readonly TodoItem[];
  by: TodoGroupBy;
  now: number;
  kept: TodoOrder | null;
  held: boolean;
  current: string | null;
}): Arranged {
  // "Newest first" means it: one list, by its last change.
  const rank = (i: TodoItem): TodoRank & { at: number } => ({
    ...(by === 'none' ? { rank: 0, by: -i.record.updatedAt } : urgency(i, now)),
    at: i.record.updatedAt,
  });
  const stands = kept && (held || sameItems(kept, items)) ? kept : null;
  const order = new Map(
    items.map((i): [string, TodoRank & { at: number }] => [
      i.record.id,
      stands?.get(i.record.id) ?? rank(i),
    ]),
  );
  const place = (i: TodoItem): TodoRank => order.get(i.record.id) ?? rank(i);
  const sorted = [...items].sort((a, b) => compare(place(a), place(b)));
  const groups = groupTodo(sorted, by);
  if (!stands || !held) return { kept: order, groups, above: 0 };
  const ids = groups.flatMap((g) => g.items.map((i) => i.record.id));
  const at = current === null ? -1 : ids.indexOf(current);
  const above = new Set(ids.slice(0, Math.max(0, at)).filter((id) => !stands.has(id)));
  if (above.size === 0) return { kept: order, groups, above: 0 };
  for (const id of above) order.delete(id);
  return {
    kept: order,
    groups: groupTodo(
      sorted.filter((i) => !above.has(i.record.id)),
      by,
    ),
    above: above.size,
  };
}
