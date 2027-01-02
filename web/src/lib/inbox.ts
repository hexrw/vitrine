// The Inbox as plain data (docs/inbox.md): its filters in the address, the counts on them, the
// list grouped by day, each line's mark and words, moving through it by keys, the notice strip's
// rule and which new warnings toast. No DOM here; the page is features/inbox/.
import { INBOX_KINDS } from '@shared/inbox-kinds';
import type {
  HostedReply,
  InboxNotification,
  InboxRestore,
  InboxSeverity,
  InboxToast,
  Item,
} from '@shared/types';
import type { Marks } from './card-mark';
import { dayTitle, isoDay } from './days';
import type { MarkOf } from './icons';
import type { InboxSearch } from './route-search';

export { type InboxSearch, parseInboxSearch } from './route-search';

const LOUD: Record<InboxSeverity, number> = { info: 0, notice: 1, warning: 2 };

/** At least as loud as `min`. */
export const atLeast = (severity: InboxSeverity, min: InboxSeverity): boolean =>
  LOUD[severity] >= LOUD[min];

/**
 * What the filters keep. `stay` is the notice read on this page a moment ago: with only unread
 * shown it keeps its place until the person moves on, so its text does not go while it is read.
 */
export function filterInbox(
  list: readonly InboxNotification[],
  search: InboxSearch,
  stay: string | null = null,
): InboxNotification[] {
  return list.filter(
    (n) =>
      (search.show !== 'unread' || n.readAt === null || n.id === stay) &&
      (!search.kind || n.kind === search.kind) &&
      (!search.session || n.sessionId === search.session) &&
      (!search.severity || atLeast(n.severity, search.severity)),
  );
}

/** The views of the list, in the order the bar shows them. */
export const INBOX_VIEWS = ['all', 'unread', 'dismissed'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

/** The view after this one, the first after the last. */
export const nextView = (view: InboxView): InboxView =>
  INBOX_VIEWS[(INBOX_VIEWS.indexOf(view) + 1) % INBOX_VIEWS.length] ?? 'all';

/** What the server is asked for beyond the list it sends by itself. */
export interface InboxFind {
  /** Not dismissed, dismissed, or (words alone) both. */
  view: 'all' | 'dismissed' | 'any';
  /** Two characters or more; empty: every one. */
  q: string;
  /** One session's alone. */
  session?: string;
  /** Those last raised before then: what follows a list that was cut. */
  before?: number | null;
}

/**
 * What the address asks the server to find; null while the list it sends by itself holds it all.
 * Only unread ones are kept from the answer by the page (filterInbox), so the one being read stays.
 */
export function inboxFind(search: InboxSearch): InboxFind | null {
  const words = search.q?.trim() ?? '';
  const q = words.length >= 2 ? words : '';
  const of = search.session ? { session: search.session } : {};
  if (search.show === 'dismissed') return { view: 'dismissed', q, ...of };
  if (!q) return null;
  return { view: search.show === 'unread' ? 'all' : 'any', q, ...of };
}

/**
 * The marks that bring a dismissed notice back as it was: `readAt` the same moment as
 * `dismissedAt` says that it was unread until then.
 */
export const broughtBack = (
  n: Pick<InboxNotification, 'id' | 'readAt' | 'dismissedAt'>,
): InboxRestore['marks'][number] => ({
  id: n.id,
  readAt: n.readAt === n.dismissedAt ? null : n.readAt,
  dismissedAt: null,
});

/** How many were dismissed since then, for the empty Inbox's way to them. */
export const dismissedSince = (list: readonly InboxNotification[], since: number): number =>
  list.filter((n) => (n.dismissedAt ?? 0) >= since).length;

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

/** What becomes of a kind's notices: counted as unread, kept but arriving read, or not kept. */
export const KIND_CHOICES = ['counted', 'quiet', 'off'] as const;
export type KindChoice = (typeof KIND_CHOICES)[number];

/** The two settings that say so. */
export interface KindLists {
  inboxMuted: string[];
  inboxQuiet: string[];
}

/** A kind in both lists is off: nothing of it is stored, so nothing can arrive read. */
export const kindChoice = (kind: string, lists: KindLists): KindChoice =>
  lists.inboxMuted.includes(kind) ? 'off' : lists.inboxQuiet.includes(kind) ? 'quiet' : 'counted';

/** Both lists with this kind in the one it belongs to, or in neither. */
export function chooseKind(kind: string, choice: KindChoice, lists: KindLists): KindLists {
  const put = (list: readonly string[], on: boolean) => [
    ...list.filter((k) => k !== kind),
    ...(on ? [kind] : []),
  ];
  return {
    inboxMuted: put(lists.inboxMuted, choice === 'off'),
    inboxQuiet: put(lists.inboxQuiet, choice === 'quiet'),
  };
}

/** The state a notice's mark shows (components/state-shape.tsx). */
export type NoticeMark = 'waiting' | 'failed' | 'done' | 'idle';

/** Something did not work, whatever its severity. */
const FAILED: readonly string[] = ['problem', 'answer', 'routine-failed', 'routine-paused'];
/** Something ended as it should. */
const FINISHED: readonly string[] = [
  'done',
  'work-finished',
  'routine-finished',
  'improve-applied',
];

/** A cross for a failure, a diamond for any other warning, a tick for finished work, else a ring. */
export function noticeMark(n: Pick<InboxNotification, 'kind' | 'severity'>): NoticeMark {
  if (FAILED.includes(n.kind)) return 'failed';
  if (n.severity === 'warning') return 'waiting';
  return FINISHED.includes(n.kind) ? 'done' : 'idle';
}

/**
 * What a notice's second line says: the session it is about, or its kind where the title names
 * that session already (or it is about none). Finished work, whose title is the session's, says
 * what the session said last; `open`, with its text right under it, its kind.
 */
export function noticeSecond(
  n: Pick<InboxNotification, 'kind' | 'title' | 'body' | 'about'>,
  kind: string,
  open = false,
): string {
  if (n.kind === 'work-finished') {
    if (open) return kind;
    const { said, made } = finishedParts(n.body);
    return said ?? made ?? kind;
  }
  const { about } = n;
  return about?.type === 'session' && !n.title.includes(about.label) ? about.label : kind;
}

/**
 * Whose a notice is, as the mark at its left: the session's it is about or came through, the one on
 * that session's card in the Sessions list, else its project's. Null for Vitrine's own.
 */
export function noticeOwner(
  n: Pick<InboxNotification, 'title' | 'about' | 'sessionId' | 'fromSession'>,
  marks: Marks,
): MarkOf | null {
  const { about, fromSession, sessionId } = n;
  const id = sessionId ?? fromSession?.id;
  if (!id) return about?.type === 'project' ? marks.project(about.id) : null;
  const named = about?.type === 'session' && about.id === id ? about : fromSession;
  return marks.session(id, named?.id === id ? named.label : n.title);
}

/** What a session published or opened, as the server counts it: "3 pictures, 1 video, PR #12". */
const MADE = /^(?:\d+ (?:picture|video|diagram|file|link|note)s?|PR #\d+|MR !\d+)(?:, |$)/;

/** A finished-work notice's two lines apart: what the session said last, and what it made. */
export function finishedParts(body: string | null): { said: string | null; made: string | null } {
  const lines = (body ?? '').split('\n').filter((line) => line.trim() !== '');
  const made = MADE.test(lines.at(-1) ?? '') ? (lines.pop() ?? null) : null;
  return { said: lines.join('\n') || null, made };
}

/**
 * The reply a finished-work notice is about, whole: the newest written before the notice came in.
 * The session may have gone on since. Null when it is no longer among those read.
 */
export function replyBy(
  replies: readonly Pick<HostedReply, 'at' | 'text'>[],
  latestAt: number,
): string | null {
  return replies.find((r) => r.at !== null && r.at <= latestAt)?.text ?? null;
}

type Shown = Pick<
  Item,
  'id' | 'kind' | 'title' | 'createdAt' | 'thumbKey' | 'posterKey' | 'objectKey'
>;

/** The newest picture, or video with a still of it, the session had published by then. */
export function pictureBy<T extends Shown>(
  items: readonly T[],
  latestAt: number,
): { item: T; key: string } | null {
  let newest: { item: T; key: string } | null = null;
  for (const item of items) {
    const key =
      item.kind === 'image'
        ? (item.thumbKey ?? item.objectKey)
        : item.kind === 'video'
          ? (item.posterKey ?? item.thumbKey)
          : null;
    if (!key || item.createdAt > latestAt) continue;
    if (!newest || item.createdAt > newest.item.createdAt) newest = { item, key };
  }
  return newest;
}

/** A line of the list: a notice, or a group's quiet ones as one. */
export type InboxLine =
  | { fold: null; item: InboxNotification }
  | { fold: string; items: InboxNotification[] };

/**
 * A group's list as it is drawn: two or more read notices of the kinds kept quiet (`quiet`) stand
 * as one line, the group's last. A warning never folds, nor one still unread, which the count
 * counts, nor `stay`, read on this page a moment ago: it leaves its place once the person moves on.
 * For the page alone: what is stored, its read marks and counts stay as they are.
 */
export function foldQuiet(
  key: string,
  items: readonly InboxNotification[],
  quiet: readonly string[],
  stay: string | null = null,
): InboxLine[] {
  const folds = (n: InboxNotification) =>
    quiet.includes(n.kind) && n.severity !== 'warning' && n.readAt !== null && n.id !== stay;
  const held = items.filter(folds);
  const line = (item: InboxNotification): InboxLine => ({ fold: null, item });
  if (held.length < 2) return items.map(line);
  return [...items.filter((n) => !folds(n)).map(line), { fold: `fold:${key}`, items: held }];
}

/** The kinds in a folded line, the most frequent first, with how many of each. */
export function kindsOf(
  items: readonly Pick<InboxNotification, 'kind'>[],
): { kind: string; count: number }[] {
  const kinds = new Map<string, number>();
  for (const n of items) kinds.set(n.kind, (kinds.get(n.kind) ?? 0) + 1);
  return [...kinds]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
}

/** The lines on screen, in order, for the keys: a folded one, and the notices in it while open. */
export const lineIds = (lines: readonly InboxLine[], open: ReadonlySet<string>): string[] =>
  lines.flatMap((line) =>
    line.fold === null
      ? [line.item.id]
      : [line.fold, ...(open.has(line.fold) ? line.items.map((n) => n.id) : [])],
  );

/** How long a notice the person moved to shows before it counts as read (ms). */
export const READ_AFTER_MS = 1000;
/** How long a toast at a desk offers Undo (ms); a phone's is lib/swipe.ts's. */
export const UNDO_MS = 10_000;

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

export interface InboxOfSession {
  /** Null: about no session. */
  sessionId: string | null;
  /** Null when neither the board nor a notice knows one. */
  title: string | null;
  items: InboxNotification[];
}

/**
 * The list by the session each is about: the session with the newest notice first, those about no
 * session last. A title is the board's (`titleOf`), else the one a notice about it carries.
 */
export function groupBySession(
  list: readonly InboxNotification[],
  titleOf: (sessionId: string) => string | null,
): InboxOfSession[] {
  const groups = new Map<string | null, InboxNotification[]>();
  for (const n of [...list].sort((a, b) => b.latestAt - a.latestAt)) {
    const items = groups.get(n.sessionId);
    if (items) items.push(n);
    else groups.set(n.sessionId, [n]);
  }
  const named = (id: string, items: readonly InboxNotification[]) =>
    titleOf(id) ??
    items.find((n) => n.about?.type === 'session' && n.about.id === id)?.about?.label ??
    null;
  return [...groups]
    .map(([sessionId, items]) => ({
      sessionId,
      title: sessionId === null ? null : named(sessionId, items),
      items,
    }))
    .sort((a, b) => Number(a.sessionId === null) - Number(b.sessionId === null));
}

/** The session a notice can be muted with: the one it is about, else the one that sent it. */
export const sessionOf = (n: Pick<InboxNotification, 'sessionId' | 'fromSession'>): string | null =>
  n.sessionId ?? n.fromSession?.id ?? null;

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
  return (
    list
      // A blocker has a band of its own on the same pages.
      .filter((n) => n.kind !== 'blocked')
      .filter((n) => n.sessionId === sessionId && n.readAt === null && n.severity === 'warning')
      .sort((a, b) => b.latestAt - a.latestAt)
  );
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
