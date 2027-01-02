// The search params of the pages the router validates. Kept apart from the pages' own logic,
// so the first load carries only these few lines.
import type { SearchKind, TicketSourceName, UsageGroupBy } from '@shared/types';
import { addDays } from './iso-day';

/** Where a hit can be found, in the order the search page lists them. */
export const SEARCH_KINDS: readonly SearchKind[] = [
  'session',
  'prompt',
  'report',
  'workItem',
  'item',
  'note',
  'file',
  'record',
];

/** Whether a value names a kind of search hit. */
export function isSearchKind(value: unknown): value is SearchKind {
  return typeof value === 'string' && (SEARCH_KINDS as readonly string[]).includes(value);
}

export interface FindSearch {
  q?: string;
  kind?: SearchKind;
}

/** The search page's query and kind from the URL. */
export function parseFindSearch(raw: Record<string, unknown>): FindSearch {
  const search: FindSearch = {};
  const q = typeof raw.q === 'number' ? String(raw.q) : typeof raw.q === 'string' ? raw.q : '';
  if (q.trim()) search.q = q;
  if (isSearchKind(raw.kind)) search.kind = raw.kind;
  return search;
}

/** The master's earlier conversations: the one that is read, or the list. */
export function parseMasterEarlierSearch(raw: Record<string, unknown>): { id?: string } {
  return typeof raw.id === 'string' && raw.id ? { id: raw.id } : {};
}

/**
 * The Inbox's address (lib/inbox.ts filters by it): only unread or those dismissed, what holds some
 * words, one kind, at least a severity.
 */
export interface InboxSearch {
  show?: 'unread' | 'dismissed';
  /** The search field's words; the server is asked from two characters on. */
  q?: string;
  kind?: string;
  severity?: 'notice' | 'warning';
  /** One session's notices, by its Claude session id. */
  session?: string;
  /** A heading per session instead of per day. */
  group?: 'session';
  /** The notice whose page shows (on a phone); beside the list, the one it starts on. */
  open?: string;
}

const INBOX_KIND = /^[a-z][a-z-]{0,31}$/;
/** What the server takes (GET /api/inbox). */
const INBOX_WORDS_MAX = 100;
const INBOX_ID = /^[\w:-]{1,64}$/;

/** The Inbox route's validateSearch: what it does not know is left out. */
export function parseInboxSearch(search: Record<string, unknown>): InboxSearch {
  const out: InboxSearch = {};
  if (search.show === 'unread' || search.show === 'dismissed') out.show = search.show;
  const q = typeof search.q === 'number' ? String(search.q) : search.q;
  if (typeof q === 'string' && q.trim()) out.q = q.trim().slice(0, INBOX_WORDS_MAX);
  if (typeof search.kind === 'string' && INBOX_KIND.test(search.kind)) out.kind = search.kind;
  if (search.severity === 'notice' || search.severity === 'warning') {
    out.severity = search.severity;
  }
  if (typeof search.session === 'string' && INBOX_ID.test(search.session)) {
    out.session = search.session;
  }
  if (search.group === 'session') out.group = 'session';
  if (typeof search.open === 'string' && INBOX_ID.test(search.open)) out.open = search.open;
  return out;
}

/** How a project's tickets are laid out: columns, or one list by status. */
export type TicketView = 'board' | 'list';

/** The address of a project's tickets board (lib/ticket-board.ts). */
export interface TicketsSearch {
  source?: TicketSourceName;
  /** Absent: columns where there is room for them, else the list. */
  view?: TicketView;
  /** The filter's words. */
  q?: string;
}

const isTicketSource = (v: unknown): v is TicketSourceName =>
  v === 'github' || v === 'gitlab' || v === 'jira';

export function parseTicketsSearch(raw: Record<string, unknown>): TicketsSearch {
  const q = typeof raw.q === 'number' ? String(raw.q) : raw.q;
  return {
    ...(isTicketSource(raw.source) ? { source: raw.source } : {}),
    ...(raw.view === 'board' || raw.view === 'list' ? { view: raw.view } : {}),
    ...(typeof q === 'string' && q.trim() ? { q: q.slice(0, 100) } : {}),
  };
}

/** The Map's address: where one looks (lib/map/camera.ts), and a session to go to once. */
export interface MapSearch {
  /** The middle of the window on the map and the zoom in percent: `480,1200,63`. */
  at?: string;
  /** A session's key on the map: `s:<hosted session>`. */
  to?: string;
  /** All screens show; `at` is then where the map is behind them. */
  all?: true;
}

export function parseMapSearch(raw: Record<string, unknown>): MapSearch {
  const { at, to, all } = raw;
  return {
    ...(all === true || all === 'true' || all === 1 || all === '1' ? { all: true as const } : {}),
    ...(typeof at === 'string' && /^-?\d{1,7},-?\d{1,7},\d{1,3}(\.\d)?$/.test(at) ? { at } : {}),
    ...(typeof to === 'string' && /^[sc]:[\w:/-]{1,160}$/.test(to) ? { to } : {}),
  };
}

export interface SettingsSearch {
  /** Words for the Settings page's search: a link to one setting (the helper's). */
  q?: string;
  /** The group it shows (its id: "sessions", "providers"); the search, while there is one, wins. */
  group?: string;
  /**
   * What of the page to open at once, then forgotten (the palette's): the herdr import; the
   * Connections row's Add buttons; Composio's Connect an app.
   */
  open?: 'herdr' | 'connection' | 'composio-connect';
  /** A saved action whose Run is open, by its id: the desktop app's menu leads here for its inputs. */
  run?: string;
}

/** The Settings page's address: the search it opens with, a dialog; anything else is dropped. */
export function parseSettingsSearch(raw: Record<string, unknown>): SettingsSearch {
  const q = typeof raw.q === 'string' ? raw.q.slice(0, 100) : '';
  return {
    ...(q.trim() ? { q } : {}),
    ...(typeof raw.group === 'string' && /^[a-z-]{1,40}$/.test(raw.group)
      ? { group: raw.group }
      : {}),
    ...(raw.open === 'herdr' || raw.open === 'connection' || raw.open === 'composio-connect'
      ? { open: raw.open }
      : {}),
    ...(typeof raw.run === 'string' && /^[\w-]{1,64}$/.test(raw.run) ? { run: raw.run } : {}),
  };
}

export type UsageSort =
  | 'name'
  | 'sessions'
  | 'work'
  | 'agent'
  | 'turns'
  | 'prompts'
  | 'output'
  | 'input'
  | 'cache';
export type SortDir = 'asc' | 'desc';

const SORTS: readonly UsageSort[] = [
  'name',
  'sessions',
  'work',
  'agent',
  'turns',
  'prompts',
  'output',
  'input',
  'cache',
];

/** Whether a value names a column the usage table sorts by. */
export function isUsageSort(value: unknown): value is UsageSort {
  return typeof value === 'string' && (SORTS as readonly string[]).includes(value);
}

const GROUPS: readonly UsageGroupBy[] = ['day', 'project', 'workItem'];

/** Whether a value names a way to roll usage up: per day, project or work item. */
export function isUsageGroup(value: unknown): value is UsageGroupBy {
  return typeof value === 'string' && (GROUPS as readonly string[]).includes(value);
}

/** The grouping a value names; by day when it names none. */
export function usageGroup(value: unknown): UsageGroupBy {
  return isUsageGroup(value) ? value : 'day';
}

/** The last `days` days, today included. */
export function usageRange(days: number, today: string): { from: string; to: string } {
  return { from: addDays(today, 1 - days), to: today };
}

export const USAGE_DAYS = [7, 14, 30] as const;
export const DEFAULT_USAGE_DAYS = 30;

/** The usage page's range: today, the last 7 or 30 days, or from-to. */
export type UsageRangeKey = 'today' | '7d' | '30d' | 'custom';
/** What its split shows the range by. */
export type UsageSplit = 'project' | 'model' | 'kind';

export interface UsageSearch {
  range?: UsageRangeKey;
  /** A custom range's days, YYYY-MM-DD. */
  from?: string;
  to?: string;
  split?: UsageSplit;
  /** A session whose part of the page shows first (the heavy-use notice links here). */
  session?: string;
  by?: Exclude<UsageGroupBy, 'day'>;
  /** Kept for older links: 7 or 14 days. */
  days?: 7 | 14;
  sort?: UsageSort;
  dir?: SortDir;
  /** The table's page, 0-based; left out for the first. */
  page?: number;
}

const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

/** The usage page's controls from the URL; defaults (7 days, by project, by day, the page's own order) are left out. */
export function parseUsageSearch(raw: Record<string, unknown>): UsageSearch {
  const search: UsageSearch = {};
  if (raw.range === 'today' || raw.range === '30d' || raw.range === 'custom')
    search.range = raw.range;
  if (typeof raw.from === 'string' && DAY_TEXT.test(raw.from)) search.from = raw.from;
  if (typeof raw.to === 'string' && DAY_TEXT.test(raw.to)) search.to = raw.to;
  if (raw.split === 'model' || raw.split === 'kind') search.split = raw.split;
  if (typeof raw.session === 'string' && /^[\w.-]{1,128}$/.test(raw.session)) {
    search.session = raw.session;
  }
  const by = usageGroup(raw.by);
  if (by !== 'day') search.by = by;
  const days = Number(raw.days);
  if (days === 7 || days === 14) search.days = days;
  if (isUsageSort(raw.sort)) search.sort = raw.sort;
  if (raw.dir === 'asc' || raw.dir === 'desc') search.dir = raw.dir;
  const page = Number(raw.page);
  if (Number.isInteger(page) && page > 0) search.page = page;
  return search;
}

export interface DaysSearch {
  /** The day to show and scroll to, YYYY-MM-DD. */
  day?: string;
}

/** The day view's address: a calendar day to go to, when it names one. */
export function parseDaysSearch(raw: Record<string, unknown>): DaysSearch {
  const day = typeof raw.day === 'string' ? raw.day : '';
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day) ? { day } : {};
}

export interface TerminalsSearch {
  /** Open the new session dialog (the palette's "New session"). */
  new?: true;
  /** What the dialog opens with (src/lib/new-session.ts NewSessionSeed), with `new` only. */
  project?: string;
  folder?: string;
  ticket?: string;
  title?: string;
  resume?: string;
  /** The team it starts in, by id. */
  team?: string;
  /** github: open on a repository to clone from GitHub. */
  from?: 'github';
  /** Show the open session's terminal (or chat): a link from a chat that cannot draw its screen. */
  pane?: 'terminal' | 'chat';
}

const text = (value: unknown, valid: RegExp, max: number): string | undefined =>
  typeof value === 'string' && value.length <= max && valid.test(value) ? value : undefined;

/**
 * The Sessions page's search: whether to open the new session dialog. `?new` alone counts (the
 * router reads a key without a value as an empty string), as do `?new=1` and `?new=true`. With
 * it, what the dialog opens with: a project id, a folder (an absolute path), a ticket key, a
 * title, a Claude session id to resume, a team, or from=github (a repository to clone first);
 * anything else is dropped. `pane=terminal` (or chat) shows that view of the open session.
 */
export function parseTerminalsSearch(raw: Record<string, unknown>): TerminalsSearch {
  const pane: Pick<TerminalsSearch, 'pane'> =
    raw.pane === 'terminal' || raw.pane === 'chat' ? { pane: raw.pane } : {};
  const value = raw.new;
  const open = value === true || value === 'true' || value === 1 || value === '1' || value === '';
  if (!open) return pane;
  const seed: TerminalsSearch = { new: true, ...pane };
  const project = text(raw.project, /^[A-Za-z0-9_-]+$/, 64);
  const folder = text(raw.folder, /^\/[^\0]*$/, 4096);
  const ticket = text(raw.ticket, /^[A-Za-z][A-Za-z0-9]{0,15}-\d{1,9}$/, 32);
  const title = text(raw.title, /\S/, 500);
  const resume = text(raw.resume, /^[A-Za-z0-9-]{6,80}$/, 80);
  const team = text(raw.team, /^[A-Za-z0-9_-]+$/, 64);
  if (project) seed.project = project;
  if (folder) seed.folder = folder;
  if (ticket) seed.ticket = ticket;
  if (title) seed.title = title;
  if (resume) seed.resume = resume;
  if (team) seed.team = team;
  if (raw.from === 'github') seed.from = 'github';
  return seed;
}

export interface TodoSearch {
  /** later: what was put off; closed: what was closed or expired, until it goes for good. */
  view?: 'open' | 'later' | 'closed';
  /** What kind of item: manual, comment, message, review, provide, question. */
  kind?: string;
  /** How the list is grouped, where it is not the view's own way (lib/todo.ts defaultGroup). */
  group?: 'session' | 'none' | 'project' | 'ticket';
  /** The line whose detail shows: on a phone the detail is a page of its own, so Back leaves it. */
  item?: string;
}

const TODO_KINDS = ['manual', 'comment', 'message', 'review', 'provide', 'question'];
const TODO_GROUPS_NAMED = ['session', 'none', 'project', 'ticket'] as const;

/** The To do page's address: a view, a kind, a grouping, the open line; anything else is dropped. */
export function parseTodoSearch(raw: Record<string, unknown>): TodoSearch {
  const out: TodoSearch = {};
  if (raw.view === 'later' || raw.view === 'closed') out.view = raw.view;
  if (typeof raw.kind === 'string' && TODO_KINDS.includes(raw.kind)) out.kind = raw.kind;
  const group = TODO_GROUPS_NAMED.find((g) => g === raw.group);
  if (group) out.group = group;
  if (typeof raw.item === 'string' && /^[\w:.-]{1,200}$/.test(raw.item)) out.item = raw.item;
  return out;
}

/** The Calendar page's view and the day it shows (`/calendar?view=week&date=2026-12-16`). */
export interface CalendarSearch {
  view?: 'agenda' | 'month' | 'week' | 'day';
  date?: string;
}

export function parseCalendarSearch(raw: Record<string, unknown>): CalendarSearch {
  const out: CalendarSearch = {};
  if (raw.view === 'agenda' || raw.view === 'month' || raw.view === 'week' || raw.view === 'day') {
    out.view = raw.view;
  }
  if (typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)) out.date = raw.date;
  return out;
}

export interface RoutinesSearch {
  /** Open the New routine dialog (the palette's "New routine"). */
  new?: true;
  /** With `new`: the Claude session it is filled in from (a session's menu). */
  from?: string;
  /** The routine whose detail, with its runs, shows. */
  runs?: string;
}

export type VaultDialog = 'import' | 'export' | 'recovery' | 'mailbox';
const VAULT_DIALOGS: readonly VaultDialog[] = ['import', 'export', 'recovery', 'mailbox'];

export interface VaultSearch {
  /** Open the New entry dialog (the palette's "New entry"). */
  new?: true;
  /** Open Import entries, Export the vault or New recovery key (the palette's). Nothing else goes here. */
  open?: VaultDialog;
}

/** The Vault page's address: New entry or one dialog open, and nothing else (no name, no value). */
export function parseVaultSearch(raw: Record<string, unknown>): VaultSearch {
  const open = VAULT_DIALOGS.find((d) => d === raw.open);
  return {
    ...(raw.new === true || raw.new === 'true' || raw.new === '1' ? { new: true as const } : {}),
    ...(open ? { open } : {}),
  };
}

/** The Routines page's address: New routine open, by itself or from a session, or one routine. */
export function parseRoutinesSearch(raw: Record<string, unknown>): RoutinesSearch {
  const runs = text(raw.runs, /^r-[0-9a-f]{8}$/, 10);
  const isNew = raw.new === true || raw.new === 'true' || raw.new === '1';
  const from = isNew ? text(raw.from, /^[A-Za-z0-9-]{6,80}$/, 80) : undefined;
  return {
    ...(isNew ? { new: true as const } : {}),
    ...(from ? { from } : {}),
    ...(runs ? { runs } : {}),
  };
}

export interface ImprovementsSearch {
  /** The Batches tab (To do's entry, the palette); `batch` is the run whose batch to show first. */
  view?: 'batches' | 'reviewer' | 'rules';
  batch?: string;
  /** A confirm the palette opens: Review now (review), Approve the rest (rest), Audit now (audit). */
  ask?: 'review' | 'rest' | 'apply' | 'prune' | 'audit';
}

/** The Improvements page's address: its Batches or Reviewer tab, and one batch. */
export function parseImprovementsSearch(raw: Record<string, unknown>): ImprovementsSearch {
  const batch = text(raw.batch, /^ir-[0-9a-f]{8}$/, 11);
  return {
    ...(raw.view === 'batches' || raw.view === 'reviewer' || raw.view === 'rules'
      ? { view: raw.view }
      : {}),
    ...(batch ? { batch } : {}),
    ...(raw.ask === 'review' ||
    raw.ask === 'rest' ||
    raw.ask === 'apply' ||
    raw.ask === 'prune' ||
    raw.ask === 'audit'
      ? { ask: raw.ask }
      : {}),
  };
}
