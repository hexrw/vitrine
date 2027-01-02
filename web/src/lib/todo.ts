// The To do page's logic: which items a filter keeps, how they group by session, project or ticket,
// what the copy button copies, when an item expires, and what changed between two versions
// of a record. The order of the open ones is todo-order.ts, the page's lines todo-lines.ts. Plain
// data only.
import { asksOnScreen, type NeedsHosted } from '@shared/needs-you';
import type {
  ActionKind,
  RecordAuthor,
  RecordVersion,
  ReminderEntry,
  SettledBy,
  TodoAutomation,
  TodoBlocker,
  TodoImprovements,
  TodoItem,
  TodoSession,
  TodoView,
  WorkRecord,
} from '@shared/types';
import { deliveryWord } from './answers';
import { QUESTIONS } from './glossary';
import {
  ACTION_KIND,
  AUTHOR_LABEL,
  EVERYTHING,
  NO_PROJECT,
  NO_TICKET,
  RECORD_FIELD,
  SETTLED,
  STATE_LABEL,
  TODO_GROUP_LABEL,
  TODO_STATE,
} from './glossary-todo';
import { displayTitle } from './names';

export type TodoFilter = 'all' | ActionKind | 'question';
export type TodoGroupBy = 'session' | 'none' | 'project' | 'ticket';

export const TODO_FILTERS: readonly TodoFilter[] = [
  'all',
  'manual',
  'comment',
  'message',
  'review',
  'provide',
  'question',
];

export const FILTER_LABEL: Record<TodoFilter, string> = {
  all: EVERYTHING,
  ...ACTION_KIND,
  question: QUESTIONS,
};

export const GROUP_BY_LABEL: Record<TodoGroupBy, string> = TODO_GROUP_LABEL;

export const parseFilter = (value: unknown): TodoFilter =>
  TODO_FILTERS.find((f) => f === value) ?? 'all';

/** The page's views: the server's two, and what was put off, which comes with the open one. */
export type TodoPlace = TodoView | 'later';

export const TODO_GROUPS: readonly TodoGroupBy[] = ['session', 'none', 'project', 'ticket'];

/**
 * How a view lists its items when nobody chose: open ones under the session that asks, its title
 * said once; those put off by when they come back, closed ones newest first.
 */
export const defaultGroup = (view: TodoPlace): TodoGroupBy =>
  view === 'open' ? 'session' : 'none';
export const parseGroupBy = (value: unknown, view: TodoPlace): TodoGroupBy =>
  TODO_GROUPS.find((g) => g === value) ?? defaultGroup(view);

/** How many closed items show at first, and how many more each "Show more" adds. */
export const CLOSED_STEP = 20;

/** What an item asks for: an action's kind, or a question. */
export const kindOf = (item: TodoItem): ActionKind | 'question' =>
  item.record.kind === 'action' ? item.record.actionKind : 'question';

export function filterTodo(items: readonly TodoItem[], filter: TodoFilter): TodoItem[] {
  return filter === 'all' ? [...items] : items.filter((i) => kindOf(i) === filter);
}

/** How many items each filter keeps; filters that keep none are left out, Everything stays. */
export function filterCounts(items: readonly TodoItem[]): { filter: TodoFilter; count: number }[] {
  return TODO_FILTERS.map((filter) => ({ filter, count: filterTodo(items, filter).length })).filter(
    (f) => f.filter === 'all' || f.count > 0,
  );
}

export interface TodoGroup {
  key: string;
  /** Null for the one group of an ungrouped list. */
  label: string | null;
  /** The session its items are of, when they are grouped by it: the heading's link. */
  session?: TodoSession;
  items: TodoItem[];
}

/** The keys of the lines that are no item, as the address of To do names them (`?item=`). */
/** A blocker's key on To do, which the address takes. */
export const blockerKey = (b: TodoBlocker): string => `blocker-${b.blocker.id}`;

export const automationKey = (a: Pick<TodoAutomation, 'key'>): string => `automation-${a.key}`;
export const reminderKey = (e: Pick<ReminderEntry, 'id'>): string => `reminder-${e.id}`;
export const improvementKey = (e: Pick<TodoImprovements, 'runId'>): string =>
  `improvement-${e.runId}`;

/** A session's title as To do says it: its ticket apart, then its name. */
export const todoSessionTitle = (session: TodoSession) =>
  displayTitle({
    id: session.id,
    givenTitle: session.givenTitle,
    name: session.name ?? session.summary,
    cwd: null,
    ticket: session.ticket,
  });

/** A session's ticket and title, as a second line says them. */
export function sessionWords(session: TodoSession): string {
  const { ticket, name } = todoSessionTitle(session);
  return ticket ? `${ticket} ${name}` : name;
}

/**
 * Groups in the order of their first item, those without a project or ticket last; items keep their
 * order inside a group.
 */
export function groupTodo(items: readonly TodoItem[], by: TodoGroupBy): TodoGroup[] {
  if (by === 'none')
    return items.length > 0 ? [{ key: 'all', label: null, items: [...items] }] : [];
  const groups = new Map<string, TodoGroup>();
  if (by === 'session') {
    for (const item of items) {
      const { session } = item;
      const group = groups.get(session.id);
      if (group) {
        group.items.push(item);
        continue;
      }
      const { ticket, name } = todoSessionTitle(session);
      const label = ticket ? `${ticket} ${name}` : name;
      groups.set(session.id, { key: `session-${session.id}`, label, session, items: [item] });
    }
    return [...groups.values()];
  }
  let none: TodoGroup | null = null;
  for (const item of items) {
    const s = item.session;
    const key = by === 'project' ? (s.projectId ?? s.project) : (s.workItemId ?? s.ticket);
    const label = by === 'project' ? s.project : s.ticket;
    if (!key || !label) {
      none ??= { key: `no-${by}`, label: by === 'project' ? NO_PROJECT : NO_TICKET, items: [] };
      none.items.push(item);
      continue;
    }
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { key: `${by}-${key}`, label, items: [item] });
  }
  return [...groups.values(), ...(none ? [none] : [])];
}

/** What the copy button puts on the clipboard: the draft exactly as written; null when none. */
export function copyText(record: WorkRecord): string | null {
  return record.kind === 'action' && record.draft !== null && record.draft !== ''
    ? record.draft
    : null;
}

/** The selected ids that are still listed. */
export function keepSelected(selected: ReadonlySet<string>, items: readonly TodoItem[]): string[] {
  const listed = new Set(items.map((i) => i.record.id));
  return [...selected].filter((id) => listed.has(id));
}

const DAY = 86_400_000;

/** When an item expires, after the word: "today", "tomorrow", "in 3 days" (to the nearest day). */
export function expiryIn(expiresAt: number, now: number): string {
  const left = expiresAt - now;
  if (left <= 0) return 'at the next cleanup';
  if (left < DAY) return 'today';
  const days = Math.round(left / DAY);
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

/** "Expires in 3 days", "Expires tomorrow", "Expires today", "Expires at the next cleanup". */
export const expiryText = (expiresAt: number, now: number): string =>
  `Expires ${expiryIn(expiresAt, now)}`;

/** "Deleted for good in 9 days"; null when it stays (an answered question). */
export function purgeText(purgeAt: number | null, now: number): string | null {
  if (purgeAt === null) return null;
  const days = Math.max(0, Math.ceil((purgeAt - now) / DAY));
  return days === 0
    ? 'Deleted for good today'
    : `Deleted for good in ${days} ${days === 1 ? 'day' : 'days'}`;
}

export { sessionsToCheck } from '@shared/needs-you';

/**
 * The sessions Vitrine runs that ask on their own screen (the folder's trust, the login shell),
 * which no dialog To do lists says already: listed with them, To do has a row for each session its
 * count holds as asking (`needsYou`, src/shared/needs-you.ts).
 */
export const unlistedAsks = <S extends NeedsHosted>(
  hosted: readonly S[],
  dialogs: readonly { session: { id: string } }[],
): S[] => asksOnScreen(hosted, new Set(dialogs.map((d) => d.session.id)));

export const AUTHOR: Record<RecordAuthor, string> = AUTHOR_LABEL;

/** What a closed item's line says of how it was settled, and the session's reason for it. */
export interface Settled {
  /** "Answered in the chat", "Done in Vitrine", "Dropped: the session was archived", "Expired". */
  label: string;
  /** Why the session dropped it, in its words; null when it gave none. */
  why: string | null;
}

/** How a closed item was settled, from its record (an older server's: from who closed it). */
export function settledText(
  record: Pick<TodoItem['record'], 'state' | 'closedAt' | 'closedBy' | 'settledBy' | 'closedWhy'>,
): Settled | null {
  if (record.closedAt === null) return null;
  const word = TODO_STATE[record.state] ?? record.state;
  const by: SettledBy | null =
    record.settledBy ??
    (record.closedBy === 'owner'
      ? 'owner'
      : record.closedBy === 'system'
        ? 'system'
        : record.closedBy
          ? 'session'
          : null);
  const why = record.closedWhy ?? null;
  if (by === 'archived') return { label: `${word}: ${why ?? SETTLED.archived}`, why: null };
  if (by === null || by === 'system') return { label: word, why: null };
  return { label: `${word} ${SETTLED[by]}`, why };
}

/**
 * Whether an item's session has ended: Claude Code no longer runs it and Vitrine does not hold it
 * asleep to resume (not hosted any more, or its terminal exited). Nobody there will settle it.
 */
export function sessionEnded(session: Partial<Pick<TodoSession, 'status' | 'hostedState'>>) {
  return (
    session.status === 'ended' &&
    session.hostedState !== 'running' &&
    session.hostedState !== 'sleeping'
  );
}

export interface FieldChange {
  field: string;
  before: string | null;
  after: string | null;
}

/** The fields a version shows, by label: what changes between versions is read from these. */
function fieldsOf(r: WorkRecord): [string, string | null][] {
  const f = RECORD_FIELD;
  const common: [string, string | null][] = [
    [f.text, r.text],
    [f.state, STATE_LABEL[r.state] ?? r.state],
  ];
  if (r.kind === 'action') {
    return [
      ...common,
      [f.actionKind, ACTION_KIND[r.actionKind] ?? r.actionKind],
      [f.where, r.where],
      [f.to, r.to],
      [f.why, r.why],
      [f.draft, r.draft],
      [f.closedWhy, r.closedWhy ?? null],
    ];
  }
  if (r.kind === 'question') {
    return [
      ...common,
      [f.defaultAction, r.defaultAction],
      [f.options, r.options?.length ? r.options.join(', ') : null],
      [f.answer, r.answer],
      [f.delivery, deliveryWord(r.delivery)],
      [f.remember, r.remember?.text ?? null],
      [f.wentOn, r.wentOn?.text ?? null],
      [f.closedWhy, r.closedWhy ?? null],
    ];
  }
  return common;
}

/** What a version changed from the one before it; every field it has for the first. */
export function versionChanges(previous: WorkRecord | null, next: WorkRecord): FieldChange[] {
  const before = new Map(previous ? fieldsOf(previous) : []);
  return fieldsOf(next).flatMap(([field, after]): FieldChange[] => {
    const was = previous ? (before.get(field) ?? null) : null;
    if (previous && was === after) return [];
    if (!previous && after === null) return [];
    return [{ field, before: was, after }];
  });
}

/** Versions newest first, each with what it changed. */
export function historyOf(
  versions: readonly RecordVersion[],
): { version: RecordVersion; changes: FieldChange[] }[] {
  return versions
    .map((version, i) => ({
      version,
      changes: versionChanges(versions[i - 1]?.record ?? null, version.record),
    }))
    .reverse();
}
