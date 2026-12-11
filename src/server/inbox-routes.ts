// The Inbox's endpoints (src/shared/types.ts, "the inbox"; docs/inbox.md): the list, a
// notification sent from outside, and the owner's marks.
//
// Sending (POST /api/inbox) takes the settings' check: this server's name in Host, its own pages
// or no browser at all, and this machine directly or the board access token; a script in a session
// reaches it with curl, another site's page does not. It is rate-limited per session like
// `vitrine notify`. The owner's marks (read, dismiss) take the app's own write check, as To do's do.
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import {
  dismiss,
  InboxError,
  type InboxMarks,
  listInbox,
  markRead,
  restoreMarks,
  sendNotification,
} from '../core/inbox.ts';
import { secret } from '../core/secrets.ts';
import type {
  InboxChangeResponse,
  InboxResponse,
  InboxSend,
  InboxSendResponse,
} from '../shared/types.ts';
import { writeRefused } from './settings-routes.ts';

export interface InboxRouteOptions {
  /** Tells the pages: of these sessions, or (none named) of anything. */
  notify: (sessions?: readonly string[]) => void;
  /** The board access token; the secrets' when not given. */
  boardToken?: () => string | undefined;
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
  app.get('/api/inbox', (c) => {
    const session = c.req.query('session');
    if (session !== undefined && !SESSION_ID.test(session)) {
      return c.json({ error: 'session: a session id' }, 400);
    }
    return c.json(listInbox(db, session ?? null) satisfies InboxResponse);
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
    const result = markRead(db, ids, body.read);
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
    const result = dismiss(db, allRead ? null : ids);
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
    const result = restoreMarks(db, marks);
    if (result.changed > 0) notify(result.sessions);
    return c.json({ changed: result.changed } satisfies InboxChangeResponse);
  });
}
