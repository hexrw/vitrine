// The Inbox as plain data (docs/inbox.md): its filters in the address, the counts on them, the
// list grouped by day, moving through it by keys, the notice strip's rule and which new warnings
// toast. No DOM here; the page is features/inbox/.
import { INBOX_KINDS } from '@shared/inbox-kinds';
import type { InboxNotification, InboxSeverity, InboxToast } from '@shared/types';
import { dayTitle, isoDay } from './days';

import type { InboxSearch } from './route-search';

export { type InboxSearch, parseInboxSearch } from './route-search';

const LOUD: Record<InboxSeverity, number> = { info: 0, notice: 1, warning: 2 };

/** At least as loud as `min`. */
export const atLeast = (severity: InboxSeverity, min: InboxSeverity): boolean =>
  LOUD[severity] >= LOUD[min];

export function filterInbox(
  list: readonly InboxNotification[],
  search: InboxSearch,
): InboxNotification[] {
  return list.filter(
    (n) =>
      (search.show !== 'unread' || n.readAt === null) &&
      (!search.kind || n.kind === search.kind) &&
      (!search.severity || atLeast(n.severity, search.severity)),
  );
}

export interface InboxCounts {
  all: number;
  unread: number;
  /** The kinds present, in the order Settings lists them (unknown ones last), with their counts. */
  kinds: { kind: string; count: number }[];
}

export function inboxCounts(list: readonly InboxNotification[]): InboxCounts {
  const kinds = new Map<string, number>();
  for (const n of list) kinds.set(n.kind, (kinds.get(n.kind) ?? 0) + 1);
  const order = (kind: string) => {
    const at = INBOX_KINDS.findIndex((k) => k.kind === kind);
    return at < 0 ? INBOX_KINDS.length : at;
  };
  return {
    all: list.length,
    unread: list.filter((n) => n.readAt === null).length,
    kinds: [...kinds]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => order(a.kind) - order(b.kind) || a.kind.localeCompare(b.kind)),
  };
}

export interface InboxDay {
  /** The local day, 2026-12-10. */
  day: string;
  /** Today, Yesterday, Monday 7 December. */
  title: string;
  items: InboxNotification[];
}

/**
 * What Vitrine tells of its own housekeeping: nothing waits on it and one is much like the next, so
 * a day's of one kind show as one row. Its warnings (a turn cut off by a restart) never do.
 */
const HOUSEKEEPING: readonly string[] = [
  'archived',
  'slept',
  'resumed',
  'plugin-update',
  'store',
  'daemon',
  'auto-accepted',
];

/** A row of a day's list: a notice, or several of one kind of housekeeping as one. */
export type InboxLine =
  | { fold: null; item: InboxNotification }
  | { fold: string; kind: string; items: InboxNotification[]; count: number };

/**
 * A day's list as it is drawn: two or more notices of one kind of housekeeping stand as one row,
 * where the newest of them stood, with how often it happened (a notice folded by its key counts as
 * many as it holds). For the page alone: what is stored, its read marks and counts stay as they
 * are. `fold` names the row, one for each day and kind.
 */
export function foldDay(day: Pick<InboxDay, 'day' | 'items'>): InboxLine[] {
  const folds = (n: InboxNotification) => HOUSEKEEPING.includes(n.kind) && n.severity !== 'warning';
  const lines: InboxLine[] = [];
  const seen = new Set<string>();
  for (const item of day.items) {
    if (!folds(item)) {
      lines.push({ fold: null, item });
      continue;
    }
    if (seen.has(item.kind)) continue;
    seen.add(item.kind);
    const items = day.items.filter((n) => n.kind === item.kind && folds(n));
    if (items.length < 2) lines.push({ fold: null, item });
    else
      lines.push({
        fold: `fold:${day.day}:${item.kind}`,
        kind: item.kind,
        items,
        count: items.reduce((sum, n) => sum + n.count, 0),
      });
  }
  return lines;
}

/** The rows on screen, in order, for the keys: a folded row, and the notices in it while open. */
export const lineIds = (lines: readonly InboxLine[], open: ReadonlySet<string>): string[] =>
  lines.flatMap((line) =>
    line.fold === null
      ? [line.item.id]
      : [line.fold, ...(open.has(line.fold) ? line.items.map((n) => n.id) : [])],
  );

/** The list by the day each was last raised, newest day first, order kept within a day. */
export function groupByDay(
  list: readonly InboxNotification[],
  now: number,
  locale?: string,
): InboxDay[] {
  const today = isoDay(now);
  const days: InboxDay[] = [];
  for (const n of [...list].sort((a, b) => b.latestAt - a.latestAt)) {
    const day = isoDay(n.latestAt);
    const last = days.at(-1);
    if (last?.day === day) last.items.push(n);
    else days.push({ day, title: dayTitle(day, today, locale), items: [n] });
  }
  return days;
}

/** The row `by` places from `current` (the first or last when none), held at the ends. */
export function stepTo(ids: readonly string[], current: string | null, by: number): string | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at < 0) return by > 0 ? (ids[0] ?? null) : (ids.at(-1) ?? null);
  return ids[Math.max(0, Math.min(ids.length - 1, at + by))] ?? null;
}

/** What the notice strip on a session's page shows: its unread warnings, newest first. */
export function stripNotices(
  list: readonly InboxNotification[],
  sessionId: string,
): InboxNotification[] {
  return list
    .filter((n) => n.sessionId === sessionId && n.readAt === null && n.severity === 'warning')
    .sort((a, b) => b.latestAt - a.latestAt);
}

/** A raise of a warning: one toast each, however many tabs or refreshes see it. */
export const toastKey = (t: Pick<InboxToast, 'id' | 'latestAt'>): string => `${t.id}:${t.latestAt}`;

/**
 * The new warnings to toast now: raised since the page opened (`since`), not toasted before
 * (`seen`), none when toasts are off. Info and notices never toast: `recent` holds warnings only.
 */
export function toastsToShow(
  recent: readonly InboxToast[],
  seen: ReadonlySet<string>,
  since: number,
  on: boolean,
): InboxToast[] {
  if (!on) return [];
  return recent
    .filter((t) => t.latestAt >= since && !seen.has(toastKey(t)))
    .sort((a, b) => a.latestAt - b.latestAt);
}

/** A link inside the app, as the server builds it; anything else (another site) is none. */
export function appPath(path: string | null | undefined): string | null {
  if (!path?.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  return path;
}

/**
 * The text of a notice that several folded into, as lines with each one's own page: those it
 * names, then what its body says after them ("and 3 more"). Null for every other notice, whose
 * body is shown as it is.
 */
export function namedLines(
  n: Pick<InboxNotification, 'body' | 'members'>,
): { named: { title: string; path: string | null }[]; rest: string | null } | null {
  if (!n.members?.length) return null;
  return {
    named: n.members.map((m) => ({ title: m.title, path: appPath(m.path) })),
    rest: (n.body ?? '').split('\n').slice(n.members.length).join('\n').trim() || null,
  };
}

/** The session that sent a notice about something else, with its page; null for every other. */
export function senderOfNotice(
  n: Pick<InboxNotification, 'from' | 'fromSession' | 'about'>,
): { label: string; path: string } | null {
  if (n.from !== 'session' || !n.fromSession) return null;
  if (n.about?.type === 'session' && n.about.id === n.fromSession.id) return null;
  return { label: n.fromSession.label, path: `/s/${encodeURIComponent(n.fromSession.id)}` };
}
