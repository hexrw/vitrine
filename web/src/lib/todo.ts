// The To do page's logic: which items a filter keeps, how they group by project or ticket,
// what the copy button copies, when an item expires, and what changed between two versions
// of a record. Plain data only.
import type {
  ActionKind,
  RecordAuthor,
  RecordVersion,
  SessionCard,
  TodoItem,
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
  STATE_LABEL,
  TODO_GROUP_LABEL,
} from './glossary-todo';

export type TodoFilter = 'all' | ActionKind | 'question';
export type TodoGroupBy = 'none' | 'project' | 'ticket';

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
export const parseGroupBy = (value: unknown): TodoGroupBy =>
  value === 'project' || value === 'ticket' ? value : 'none';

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
  items: TodoItem[];
}

/**
 * Groups in the order of their newest item (the list comes newest first), those without a
 * project or ticket last; items keep their order inside a group.
 */
export function groupTodo(items: readonly TodoItem[], by: TodoGroupBy): TodoGroup[] {
  if (by === 'none')
    return items.length > 0 ? [{ key: 'all', label: null, items: [...items] }] : [];
  const groups = new Map<string, TodoGroup>();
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

/** "Expires in 3 days" (to the nearest day), "Expires today", "Expires at the next cleanup". */
export function expiryText(expiresAt: number, now: number): string {
  const left = expiresAt - now;
  if (left <= 0) return 'Expires at the next cleanup';
  if (left < DAY) return 'Expires today';
  const days = Math.round(left / DAY);
  return `Expires in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** "Deleted for good in 9 days"; null when it stays (an answered question). */
export function purgeText(purgeAt: number | null, now: number): string | null {
  if (purgeAt === null) return null;
  const days = Math.max(0, Math.ceil((purgeAt - now) / DAY));
  return days === 0
    ? 'Deleted for good today'
    : `Deleted for good in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** Open items across the board's sessions: questions and action items. */
export function openTodoCount(sessions: readonly SessionCard[]): number {
  return sessions.reduce((n, s) => n + (s.openQuestions ?? 0) + (s.openActions ?? 0), 0);
}

export const AUTHOR: Record<RecordAuthor, string> = AUTHOR_LABEL;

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
    ];
  }
  if (r.kind === 'question') {
    return [
      ...common,
      [f.defaultAction, r.defaultAction],
      [f.options, r.options?.length ? r.options.join(', ') : null],
      [f.answer, r.answer],
      [f.delivery, deliveryWord(r.delivery)],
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
