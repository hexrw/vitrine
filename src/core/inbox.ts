// The Inbox (docs/inbox.md): what happened and is worth knowing, kept as notifications that can be
// read, dismissed and forgotten; nothing waits on them (what waits on the owner is To do).
//
// Vitrine raises its own with raiseNotification; a session's `vitrine notify` and the API's POST
// /api/inbox go through sendNotification, which keeps a sender to the kinds sessions may send,
// scopes its keys to itself and holds it to a rate limit. A raise with a key that is already
// stored folds into that notification (count, latest time, unread again, back from dismissed),
// so a repeated event never floods the Inbox. A muted kind is not stored at all; one of a quiet
// kind, or of a session the owner muted, is stored read, so that it can be found and does not
// count. The hourly sweep removes what was last raised longer ago than `inboxKeepDays`.
//
// Text from a session or from outside is untrusted: it is stored as plain text, one line for the
// title, capped, without control characters, and never rendered as HTML or Markdown. What a
// notification is about is stored as a type and an id the server looked up; its link is built
// here when it is read, never taken from the request. What the owner may do about it is read from
// the state of its matter at the same moment (actsOf), so none is offered once that is settled.
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  INBOX_PAGES,
  INBOX_SEVERITIES,
  inboxKind,
  isInboxPage,
  OWNER_KINDS,
  OWNER_MARKED,
  SENT_KINDS,
  togetherTitle,
} from '../shared/inbox-kinds.ts';
import { pausedItself } from '../shared/routine-check.ts';
import { sessionTitle } from '../shared/session-title.ts';
import { settingOf } from '../shared/settings-registry.ts';
import type {
  InboxAbout,
  InboxAboutType,
  InboxAct,
  InboxMember,
  InboxNotification,
  InboxResponse,
  InboxSend,
  InboxSendResponse,
  InboxSeverity,
  InboxSummary,
  SessionInboxMark,
} from '../shared/types.ts';
import { pendingRestart } from './daemon-restart-store.ts';
import { atomic, type Db, newId } from './db.ts';
import { givenTitleOf } from './given-titles.ts';
import { findRecord, getRecord } from './records.ts';
import { declinedCall, mayAllow } from './refusals.ts';
import * as t from './schema.ts';
import { getSettings, setSettings } from './settings.ts';
import { answered } from './unanswered.ts';

export const DAY_MS = 86_400_000;
/** A title is one line of at most this many characters. */
export const TITLE_MAX = 120;
/** A body is at most this many characters. */
export const BODY_MAX = 1000;
/** A key a sender gives: letters, digits and . _ : - only, at most this long. */
export const KEY_MAX = 80;
/** Raises one session (or everything from outside together) may make in RATE_WINDOW_MS. */
export const RATE_MAX = 10;
export const RATE_WINDOW_MS = 10 * 60_000;
/** Warnings raised this recently are toasts for the pages open now. */
export const TOAST_WINDOW_MS = 5 * 60_000;
/** At most this many notifications are listed at once; the older ones are asked for (`before`). */
export const LIST_MAX = 500;
/** At most this many of a view, a search or the older ones. */
export const PAGE_MAX = 100;

const KEY = /^[\w.:-]+$/;

const pad = (n: number) => String(n).padStart(2, '0');

/** The local day of a time, 2026-12-10, for keys that fold by day. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** A plugin or marketplace name as plugins.ts checks it (kept here so the store loads no more). */
const PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** `<plugin>@<marketplace>`, both valid names; null otherwise (parsePluginId in plugins.ts). */
function parsePluginId(id: string): { name: string; marketplace: string } | null {
  const [name, marketplace, extra] = id.split('@');
  const ok = (n: string | undefined): n is string =>
    n !== undefined && PLUGIN_NAME.test(n) && !n.includes('..');
  return extra === undefined && ok(name) && ok(marketplace) ? { name, marketplace } : null;
}

export class InboxError extends Error {
  constructor(
    message: string,
    /** 400 bad input, 404 nothing such, 429 too many. */
    readonly status: 400 | 404 | 429 = 400,
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------- the text

// Control characters, and the marks that turn text around or hide it (bidirectional overrides
// and isolates, zero-width characters), which a sender could use to make a title read otherwise.
const HIDDEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

const clipTo = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** One line of plain text, at most `max` characters; '' when nothing is left. */
export function oneLine(text: string, max = TITLE_MAX): string {
  return clipTo(text.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim(), max);
}

/** Short plain text: lines kept (at most one empty line in a row), at most BODY_MAX characters. */
export function bodyText(text: string | null | undefined, max = BODY_MAX): string | null {
  if (!text) return null;
  const clean = text
    .replace(/\r\n?/g, '\n')
    .replace(HIDDEN, (c) => (c === '\t' ? ' ' : ''))
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean ? clipTo(clean, max) : null;
}

// -------------------------------------------------------------------- about

/** What a raise says it is about, before the server found it. */
export interface AboutRef {
  type: InboxAboutType;
  id: string;
}

interface Placed {
  aboutType: InboxAboutType | null;
  aboutId: string | null;
  /** The session whose marks it shows on. */
  sessionId: string | null;
}

const sessionRow = (db: Db, id: string) =>
  db
    .select({
      id: t.sessions.id,
      name: t.sessions.name,
      cwd: t.sessions.cwd,
      ticket: t.sessions.ticket,
      projectId: t.sessions.projectId,
    })
    .from(t.sessions)
    .where(eq(t.sessions.id, id))
    .get();

/** A routine's row, which stays once it is deleted. */
const routineRow = (db: Db, id: string) =>
  db
    .select({
      name: t.routines.name,
      state: t.routines.state,
      createdByRef: t.routines.createdByRef,
      pausedAt: t.routines.pausedAt,
      pausedWhy: t.routines.pausedWhy,
    })
    .from(t.routines)
    .where(eq(t.routines.id, id))
    .get();

/** Checks what a raise is about against the store; InboxError when it is not there. */
function place(db: Db, about: AboutRef | null | undefined): Placed {
  if (!about) return { aboutType: null, aboutId: null, sessionId: null };
  const { type, id } = about;
  const found = (sessionId: string | null = null): Placed => ({
    aboutType: type,
    aboutId: id,
    sessionId,
  });
  switch (type) {
    case 'session':
      if (!sessionRow(db, id)) throw new InboxError(`no session ${id}`, 404);
      return found(id);
    case 'project': {
      const p = db
        .select({ id: t.projects.id })
        .from(t.projects)
        .where(eq(t.projects.id, id))
        .get();
      if (!p) throw new InboxError(`no project ${id}`, 404);
      return found();
    }
    case 'setting':
      if (!settingOf(id))
        throw new InboxError(`no setting ${id} (vitrine settings lists them)`, 404);
      return found();
    case 'plugin':
      if (!parsePluginId(id)) throw new InboxError(`not a plugin id: ${id} (NAME@MARKETPLACE)`);
      return found();
    case 'todo': {
      const r = getRecord(db, id);
      if (!r || (r.kind !== 'action' && r.kind !== 'question')) {
        throw new InboxError(`no action item or question ${id}`, 404);
      }
      return found(r.sessionId);
    }
    case 'routine': {
      const r = routineRow(db, id);
      if (!r) throw new InboxError(`no routine ${id}`, 404);
      // A proposal shows on the session that made it, too.
      const by = r.state === 'proposed' ? r.createdByRef : null;
      return found(by && sessionRow(db, by) ? by : null);
    }
    case 'page':
      if (!isInboxPage(id)) {
        throw new InboxError(`no page ${id} (${Object.keys(INBOX_PAGES).join(', ')})`);
      }
      return found();
  }
}

/**
 * A session's title as the pages show it (src/shared/session-title.ts): its ticket and the title
 * given to it, else Claude's, else its folder.
 */
function sessionLabel(
  db: Db,
  s: { id: string; name: string | null; cwd: string | null; ticket: string | null },
) {
  const name = sessionTitle({ ...s, givenTitle: givenTitleOf(db, s.id) });
  const ticket = s.ticket?.trim();
  const titled =
    ticket && !name.toUpperCase().startsWith(ticket.toUpperCase()) ? `${ticket} ${name}` : name;
  return oneLine(titled, 80);
}

/** What a stored notification is about, with its name and link now. */
export function aboutOf(db: Db, type: string | null, id: string | null): InboxAbout | null {
  if (!type || !id) return null;
  switch (type) {
    case 'session': {
      const s = sessionRow(db, id);
      return {
        type,
        id,
        label: s ? sessionLabel(db, s) : id.slice(0, 8),
        path: s ? `/s/${id}` : null,
      };
    }
    case 'project': {
      const p = db
        .select({ name: t.projects.name })
        .from(t.projects)
        .where(eq(t.projects.id, id))
        .get();
      return { type, id, label: p?.name ?? 'A project', path: p ? `/p/${id}` : null };
    }
    case 'setting': {
      const def = settingOf(id);
      return {
        type,
        id,
        label: def?.label ?? id,
        path: def ? `/settings?q=${encodeURIComponent(def.label)}` : '/settings',
      };
    }
    case 'plugin': {
      const parsed = parsePluginId(id);
      return {
        type,
        id,
        label: parsed?.name ?? id,
        path: parsed ? `/skills/plugins/${encodeURIComponent(id)}` : null,
      };
    }
    case 'todo': {
      const r = getRecord(db, id);
      if (!r) return { type, id, label: 'A To do item', path: null };
      return {
        type,
        id,
        label: oneLine(r.text, 80),
        path: r.closedAt === null ? '/todo' : '/todo?view=closed',
      };
    }
    case 'routine': {
      const r = routineRow(db, id);
      // The page lists neither a deleted routine nor a proposal that was declined.
      const listed = r && r.state !== 'deleted' && r.state !== 'dismissed';
      return {
        type,
        id,
        label: r ? oneLine(r.name, 80) : 'A routine',
        path: listed ? `/routines?runs=${encodeURIComponent(id)}` : null,
      };
    }
    case 'page':
      return isInboxPage(id) ? { type, id, ...INBOX_PAGES[id] } : null;
    default:
      return null;
  }
}

/**
 * What a sender's `about` says (InboxSend), read for the session `sessionId` that sends it:
 * session, project, none, todo:REF, setting:KEY, plugin:ID or page:NAME. Absent: the sending
 * session, or nothing from outside a session.
 */
export function parseAbout(
  db: Db,
  text: string | null | undefined,
  sessionId: string | null,
): AboutRef | null {
  const word = text?.trim() ?? '';
  const needsSession = (what: string) => {
    if (!sessionId) throw new InboxError(`about ${what}: only from inside a session`);
    return sessionId;
  };
  if (word === '' || word === 'session') {
    return sessionId ? { type: 'session', id: sessionId } : null;
  }
  if (word === 'none') return null;
  if (word === 'project') {
    const s = sessionRow(db, needsSession('project'));
    if (!s?.projectId) throw new InboxError('about project: this session has no project yet');
    return { type: 'project', id: s.projectId };
  }
  const at = word.indexOf(':');
  const type = at > 0 ? word.slice(0, at) : '';
  const rest = at > 0 ? word.slice(at + 1).trim() : '';
  if (!rest || rest.length > 200) throw new InboxError(ABOUT_HELP);
  switch (type) {
    case 'todo': {
      // a1, q1: the session's action items and questions by their short names (card.ts).
      const short = /^([aq])(\d{1,6})$/.exec(rest.toLowerCase());
      if (short) {
        const kind = short[1] === 'a' ? 'action' : 'question';
        const r = findRecord(db, needsSession('todo:REF'), kind, Number(short[2]));
        if (!r) throw new InboxError(`no ${rest} in this session`, 404);
        return { type: 'todo', id: r.id };
      }
      if (!/^[\w-]{8,64}$/.test(rest)) throw new InboxError(`about todo: a1, q1 or a record id`);
      return { type: 'todo', id: rest };
    }
    case 'setting':
    case 'plugin':
    case 'page':
      return { type, id: rest };
    default:
      throw new InboxError(ABOUT_HELP);
  }
}

const ABOUT_HELP =
  'about: session, project, none, todo:REF, setting:KEY, plugin:NAME@MARKETPLACE or page:NAME';

// -------------------------------------------------------------------- raise

/** A notification as Vitrine raises it. */
export interface NotificationInput {
  kind: string;
  title: string;
  body?: string | null;
  /** Default: the kind's. */
  severity?: InboxSeverity;
  about?: AboutRef | null;
  /** Folds repeats: one notification per key. Vitrine's own keys start with their kind. */
  key?: string | null;
}

export interface RaiseOptions {
  now?: number;
  /** When a notification with this key is stored (even dismissed), change nothing. */
  once?: boolean;
  /** What the stored one is about moved on, as from asked to done: it is not counted once more. */
  goesOn?: boolean;
  /** Who raises it; Vitrine when absent. */
  from?: { by: 'session'; sessionId: string } | { by: 'outside' };
}

export interface RaiseResult {
  /** kept: `once`, and one with the key was there already. */
  outcome: 'added' | 'folded' | 'muted' | 'kept';
  /** The notification's id; null when muted. */
  id: string | null;
  /** The session it is about, to tell its pages. */
  sessionId: string | null;
}

/**
 * Whether one arrives read, so that it is kept and does not count: the owner keeps its kind quiet
 * (`inboxQuiet`), or muted a session it is about or from (`inboxMutedSessions`). A warning never
 * does, nor what only the owner clears.
 */
function arrivesRead(
  db: Db,
  kind: string,
  severity: InboxSeverity,
  sessions: readonly (string | null)[],
): boolean {
  if (severity === 'warning' || OWNER_KINDS.includes(kind)) return false;
  const { inboxQuiet = [], inboxMutedSessions = [] } = getSettings(db);
  return (
    inboxQuiet.includes(kind) ||
    sessions.some((id) => id !== null && inboxMutedSessions.includes(id))
  );
}

/** Whether the owner muted the kind; one only the owner clears never is. */
export function isMuted(db: Db, kind: string): boolean {
  if (OWNER_KINDS.includes(kind)) return false;
  return (getSettings(db).inboxMuted ?? []).includes(kind);
}

// ------------------------------------------------------------------ many at once

/** What a notice that stands for several names at most, a line each; the rest are counted. */
const TOGETHER_NAMED = 8;
/** Kinds that always stand alone: each is something the owner must see by itself. */
const ALONE: ReadonlySet<string> = new Set([...OWNER_KINDS, 'remote-device', 'vault']);

interface Together {
  key: string;
  until: number;
  /** The first notice of each kind raised in it. */
  first: Map<string, string>;
}
const windows = new WeakMap<Db, Together>();

/**
 * Until `until`, what Vitrine raises of one kind is one notice with a count and their titles, from
 * the second on: a server that starts and finds many things to tell adds at most one per kind.
 * Each is still stored under its own key, dismissed, so what is raised once stays told.
 */
export function foldTogether(db: Db, key: string, until: number): void {
  windows.set(db, { key, until, first: new Map() });
}

/** The same for what `raise` raises, now; later raises under `key` join a notice it made. */
export function raiseTogether<T>(db: Db, key: string, now: number, raise: () => T): T {
  const outer = windows.get(db);
  foldTogether(db, key, now);
  try {
    return raise();
  } finally {
    if (outer) windows.set(db, outer);
    else windows.delete(db);
  }
}

/** The page a notification's subject is on, for a notice about several of them. */
function pageOf(row: Pick<Row, 'aboutType' | 'aboutId'>): string | null {
  switch (row.aboutType) {
    case 'page':
      return row.aboutId;
    case 'session':
      return 'sessions';
    case 'plugin':
      return 'plugins';
    case 'project':
      return 'projects';
    case 'setting':
      return 'settings';
    case 'todo':
      return 'todo';
    case 'routine':
      return 'routines';
    default:
      return null;
  }
}

/** The key of the notice several fold into; no other key starts so. */
const TOGETHER_KEY = 'together:';

/** The titles on its body's lines, without the line that counts the rest. */
const titlesIn = (body: string): string[] =>
  body.split('\n').filter((line) => !/^and \d+ more$/.test(line));

/** One more title on the body's lines, the last of which counts what is not named. */
function withTitle(body: string, title: string, n: number): string {
  const lines = titlesIn(body);
  if (lines.length < TOGETHER_NAMED) lines.push(title);
  return [...lines, ...(n > lines.length ? [`and ${n - lines.length} more`] : [])].join('\n');
}

/** Folds the notice just added into the one of its kind, inside a window; null when it stands alone. */
function gather(db: Db, id: string, kind: string, now: number): RaiseResult | null {
  const open = windows.get(db);
  if (!open || now > open.until || ALONE.has(kind)) return null;
  const row = (where: SQL) => db.select().from(t.notifications).where(where).get();
  const added = row(eq(t.notifications.id, id));
  if (!added) return null;
  const key = `${TOGETHER_KEY}${open.key}:${kind}`;
  const group = row(eq(t.notifications.key, key));
  const firstId = open.first.get(kind);
  const first = group ?? (firstId ? row(eq(t.notifications.id, firstId)) : undefined);
  if (!group && (!first || first.dismissedAt !== null)) {
    open.first.set(kind, id);
    return null;
  }
  if (!first) return null;
  const count = group ? group.count + 1 : 2;
  const same = first.aboutType === added.aboutType && first.aboutId === added.aboutId;
  const page = pageOf(first) === pageOf(added) ? pageOf(first) : null;
  const louder =
    INBOX_SEVERITIES.indexOf(added.severity as InboxSeverity) >
    INBOX_SEVERITIES.indexOf(first.severity as InboxSeverity);
  const fields = {
    kind,
    title: oneLine(togetherTitle(kind, count)),
    body: bodyText(withTitle((group ? group.body : first.title) ?? '', added.title, count)),
    severity: louder ? added.severity : first.severity,
    aboutType: same ? first.aboutType : page ? 'page' : null,
    aboutId: same ? first.aboutId : page,
    sessionId: same ? first.sessionId : null,
    raisedBy: 'vitrine',
    count,
    latestAt: now,
    // One that arrived read leaves the marks as they are.
    readAt: added.readAt === null ? null : first.readAt,
    dismissedAt: added.readAt === null ? null : (group?.dismissedAt ?? null),
  };
  const groupId = group?.id ?? newId();
  if (group) {
    db.update(t.notifications).set(fields).where(eq(t.notifications.id, group.id)).run();
  } else {
    db.insert(t.notifications)
      .values({ id: groupId, ...fields, key, createdAt: first.createdAt })
      .run();
  }
  db.update(t.notifications)
    .set({ readAt: now, dismissedAt: now })
    .where(inArray(t.notifications.id, group ? [id] : [first.id, id]))
    .run();
  return { outcome: 'folded', id: groupId, sessionId: fields.sessionId };
}

/**
 * Raises a notification: the one function every part of Vitrine uses. A muted kind stores
 * nothing; a quiet one arrives read; a key already stored folds into that notification. Throws InboxError when what it is
 * about is not in the store or the title is empty.
 */
export function raiseNotification(
  db: Db,
  input: NotificationInput,
  options: RaiseOptions = {},
): RaiseResult {
  const now = options.now ?? Date.now();
  const title = oneLine(input.title);
  if (!title) throw new InboxError('title: some text, one line');
  const info = inboxKind(input.kind);
  const severity = input.severity ?? info?.severity ?? 'info';
  if (!INBOX_SEVERITIES.includes(severity)) {
    throw new InboxError(`severity: ${INBOX_SEVERITIES.join(', ')}`);
  }
  const placed = place(db, input.about);
  if (isMuted(db, input.kind)) return { outcome: 'muted', id: null, sessionId: placed.sessionId };
  const from = options.from ?? null;
  const fromSessionId = from?.by === 'session' ? from.sessionId : null;
  const read = arrivesRead(db, input.kind, severity, [placed.sessionId, fromSessionId]);
  const fields = {
    kind: input.kind,
    title,
    body: bodyText(input.body),
    severity,
    ...placed,
    raisedBy: from?.by ?? 'vitrine',
    fromSessionId,
  };
  return atomic(db, (): RaiseResult => {
    const key = input.key ?? null;
    const old = key
      ? db
          .select({ id: t.notifications.id, sessionId: t.notifications.sessionId })
          .from(t.notifications)
          .where(eq(t.notifications.key, key))
          .get()
      : undefined;
    if (old && options.once) return { outcome: 'kept', id: old.id, sessionId: old.sessionId };
    if (old) {
      db.update(t.notifications)
        .set({
          ...fields,
          ...(options.goesOn ? {} : { count: sql`${t.notifications.count} + 1` }),
          latestAt: now,
          // One that arrives read leaves the marks as they are: read or dismissed, it stays so.
          ...(read ? {} : { readAt: null, dismissedAt: null }),
        })
        .where(eq(t.notifications.id, old.id))
        .run();
      return { outcome: 'folded', id: old.id, sessionId: placed.sessionId };
    }
    const id = newId();
    db.insert(t.notifications)
      .values({
        id,
        ...fields,
        key,
        count: 1,
        createdAt: now,
        latestAt: now,
        readAt: read ? now : null,
      })
      .run();
    const folded = fields.raisedBy === 'vitrine' ? gather(db, id, input.kind, now) : null;
    return folded ?? { outcome: 'added', id, sessionId: placed.sessionId };
  });
}

/** Other words for a stored notice whose matter moved on: read or not, it stays as it was. */
export function rewordNotification(
  db: Db,
  key: string,
  words: { title?: string; body?: string },
): void {
  const { title, body } = words;
  db.update(t.notifications)
    .set({
      ...(title === undefined ? {} : { title: oneLine(title) }),
      ...(body === undefined ? {} : { body: bodyText(body) }),
    })
    .where(eq(t.notifications.key, key))
    .run();
}

/** Raises one, and tells the pages of its session; errors are logged, never thrown. */
export function raiseQuietly(
  db: Db,
  input: NotificationInput,
  options: RaiseOptions = {},
  notify?: (sessions?: readonly string[]) => void,
): RaiseResult | null {
  try {
    const result = raiseNotification(db, input, options);
    if (result.outcome === 'added' || result.outcome === 'folded') {
      notify?.(result.sessionId ? [result.sessionId] : undefined);
    }
    return result;
  } catch (error) {
    console.error('vitrine: a notification could not be raised:', error);
    return null;
  }
}

// ---------------------------------------------------- sent by a session or from outside

/** Raises this source may still make now (the limit less those of the last window). */
function rateLeft(db: Db, source: string, now: number): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(t.notificationRaises)
    .where(
      and(
        eq(t.notificationRaises.source, source),
        gte(t.notificationRaises.at, now - RATE_WINDOW_MS),
      ),
    )
    .get();
  return RATE_MAX - (row?.n ?? 0);
}

/**
 * A notification a session (`sessionId`) or something outside one (null) sends: the command
 * `vitrine notify` and POST /api/inbox. Only the kinds sessions send; keys scoped to the sender,
 * so it can fold only into its own; RATE_MAX raises per sender in RATE_WINDOW_MS (folds count).
 */
export function sendNotification(
  db: Db,
  sent: InboxSend,
  sessionId: string | null,
  now = Date.now(),
): InboxSendResponse {
  if (typeof sent.title !== 'string' || !oneLine(sent.title)) {
    throw new InboxError('title: some text, one line');
  }
  if (sent.body !== undefined && sent.body !== null && typeof sent.body !== 'string') {
    throw new InboxError('body: text');
  }
  const kind = sent.kind ?? 'note';
  if (!SENT_KINDS.includes(kind)) throw new InboxError(`kind: ${SENT_KINDS.join(', ')}`);
  const severity = sent.severity;
  if (severity !== undefined && !INBOX_SEVERITIES.includes(severity)) {
    throw new InboxError(`severity: ${INBOX_SEVERITIES.join(', ')}`);
  }
  const key = sent.key ?? null;
  if (key !== null && (typeof key !== 'string' || key.length > KEY_MAX || !KEY.test(key))) {
    throw new InboxError(`key: letters, digits and . _ : - only, at most ${KEY_MAX}`);
  }
  if (sessionId !== null && !sessionRow(db, sessionId)) {
    throw new InboxError(`no session ${sessionId}`, 404);
  }
  const about = parseAbout(db, sent.about, sessionId);
  const source = sessionId ?? 'outside';
  return atomic(db, (): InboxSendResponse => {
    if (rateLeft(db, source, now) <= 0) {
      throw new InboxError(
        `too many notifications: at most ${RATE_MAX} in ${RATE_WINDOW_MS / 60_000} minutes from ${sessionId ? 'one session' : 'outside a session'}`,
        429,
      );
    }
    db.insert(t.notificationRaises).values({ source, at: now }).run();
    const result = raiseNotification(
      db,
      {
        kind,
        title: sent.title,
        body: sent.body ?? null,
        severity,
        about,
        key: key === null ? null : sessionId ? `s:${sessionId}:${key}` : `o:${key}`,
      },
      {
        now,
        from: sessionId ? { by: 'session', sessionId } : { by: 'outside' },
      },
    );
    const notification = result.id ? getNotification(db, result.id) : null;
    return {
      outcome: result.outcome === 'kept' ? 'folded' : result.outcome,
      notification,
    };
  });
}

// --------------------------------------------------------------------- acts

type Row = typeof t.notifications.$inferSelect;

const entryRow = (db: Db, id: string) =>
  db
    .select({
      state: t.schedules.state,
      action: t.schedules.action,
      targetId: t.schedules.targetId,
    })
    .from(t.schedules)
    .where(eq(t.schedules.id, id))
    .get();

const runRow = (db: Db, id: string) =>
  db
    .select({ routineId: t.routineRuns.routineId, outcome: t.routineRuns.outcome })
    .from(t.routineRuns)
    .where(eq(t.routineRuns.id, id))
    .get();

/**
 * The routine whose run of this entry was missed, while that is still its newest run. A time the
 * owner skipped ahead is kept as a run too, and is none until it comes.
 */
function missedStill(db: Db, entryId: string, now: number): string | null {
  const missed = db
    .select({ id: t.routineRuns.id, routineId: t.routineRuns.routineId })
    .from(t.routineRuns)
    .where(and(eq(t.routineRuns.scheduleId, entryId), eq(t.routineRuns.outcome, 'missed')))
    .get();
  if (!missed) return null;
  const newest = db
    .select({ id: t.routineRuns.id })
    .from(t.routineRuns)
    .where(
      and(
        eq(t.routineRuns.routineId, missed.routineId),
        or(ne(t.routineRuns.outcome, 'skipped'), lte(t.routineRuns.dueAt, now)),
      ),
    )
    .orderBy(desc(t.routineRuns.dueAt), desc(t.routineRuns.id))
    .limit(1)
    .get();
  const state = routineRow(db, missed.routineId)?.state;
  const runs = state === 'active' || state === 'paused';
  return runs && newest?.id === missed.id ? missed.routineId : null;
}

/**
 * What the owner can do about a notification as things stand now, the main one first; empty once
 * its matter is settled, undefined for a kind with nothing to do and for one that stands for
 * several (each has its own). The run, the entry or the routine is read from its key, which only
 * Vitrine writes for these kinds.
 */
export function actsOf(
  db: Db,
  row: Pick<Row, 'kind' | 'key'>,
  now = Date.now(),
): InboxAct[] | undefined {
  const key = row.key ?? '';
  if (key.startsWith(TOGETHER_KEY)) return undefined;
  const id = key.slice(key.indexOf(':') + 1);
  const only = (act: InboxAct['act'], of: string | null | undefined): InboxAct[] =>
    of ? [{ act, id: of }] : [];
  switch (row.kind) {
    case 'routine-missed':
      return only('run', missedStill(db, id, now));
    case 'routine-failed': {
      const of = runRow(db, id)?.routineId;
      return only('run', of && routineRow(db, of)?.state === 'active' ? of : null);
    }
    case 'routine-paused': {
      // `<routine>:<when>`: one that was resumed and paused itself again has a newer notice.
      const [of = '', at] = id.split(':');
      const r = routineRow(db, of);
      const still = r?.state === 'paused' && pausedItself(r.pausedWhy) && r.pausedAt === Number(at);
      return only('resume', still ? of : null);
    }
    case 'routine-proposed':
      return routineRow(db, id)?.state === 'proposed'
        ? [
            { act: 'accept', id },
            { act: 'decline', id },
          ]
        : [];
    case 'wake-held': {
      const e = entryRow(db, id);
      return only('wake', e?.state === 'held' && e.action === 'wake' && e.targetId ? id : null);
    }
    case 'plan-held': {
      // A routine's has its Run now on its page.
      const e = entryRow(db, id);
      const open = e?.state === 'active' || e?.state === 'queued' || e?.state === 'held';
      return only('wake', open && e.action === 'wake' && e.targetId ? id : null);
    }
    case 'after-sleep': {
      const held = db
        .select({ id: t.schedules.id })
        .from(t.schedules)
        .where(
          and(
            eq(t.schedules.kind, 'after-sleep'),
            eq(t.schedules.targetId, id),
            eq(t.schedules.state, 'held'),
          ),
        )
        .orderBy(desc(t.schedules.createdAt))
        .limit(1)
        .get();
      return only('carryOn', held?.id);
    }
    case 'auto-declined': {
      // `<session>:<call>`: the newest decline of that call, until the owner allows it. None when
      // the notice does not show all of the call: that one is answered on the session's card.
      const [of = '', call = ''] = id.split(':');
      const declined = declinedCall(db, of, call);
      return declined && !mayAllow(declined) ? undefined : only('allow', declined?.id);
    }
    case 'team-made': {
      // Undo: the team ends, its sessions stay (docs/teams.md).
      const team = db
        .select({ ended: t.teams.dissolvedAt })
        .from(t.teams)
        .where(eq(t.teams.id, id))
        .get();
      return only('endTeam', team && team.ended === null ? id : null);
    }
    case 'daemon-restart': {
      // Cancel while it waits; what the notice says after that is how it ended.
      const waits = pendingRestart(db);
      return waits?.id === id && waits.goingAt === undefined
        ? [{ act: 'cancelRestart', id }]
        : undefined;
    }
    default:
      return undefined;
  }
}

// --------------------------------------------------------------------- read

/** The notices folded into one that stands for several, kept dismissed: by their kind and time. */
const foldedInto = (db: Db, row: Row): Row[] =>
  db
    .select()
    .from(t.notifications)
    .where(
      and(
        eq(t.notifications.kind, row.kind),
        eq(t.notifications.raisedBy, 'vitrine'),
        ne(t.notifications.id, row.id),
        isNotNull(t.notifications.dismissedAt),
        gte(t.notifications.createdAt, row.createdAt),
        lte(t.notifications.createdAt, row.latestAt),
      ),
    )
    .orderBy(asc(t.notifications.createdAt))
    .all()
    .filter((f) => !f.key?.startsWith(TOGETHER_KEY));

/**
 * What a folded notice names, each with its own page, however different those are: the notices
 * folded into it are kept, dismissed, so they are found by their kind, their time and their title.
 * One no longer stored keeps its title and has no page.
 */
function membersOf(db: Db, row: Row): InboxMember[] | undefined {
  if (!row.key?.startsWith(TOGETHER_KEY) || !row.body) return undefined;
  const titles = titlesIn(row.body);
  const folded = foldedInto(db, row);
  return titles.map((title) => {
    // Two of one title are two lines: each takes its own.
    const at = folded.findIndex((f) => f.title === title);
    const own = at < 0 ? undefined : folded.splice(at, 1)[0];
    return { title, path: own ? (aboutOf(db, own.aboutType, own.aboutId)?.path ?? null) : null };
  });
}

function toNotification(db: Db, row: Row): InboxNotification {
  const members = membersOf(db, row);
  const acts = actsOf(db, row);
  const from = row.raisedBy === 'session' || row.raisedBy === 'outside' ? row.raisedBy : 'vitrine';
  const sender = row.fromSessionId ? sessionRow(db, row.fromSessionId) : undefined;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    severity: INBOX_SEVERITIES.find((s) => s === row.severity) ?? 'info',
    about: aboutOf(db, row.aboutType, row.aboutId),
    sessionId: row.sessionId,
    from,
    fromSession: sender ? { id: sender.id, label: sessionLabel(db, sender) } : null,
    count: row.count,
    createdAt: row.createdAt,
    latestAt: row.latestAt,
    readAt: row.readAt,
    ...(row.dismissedAt === null ? {} : { dismissedAt: row.dismissedAt }),
    ...(members ? { members } : {}),
    ...(acts ? { acts } : {}),
  };
}

export function getNotification(db: Db, id: string): InboxNotification | null {
  const row = db.select().from(t.notifications).where(eq(t.notifications.id, id)).get();
  return row ? toNotification(db, row) : null;
}

/** What a list is asked for beyond the Inbox as it stands (GET /api/inbox). */
export interface InboxFind {
  /** unread or dismissed ones only; all: those not dismissed, which is what no view gives too. */
  view?: InboxView;
  /** Words, each in the title, the body or a session's title, any case; without a view, over dismissed ones too. */
  q?: string;
  /** Only those last raised before this moment: the time of the last one listed. */
  before?: number;
}
export const INBOX_VIEWS = ['unread', 'all', 'dismissed'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

/**
 * One folded into a notice that stands for several, which names it: kept dismissed so that it stays
 * told, and nobody dismissed it. Named by its table, as the query of one table names no column so.
 */
const foldedAway = sql`exists (
  select 1 from notifications g
  where g.key like ${`${TOGETHER_KEY}%`} and g.kind = notifications.kind
    and notifications.raised_by = 'vitrine'
    and coalesce(notifications.key, '') not like ${`${TOGETHER_KEY}%`}
    and notifications.created_at between g.created_at and g.latest_at
    and notifications.dismissed_at <= g.latest_at
)`;

/** Those of `rows` with every word in a title, the body, or the title of a session of theirs. */
function matching(db: Db, rows: Row[], q: string): Row[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const labels = new Map<string, string>();
  const labelOf = (id: string | null): string => {
    if (!id) return '';
    let label = labels.get(id);
    if (label === undefined) {
      const s = sessionRow(db, id);
      label = s ? sessionLabel(db, s).toLowerCase() : '';
      labels.set(id, label);
    }
    return label;
  };
  return rows.filter((r) => {
    const own = `${r.title}\n${r.body ?? ''}`.toLowerCase();
    return words.every(
      (w) =>
        own.includes(w) || labelOf(r.sessionId).includes(w) || labelOf(r.fromSessionId).includes(w),
    );
  });
}

/**
 * What the Inbox lists, newest first: every notification not dismissed (one session's:
 * `sessionId`), or what `find` asks for. Cut at LIST_MAX, or at PAGE_MAX when asked for a view,
 * words or older ones, but never between two of one moment: the last one's time is where the next
 * page begins, with no gap and none twice.
 */
export function listInbox(
  db: Db,
  sessionId?: string | null,
  now = Date.now(),
  find: InboxFind = {},
): InboxResponse {
  const { view, q, before } = find;
  const max = view || q || before !== undefined ? PAGE_MAX : LIST_MAX;
  const dismissed = isNotNull(t.notifications.dismissedAt);
  const which =
    view === 'dismissed'
      ? and(dismissed, q ? undefined : sql`not ${foldedAway}`)
      : view === 'unread'
        ? unreadShown
        : q && !view
          ? undefined
          : isNull(t.notifications.dismissedAt);
  const where = and(
    which,
    sessionId ? eq(t.notifications.sessionId, sessionId) : undefined,
    before === undefined ? undefined : lt(t.notifications.latestAt, before),
  );
  const newest = [desc(t.notifications.latestAt), desc(t.notifications.id)];
  const read = (more?: SQL) =>
    db
      .select()
      .from(t.notifications)
      .where(and(where, more))
      .orderBy(...newest);
  let rows: Row[];
  let more: boolean;
  if (q) {
    const found = matching(db, read().all(), q);
    const last = found[max - 1]?.latestAt;
    rows = last === undefined ? found : found.filter((r) => r.latestAt >= last);
    more = rows.length < found.length;
  } else {
    const last = db
      .select({ at: t.notifications.latestAt })
      .from(t.notifications)
      .where(where)
      .orderBy(...newest)
      .limit(1)
      .offset(max - 1)
      .get()?.at;
    rows = read(last === undefined ? undefined : gte(t.notifications.latestAt, last)).all();
    more =
      last !== undefined && read(lt(t.notifications.latestAt, last)).limit(1).get() !== undefined;
  }
  const notifications = rows.map((row) => toNotification(db, row));
  // A dismissed one is still kept: then the list is tidied, not new.
  const kept =
    rows.length > 0 || db.select({ id: t.notifications.id }).from(t.notifications).limit(1).get();
  return {
    notifications,
    unread: notifications.filter((n) => n.readAt === null).length,
    now,
    ...(kept ? {} : { nothingYet: true }),
    ...(more ? { more } : {}),
  };
}

const unreadShown = and(isNull(t.notifications.readAt), isNull(t.notifications.dismissedAt));

/** The sidebar's count and the new warnings to toast, for the board's answer. */
export function inboxSummary(db: Db, now = Date.now()): InboxSummary {
  const unread =
    db.select({ n: sql<number>`count(*)` }).from(t.notifications).where(unreadShown).get()?.n ?? 0;
  const recent = db
    .select()
    .from(t.notifications)
    .where(
      and(
        unreadShown,
        eq(t.notifications.severity, 'warning'),
        gte(t.notifications.latestAt, now - TOAST_WINDOW_MS),
      ),
    )
    .orderBy(desc(t.notifications.latestAt))
    .limit(5)
    .all()
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      latestAt: row.latestAt,
      sessionId: row.sessionId,
      path: aboutOf(db, row.aboutType, row.aboutId)?.path ?? null,
    }));
  return { unread, recent };
}

/** Each session's unread notifications (the dot on its row and card), for these sessions or all. */
export function sessionInboxMarks(
  db: Db,
  ids?: readonly string[] | null,
): Map<string, SessionInboxMark> {
  const rows = db
    .select({
      sessionId: t.notifications.sessionId,
      n: sql<number>`count(*)`,
      warnings: sql<number>`sum(${t.notifications.severity} = 'warning')`,
    })
    .from(t.notifications)
    .where(
      and(
        unreadShown,
        isNotNull(t.notifications.sessionId),
        ids ? inArray(t.notifications.sessionId, [...ids]) : undefined,
      ),
    )
    .groupBy(t.notifications.sessionId)
    .all();
  const out = new Map<string, SessionInboxMark>();
  for (const r of rows) {
    if (r.sessionId) out.set(r.sessionId, { unread: r.n, warning: (r.warnings ?? 0) > 0 });
  }
  return out;
}

// ------------------------------------------------------------- the owner's changes

const sessionsOf = (db: Db, ids: readonly string[]): string[] =>
  ids.length === 0
    ? []
    : [
        ...new Set(
          db
            .select({ sessionId: t.notifications.sessionId })
            .from(t.notifications)
            .where(inArray(t.notifications.id, [...ids]))
            .all()
            .flatMap((r) => (r.sessionId ? [r.sessionId] : [])),
        ),
      ];

export interface InboxChange {
  changed: number;
  /** The sessions they were about, to tell their pages. */
  sessions: string[];
}

/**
 * Whether the owner marks these: on the Inbox page of this Mac (true), elsewhere (a paired device,
 * their own shell), or an agent or a session does (false).
 */
export type ByOwner = boolean | 'elsewhere';

/** The kinds a mark leaves alone (InboxKindInfo.ownerOnly, ownerMarks), by who makes it. */
export const keptFrom = (byOwner: ByOwner): readonly string[] =>
  byOwner === true ? [] : byOwner === 'elsewhere' ? OWNER_KINDS : OWNER_MARKED;

const markable = (byOwner: ByOwner) =>
  byOwner === true ? undefined : notInArray(t.notifications.kind, [...keptFrom(byOwner)]);

/** Whether any of these is of one of `kinds`: those only the owner clears, unless given. */
export function anyOwnerOnly(
  db: Db,
  ids: readonly string[],
  kinds: readonly string[] = OWNER_MARKED,
): boolean {
  return (
    ids.length > 0 &&
    db
      .select({ id: t.notifications.id })
      .from(t.notifications)
      .where(and(inArray(t.notifications.id, [...ids]), inArray(t.notifications.kind, [...kinds])))
      .get() !== undefined
  );
}

/** Marks these read (or unread again). `byOwner`: what the kinds only the owner clears take. */
export function markRead(
  db: Db,
  ids: readonly string[],
  read: boolean,
  now = Date.now(),
  byOwner: ByOwner = false,
): InboxChange {
  if (ids.length === 0) return { changed: 0, sessions: [] };
  return atomic(db, () => {
    const changed = db
      .update(t.notifications)
      .set({ readAt: read ? now : null })
      .where(
        and(
          inArray(t.notifications.id, [...ids]),
          markable(byOwner),
          read ? isNull(t.notifications.readAt) : isNotNull(t.notifications.readAt),
        ),
      )
      .returning({ id: t.notifications.id })
      .all().length;
    return { changed, sessions: sessionsOf(db, ids) };
  });
}

/**
 * Dismisses these, or (`ids` null) every read one; a dismissed one is read too. `byOwner`: what the
 * kinds only the owner clears take.
 */
export function dismiss(
  db: Db,
  ids: readonly string[] | null,
  now = Date.now(),
  byOwner: ByOwner = false,
): InboxChange {
  return atomic(db, () => {
    const which =
      ids === null
        ? and(isNotNull(t.notifications.readAt), isNull(t.notifications.dismissedAt))
        : and(inArray(t.notifications.id, [...ids]), isNull(t.notifications.dismissedAt));
    const chosen = db
      .select({ id: t.notifications.id })
      .from(t.notifications)
      .where(and(which, markable(byOwner)))
      .all()
      .map((r) => r.id);
    if (chosen.length === 0) return { changed: 0, sessions: [] };
    const sessions = sessionsOf(db, chosen);
    db.update(t.notifications)
      .set({ dismissedAt: now, readAt: sql`coalesce(${t.notifications.readAt}, ${now})` })
      .where(inArray(t.notifications.id, chosen))
      .run();
    return { changed: chosen.length, sessions };
  });
}

// ------------------------------------------------------------- settled by itself

/** The kinds whose matter ends elsewhere, so that their notice needs no reading then. */
const SETTLES: readonly string[] = [
  'reminder-due',
  'routine-proposed',
  'routine-paused',
  'routine-missed',
  'routine-waiting',
  'wake-held',
  'after-sleep',
  'plan-held',
  'plugin-update',
  'unanswered',
  // About a session, over once that was looked at.
  'done',
  'note',
  'resumed',
  'work-finished',
];

/** When the owner last looked at a session, on its page or where Vitrine runs it; 0 for never. */
export function lookedAt(db: Db, sessionId: string): number {
  const viewed = db
    .select({ at: t.sessions.viewedAt })
    .from(t.sessions)
    .where(eq(t.sessions.id, sessionId))
    .get();
  const seen = db
    .select({ at: sql<number | null>`max(${t.readMarks.seenAt})` })
    .from(t.readMarks)
    .innerJoin(t.hostedSessions, eq(t.hostedSessions.id, t.readMarks.hostedId))
    .where(eq(t.hostedSessions.claudeSessionId, sessionId))
    .get();
  return Math.max(viewed?.at ?? 0, seen?.at ?? 0);
}

/** Whether what a notification tells of is over. `behind`: the plugins with an update now. */
function isSettled(db: Db, row: Row, behind: () => ReadonlySet<string>, now: number): boolean {
  const key = row.key ?? '';
  if (key.startsWith(TOGETHER_KEY)) {
    const folded = foldedInto(db, row);
    return folded.length >= row.count && folded.every((f) => isSettled(db, f, behind, now));
  }
  const id = key.slice(key.indexOf(':') + 1);
  switch (row.kind) {
    case 'reminder-due':
    case 'wake-held':
      return entryRow(db, id)?.state !== 'held';
    case 'plan-held': {
      // Of a long-living session (src/server/long/keeper.ts): it waits for something else, or goes on.
      if (id.startsWith('long:')) {
        const memory = db
          .select({ state: t.longMemories.state, why: t.longMemories.stoppedWhy })
          .from(t.longMemories)
          .where(eq(t.longMemories.id, id.split(':')[1] ?? ''))
          .get();
        return memory?.state !== 'waiting' || memory.why !== 'plan-share';
      }
      // It ran, or was cancelled: it waits no longer.
      const state = entryRow(db, id)?.state;
      return state !== 'active' && state !== 'queued' && state !== 'held';
    }
    case 'routine-proposed':
    case 'routine-paused':
    case 'routine-missed':
    case 'after-sleep':
      return actsOf(db, row, now)?.length === 0;
    case 'routine-waiting':
      return runRow(db, id)?.outcome !== 'waiting';
    case 'unanswered':
      return answered(db, id);
    case 'plugin-update':
      return row.aboutId !== null && !behind().has(row.aboutId);
    default:
      return (
        row.aboutType === 'session' &&
        row.aboutId !== null &&
        lookedAt(db, row.aboutId) > row.latestAt
      );
  }
}

/**
 * Marks read the unread notifications whose matter is over: a reminder done, a routine resumed, a
 * session opened since. Never dismisses one, and leaves warnings and the kinds only the owner
 * marks. `behind` is asked only when an unread plugin update is there. Nothing settled writes
 * nothing.
 */
export function settleInbox(
  db: Db,
  now = Date.now(),
  behind: (() => ReadonlySet<string>) | null = null,
): InboxChange {
  const kinds = behind ? SETTLES : SETTLES.filter((k) => k !== 'plugin-update');
  const over = db
    .select()
    .from(t.notifications)
    .where(
      and(
        unreadShown,
        inArray(t.notifications.kind, [...kinds]),
        ne(t.notifications.severity, 'warning'),
      ),
    )
    .all()
    .filter((row) => isSettled(db, row, behind ?? (() => new Set()), now))
    .map((row) => row.id);
  return markRead(db, over, true, now);
}

// --------------------------------------------------------------------- sweep

/** Nor do they stay among those whose prompts wait however long (`declineExcept`, hosted ids). */
function forgetLeftWaiting(db: Db): void {
  const left = getSettings(db).declineExcept ?? [];
  if (left.length === 0) return;
  const there = db
    .select({ id: t.hostedSessions.id })
    .from(t.hostedSessions)
    .where(inArray(t.hostedSessions.id, left))
    .all()
    .map((r) => r.id);
  if (there.length < left.length) {
    setSettings(db, { declineExcept: left.filter((id) => there.includes(id)) });
  }
}

/** Sessions the store no longer has leave the muted ones: nothing can be raised about them. */
function forgetMutedSessions(db: Db): void {
  const muted = getSettings(db).inboxMutedSessions ?? [];
  if (muted.length === 0) return;
  const there = new Set(
    db
      .select({ id: t.sessions.id })
      .from(t.sessions)
      .where(inArray(t.sessions.id, muted))
      .all()
      .map((r) => r.id),
  );
  if (there.size < muted.length) {
    setSettings(db, { inboxMutedSessions: muted.filter((id) => there.has(id)) });
  }
}

/**
 * Removes what was last raised longer ago than `inboxKeepDays`, raises past the rate window and
 * muted sessions that are gone.
 */
export function sweepInbox(db: Db, now = Date.now()): number {
  const days = getSettings(db).inboxKeepDays ?? 30;
  return atomic(db, () => {
    forgetMutedSessions(db);
    forgetLeftWaiting(db);
    db.delete(t.notificationRaises)
      .where(lt(t.notificationRaises.at, now - RATE_WINDOW_MS))
      .run();
    return db
      .delete(t.notifications)
      .where(lt(t.notifications.latestAt, now - days * DAY_MS))
      .returning({ id: t.notifications.id })
      .all().length;
  });
}

/** A notification's marks, as the helper records them for its Undo. */
export interface InboxMarks {
  id: string;
  readAt: number | null;
  dismissedAt: number | null;
}

export function marksOf(db: Db, ids: readonly string[]): InboxMarks[] {
  if (ids.length === 0) return [];
  return db
    .select({
      id: t.notifications.id,
      readAt: t.notifications.readAt,
      dismissedAt: t.notifications.dismissedAt,
    })
    .from(t.notifications)
    .where(inArray(t.notifications.id, [...ids]))
    .all();
}

/** Puts marks back as they were (the helper's Undo); those of notifications gone stay gone. */
export function restoreMarks(
  db: Db,
  marks: readonly InboxMarks[],
  byOwner: ByOwner = false,
): InboxChange {
  return atomic(db, () => {
    let changed = 0;
    for (const m of marks) {
      changed += db
        .update(t.notifications)
        .set({ readAt: m.readAt, dismissedAt: m.dismissedAt })
        .where(and(eq(t.notifications.id, m.id), markable(byOwner)))
        .returning({ id: t.notifications.id })
        .all().length;
    }
    return {
      changed,
      sessions: sessionsOf(
        db,
        marks.map((m) => m.id),
      ),
    };
  });
}
