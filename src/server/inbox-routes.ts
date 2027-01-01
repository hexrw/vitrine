// The Inbox's endpoints (src/shared/types.ts, "the inbox"; docs/inbox.md): the list, a
// notification sent from outside, and the owner's marks.
//
// Sending (POST /api/inbox) takes the settings' check: this server's name in Host, its own pages
// or no browser at all, and this machine directly or the board access token; a script on this Mac
// reaches it with curl, another site's page does not, and a session is told `vitrine notify`
// (owner-table.ts), whose limits hold here too. The owner's marks (read, dismiss) take the app's own
// write check, as To do's do, and are no session's either.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import {
  anyOwnerOnly,
  type ByOwner,
  dismiss,
  INBOX_VIEWS,
  InboxError,
  type InboxFind,
  type InboxMarks,
  listInbox,
  markRead,
  restoreMarks,
  sendNotification,
} from '../core/inbox.ts';
import { secret } from '../core/secrets.ts';
import { OWNER_KINDS } from '../shared/inbox-kinds.ts';
import type {
  InboxAct,
  InboxChangeResponse,
  InboxNotification,
  InboxResponse,
  InboxSend,
  InboxSendResponse,
} from '../shared/types.ts';
import { callerOf } from './gate.ts';
import { macOnlyRoute } from './mac-only.ts';
import { fromOwnPage } from './remote/own-page.ts';
import { writeRefused } from './settings-routes.ts';

export interface InboxRouteOptions {
  /** Tells the pages: of these sessions, or (none named) of anything. */
  notify: (sessions?: readonly string[]) => void;
  /** The board access token; the secrets' when not given. */
  boardToken?: () => string | undefined;
}

/** Why a mark on a notice of a kind only the owner clears is refused. */
export const OWNER_MARKS =
  'Remote access’s own notices are cleared only by you, in the Inbox on the Mac.';

/** The route each act's button calls, each with its own checks: a POST, but for ACT_DELETES. */
export const ACT_ROUTES: Record<InboxAct['act'], (id: string) => string> = {
  run: (id) => `/api/routines/${id}/run`,
  resume: (id) => `/api/routines/${id}/resume`,
  accept: (id) => `/api/routines/${id}/accept`,
  decline: (id) => `/api/routines/${id}/dismiss`,
  wake: (id) => `/api/hosted-sessions/wake-ups/${id}/now`,
  carryOn: (id) => `/api/hosted-sessions/after-sleep/${id}/carry-on`,
  allow: (id) => `/api/hosted-sessions/declined/${id}/allow`,
  endTeam: (id) => `/api/teams/${id}`,
  // There is one at a time, so its route names none.
  cancelRestart: () => '/api/session-daemon/restart',
};

/** The acts that take something away: a DELETE of their route. */
const ACT_DELETES: ReadonlySet<InboxAct['act']> = new Set(['endTeam', 'cancelRestart']);

export const actMethod = (act: InboxAct['act']): 'POST' | 'DELETE' =>
  ACT_DELETES.has(act) ? 'DELETE' : 'POST';

/**
 * A notification as a paired device gets it: only the acts whose route it may use. With none left
 * it has no `acts` at all, since an empty list says that the matter is settled.
 */
export function forDevice(
  n: InboxNotification,
  refused: (method: string, path: string) => boolean = macOnlyRoute,
): InboxNotification {
  if (!n.acts?.length) return n;
  const { acts: all, ...rest } = n;
  const acts = all.filter((a) => !refused(actMethod(a.act), ACT_ROUTES[a.act](a.id)));
  return acts.length > 0 ? { ...rest, acts } : rest;
}

const SESSION_ID = /^[\w.-]{1,128}$/;
const ID = /^[\w-]{1,64}$/;
const SEND_KEYS = new Set(['title', 'body', 'kind', 'severity', 'key', 'about', 'session']);

async function json(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const data: unknown = await c.req.json();
    return data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The body as an InboxSend, or why not. */
function parseSend(body: Record<string, unknown> | null): InboxSend | string {
  if (!body)
    return 'expected a JSON object: { title, body?, kind?, severity?, key?, about?, session? }';
  const unknown = Object.keys(body).find((k) => !SEND_KEYS.has(k));
  if (unknown) return `unknown field ${unknown}`;
  for (const k of SEND_KEYS) {
    const v = body[k];
    if (v !== undefined && v !== null && typeof v !== 'string') return `${k}: text`;
    // Whatever the caps, nothing longer than this is read at all.
    if (typeof v === 'string' && v.length > 20_000) return `${k}: too long`;
  }
  const session = body.session as string | null | undefined;
  if (session && !SESSION_ID.test(session)) return 'session: a session id';
  return body as unknown as InboxSend;
}

/** The list's `view`, `q` and `before`, or why not. */
function parseFind(c: Context): InboxFind | string {
  const find: InboxFind = {};
  const view = c.req.query('view');
  if (view !== undefined) {
    const known = INBOX_VIEWS.find((v) => v === view);
    if (!known) return `view: ${INBOX_VIEWS.join(', ')}`;
    find.view = known;
  }
  const q = c.req.query('q')?.trim();
  if (q !== undefined) {
    if (q.length < 2 || q.length > 100) return 'q: 2 to 100 characters';
    find.q = q;
  }
  const before = c.req.query('before');
  if (before !== undefined) {
    if (!/^\d{1,15}$/.test(before)) return 'before: a time in milliseconds';
    find.before = Number(before);
  }
  return find;
}

/** `ids`: 1 to 1000 notification ids, or why not. */
function idsOf(value: unknown): string[] | null {
  return Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 1000 &&
    value.every((id): id is string => typeof id === 'string' && ID.test(id))
    ? value
    : null;
}

/** `marks`: 1 to 1000 notifications' marks to put back, or why not. */
function marksOf(value: unknown): InboxMarks[] | null {
  const when = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0);
  return Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 1000 &&
    value.every(
      (m): m is InboxMarks =>
        typeof m === 'object' &&
        m !== null &&
        typeof m.id === 'string' &&
        ID.test(m.id) &&
        'readAt' in m &&
        'dismissedAt' in m &&
        when(m.readAt) &&
        when(m.dismissedAt),
    )
    ? value.map((m: InboxMarks) => ({ id: m.id, readAt: m.readAt, dismissedAt: m.dismissedAt }))
    : null;
}

export function inboxRoutes(
  app: Hono,
  db: Db,
  { notify, boardToken = () => secret('boardToken') }: InboxRouteOptions,
): void {
  /** Where the owner marks from: the Inbox page of this Mac, or elsewhere. No session comes here. */
  const byOwner = (c: Context): ByOwner => (fromOwnPage(c) ? true : 'elsewhere');
  /** Why these may not be marked from there, or null. */
  const refusal = (ids: readonly string[], by: ByOwner): string | null =>
    by !== true && anyOwnerOnly(db, ids, OWNER_KINDS) ? OWNER_MARKS : null;

  app.get('/api/inbox', (c) => {
    const session = c.req.query('session');
    if (session !== undefined && !SESSION_ID.test(session)) {
      return c.json({ error: 'session: a session id' }, 400);
    }
    const find = parseFind(c);
    if (typeof find === 'string') return c.json({ error: find }, 400);
    const list = listInbox(db, session ?? null, Date.now(), find);
    const notifications =
      callerOf(c).kind === 'device'
        ? list.notifications.map((n) => forDevice(n))
        : list.notifications;
    return c.json({ ...list, notifications } satisfies InboxResponse);
  });

  app.post('/api/inbox', async (c) => {
    const no = writeRefused(c, boardToken, 'notifications are sent');
    if (no) return c.json({ error: no }, 403);
    const sent = parseSend(await json(c));
    if (typeof sent === 'string') return c.json({ error: sent }, 400);
    try {
      const result = sendNotification(db, sent, sent.session ?? null);
      const sessionId = result.notification?.sessionId;
      if (result.outcome !== 'muted') notify(sessionId ? [sessionId] : undefined);
      return c.json(result satisfies InboxSendResponse, result.outcome === 'added' ? 201 : 200);
    } catch (error) {
      if (error instanceof InboxError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  });

  app.post('/api/inbox/read', async (c) => {
    const body = await json(c);
    const ids = idsOf(body?.ids);
    if (
      !ids ||
      typeof body?.read !== 'boolean' ||
      Object.keys(body).some((k) => k !== 'ids' && k !== 'read')
    ) {
      return c.json({ error: 'expected { ids: [notification ids], read: true or false }' }, 400);
    }
    // A paired device's Inbox marks a notice read as it opens it; it does not dismiss this kind.
    const owner = callerOf(c).kind === 'device' || byOwner(c);
    const no = refusal(ids, owner);
    if (no) return c.json({ error: no }, 403);
    const result = markRead(db, ids, body.read, Date.now(), owner);
    if (result.changed > 0) notify(result.sessions);
    return c.json({ changed: result.changed } satisfies InboxChangeResponse);
  });

  app.post('/api/inbox/dismiss', async (c) => {
    const body = await json(c);
    const ids = idsOf(body?.ids);
    const allRead = body?.read === true && Object.keys(body).length === 1;
    if (!allRead && (!ids || Object.keys(body ?? {}).some((k) => k !== 'ids'))) {
      return c.json({ error: 'expected { ids: [notification ids] } or { read: true }' }, 400);
    }
    // Dismissing every read one leaves alone the kinds who asks may not clear.
    const owner = byOwner(c);
    const no = refusal(ids ?? [], owner);
    if (no) return c.json({ error: no }, 403);
    const result = dismiss(db, allRead ? null : ids, Date.now(), owner);
    if (result.changed > 0) notify(result.sessions);
    return c.json({ changed: result.changed } satisfies InboxChangeResponse);
  });

  // Undo after Dismiss: the marks as the page had them before.
  app.post('/api/inbox/restore', async (c) => {
    const body = await json(c);
    const marks = marksOf(body?.marks);
    if (!marks || Object.keys(body ?? {}).some((k) => k !== 'marks')) {
      return c.json({ error: 'expected { marks: [{ id, readAt, dismissedAt }] }' }, 400);
    }
    const marked = marks.map((m) => m.id);
    const owner = byOwner(c);
    const no = refusal(marked, owner);
    if (no) return c.json({ error: no }, 403);
    const result = restoreMarks(db, marks, owner);
    if (result.changed > 0) notify(result.sessions);
    return c.json({ changed: result.changed } satisfies InboxChangeResponse);
  });
}
