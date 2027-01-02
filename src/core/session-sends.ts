// Who sent a prompt or keys to a hosted session by command (docs/sessions.md, "Sent by command"):
// `vitrine session prompt`, `session keys`, `session new --prompt` and `answer --now`; and who
// stopped, archived, renamed, woke or brought one back (`session stop`, `archive`, `rename`,
// `wake`, `unarchive`), kept the same way. The command
// (src/cli/sent-by.ts) works out its caller from its environment, as `vitrine wake` does, and
// writes a `session_sends` row before anything is typed; the chat's prompt says its sender, the
// session's Activity lists the sends, and the owner gets one notice per pair of sessions.
//
// The caller is what the environment says, so this shows a session that was talked into steering
// another one; it stops nothing, and a process that wants to hide can (another environment, the
// daemon's socket, `session attach`). Of a prompt only a hash is kept, of keys only their names.
import { readFileSync } from 'node:fs';
import { and, asc, desc, eq, gte, inArray, isNull, ne, notInArray, or } from 'drizzle-orm';
import { withoutPasteMarks } from '../shared/chat.ts';
import { readSent } from '../shared/sent-from.ts';
import { keysWords } from '../shared/session-sends.ts';
import { sessionTitle } from '../shared/session-title.ts';
import type {
  ChatItem,
  SentFrom,
  SessionSender,
  SessionSendRecord,
  SessionSendVia,
} from '../shared/types.ts';
import { type Db, newId } from './db.ts';
import { getHosted, type HostedRow, listHosted, TERMINAL_ENV } from './hosted.ts';
import { raiseQuietly } from './inbox.ts';
import { sendHash } from './master-sends.ts';
import * as t from './schema.ts';
import { getSession } from './store.ts';
import { lineOf } from './transcript.ts';

type Env = Record<string, string | undefined>;
type Target = Pick<HostedRow, 'id' | 'claudeSessionId' | 'title'>;

/** The caller of a command: the owner at a shell, the target itself, or another session. */
export interface Sender {
  by: 'owner' | SessionSender['by'];
  /** Its Claude session, when its environment names one. */
  sessionId: string | null;
  /** Its hosted record, when it runs in a terminal of Vitrine's (or through the Agent SDK). */
  hostedId: string | null;
  title: string | null;
}

/** What a command sends; one that types nothing (a stop, an archive) is kept as what was done. */
export interface Sending {
  via: SessionSendVia;
  /** A prompt's words: only their hash is kept. */
  text?: string;
  /** Keys by their names (src/shared/session-sends.ts), never a typed character. */
  keys?: readonly string[];
  /** The title before a rename, for the notice. */
  was?: string | null;
  /** Where the owner wrote it from (src/core/sent-from.ts); null when it cannot be told. */
  from?: SentFrom | null;
}

/** The owner as a sender: no session. */
export const OWNER: Sender = { by: 'owner', sessionId: null, hostedId: null, title: null };

/** How long after a send its prompt may come into the transcript. */
export const SEND_WINDOW_MS = 60_000;
/**
 * The same for the owner's own: one sent while the session works waits for it, and nobody else is
 * named by it, so it may take the length of a long step.
 */
export const OWNER_WINDOW_MS = 60 * 60_000;
/** The start of a prompt that is hashed: the chat holds a very long one cut. */
const HASHED_CHARS = 1_000;
/** Sends read for one answer, newest first. */
const LIST_MAX = 200;

const SESSION_ID = /^[\w.-]{1,100}$/;

/** The hash a prompt is found by in the transcript. */
export const promptHash = (text: string): string =>
  sendHash(text.replace(/\s+/g, ' ').trim().slice(0, HASHED_CHARS));

// ----------------------------------------------------------------- who asks

/** Whether a command runs inside this very session, or in something the session started. */
export function runsInside(
  row: Pick<HostedRow, 'id' | 'claudeSessionId'>,
  env: Env = process.env,
): boolean {
  if (env[TERMINAL_ENV] === row.id) return true;
  return row.claudeSessionId !== null && env.CLAUDE_CODE_SESSION_ID === row.claudeSessionId;
}

/** The title of a session the store holds. */
export const titleNow = (db: Db, sessionId: string | null): string | null => {
  const session = sessionId ? getSession(db, sessionId) : null;
  return session ? sessionTitle(session) : null;
};

/** Who runs the command that sends to `target`, by its environment. */
export function senderOf(db: Db, target: Target, env: Env = process.env): Sender {
  const named = env.CLAUDE_CODE_SESSION_ID || env.VITRINE_SESSION || '';
  const sid = SESSION_ID.test(named) ? named : null;
  const terminal = env[TERMINAL_ENV] || null;
  if (!sid && !terminal) return { by: 'owner', sessionId: null, hostedId: null, title: null };
  const row = terminal ? getHosted(db, terminal) : null;
  // A claude started inside a session has the terminal's variable and an id of its own.
  const own = row && (!sid || !row.claudeSessionId || row.claudeSessionId === sid) ? row : null;
  const sessionId = sid ?? own?.claudeSessionId ?? null;
  return {
    by:
      runsInside(target, env) || (sessionId !== null && sessionId === target.claudeSessionId)
        ? 'self'
        : 'session',
    sessionId,
    hostedId: own?.id ?? null,
    title: titleNow(db, sessionId) ?? own?.title ?? null,
  };
}

// --------------------------------------------------------------- the record

/** Records a send, before it is typed: the chat then has its sender with its first read. */
export function recordSend(
  db: Db,
  target: Target,
  sender: Sender,
  sending: Sending,
  now = Date.now(),
): string {
  const id = newId();
  db.insert(t.sessionSends)
    .values({
      id,
      hostedId: target.id,
      sessionId: target.claudeSessionId,
      via: sending.via,
      sender: sender.by,
      fromSessionId: sender.sessionId,
      fromHostedId: sender.hostedId,
      fromTitle: sender.title,
      textHash: sending.text === undefined ? null : promptHash(sending.text),
      keys: sending.keys ? JSON.stringify(sending.keys) : null,
      itemId: null,
      createdAt: now,
      sentFrom: sender.by === 'owner' && sending.from ? JSON.stringify(sending.from) : null,
    })
    .run();
  return id;
}

/** Forgets a send the daemon refused: nothing was typed. */
export function forgetSend(db: Db, id: string): void {
  db.delete(t.sessionSends).where(eq(t.sessionSends.id, id)).run();
}

/** A prompt is typed this soon after its send is written down. */
const TYPED_WITHIN_MS = 15_000;

/** Whether the last prompt it was sent came from another session: that is no touch of the owner's. */
export function promptedBySession(db: Db, row: Pick<HostedRow, 'id' | 'promptedAt'>): boolean {
  if (row.promptedAt === null) return false;
  const last = db
    .select({ sender: t.sessionSends.sender, at: t.sessionSends.createdAt })
    .from(t.sessionSends)
    .where(and(eq(t.sessionSends.hostedId, row.id), eq(t.sessionSends.via, 'prompt')))
    .orderBy(desc(t.sessionSends.createdAt))
    .get();
  return last?.sender === 'session' && Math.abs(row.promptedAt - last.at) < TYPED_WITHIN_MS;
}

type Row = typeof t.sessionSends.$inferSelect;

const senderShown = (db: Db, row: Row): SessionSender => {
  const now = titleNow(db, row.fromSessionId);
  return {
    by: row.sender === 'self' ? 'self' : 'session',
    // Only a session the store holds has a page to open.
    sessionId: now === null ? null : row.fromSessionId,
    title: now ?? row.fromTitle,
  };
};

function keysOf(json: string | null): string[] | null {
  if (json === null) return null;
  try {
    const keys: unknown = JSON.parse(json);
    return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

const VIAS: readonly SessionSendVia[] = [
  'prompt',
  'keys',
  'new',
  'start',
  'answer',
  'stop',
  'archive',
  'rename',
  'wake',
  'unarchive',
  'fresh',
];
/** Those that are no prompt, so never looked for in a transcript. */
const NO_PROMPT: SessionSendVia[] = ['keys', 'stop', 'archive', 'rename', 'wake', 'unarchive'];

/** The sends to a Claude session: by its id, or by the record of the terminal it runs in. */
export const sentTo = (db: Db, sessionId: string) => {
  const hostedIds = listHosted(db)
    .filter((r) => r.claudeSessionId === sessionId)
    .map((r) => r.id);
  return hostedIds.length > 0
    ? or(eq(t.sessionSends.sessionId, sessionId), inArray(t.sessionSends.hostedId, hostedIds))
    : eq(t.sessionSends.sessionId, sessionId);
};

/**
 * What sessions sent to this one, newest first, for its Activity; the owner's own are left out, as
 * are those a branch carried over from its original (carrySends), which were sent to that one.
 */
export function sendsOf(db: Db, sessionId: string): SessionSendRecord[] {
  return db
    .select()
    .from(t.sessionSends)
    .where(
      and(
        sentTo(db, sessionId),
        ne(t.sessionSends.sender, 'owner'),
        ne(t.sessionSends.hostedId, ''),
      ),
    )
    .orderBy(desc(t.sessionSends.createdAt), desc(t.sessionSends.id))
    .limit(LIST_MAX)
    .all()
    .map((row) => ({
      id: row.id,
      at: row.createdAt,
      via: VIAS.find((v) => v === row.via) ?? 'prompt',
      from: senderShown(db, row),
      keys: keysOf(row.keys),
    }));
}

// ----------------------------------------------------------------- the chat

/** A send as it is matched: its prompt's hash, when it was sent, the item it was found as. */
export interface MatchedSend {
  id: string;
  textHash: string | null;
  itemId: string | null;
  createdAt: number;
  sender?: string;
}

/**
 * Which prompt of the transcript each send is, as item id → send. A send is one prompt at most: one
 * found before stays with its item; another, oldest first, takes the nearest prompt of the same
 * words from its own moment to SEND_WINDOW_MS after it (OWNER_WINDOW_MS for the owner's own) that no
 * send has, never one before it.
 */
export function matchSends<S extends MatchedSend>(
  sends: readonly S[],
  prompts: readonly { id: string; at: number | null; text: string }[],
): Map<string, S> {
  const found = new Map<string, S>();
  for (const send of sends) if (send.itemId) found.set(send.itemId, send);
  const open = sends
    .filter((s) => s.itemId === null && s.textHash !== null)
    .sort((a, b) => a.createdAt - b.createdAt);
  if (open.length === 0) return found;
  const hashed = prompts
    .filter((p) => p.at !== null && !found.has(p.id))
    .map((p) => ({ id: p.id, at: p.at ?? 0, hash: promptHash(p.text) }))
    .sort((a, b) => a.at - b.at);
  for (const send of open) {
    const prompt = hashed.find(
      (p) =>
        !found.has(p.id) &&
        p.hash === send.textHash &&
        p.at >= send.createdAt &&
        p.at <= send.createdAt + (send.sender === 'owner' ? OWNER_WINDOW_MS : SEND_WINDOW_MS),
    );
    if (prompt) found.set(prompt.id, send);
  }
  return found;
}

/**
 * A conversation's items, each prompt a session sent by command with its sender, each of the
 * owner's with where they wrote it from. The first match is kept with the send, so the same words
 * typed later by the owner stay the owner's.
 */
export function withSenders(db: Db, sessionId: string, items: ChatItem[]): ChatItem[] {
  const prompts = items.flatMap((i) => (i.kind === 'prompt' ? [i] : []));
  if (prompts.length === 0) return items;
  const ids = prompts.map((p) => p.id);
  // One sent long before the oldest of these is none of them: a command of Claude Code's has no line.
  const oldest = Math.min(...prompts.map((p) => p.at ?? Number.POSITIVE_INFINITY));
  const since = Number.isFinite(oldest) ? oldest - OWNER_WINDOW_MS : 0;
  const sends = db
    .select()
    .from(t.sessionSends)
    .where(
      and(
        sentTo(db, sessionId),
        notInArray(t.sessionSends.via, NO_PROMPT),
        or(
          and(isNull(t.sessionSends.itemId), gte(t.sessionSends.createdAt, since)),
          inArray(t.sessionSends.itemId, ids),
        ),
      ),
    )
    .orderBy(asc(t.sessionSends.createdAt), asc(t.sessionSends.id))
    .all();
  if (sends.length === 0) return items;
  const found = matchSends(sends, prompts);
  for (const [itemId, send] of found) {
    if (send.itemId !== null) continue;
    db.update(t.sessionSends)
      .set({ itemId })
      .where(and(eq(t.sessionSends.id, send.id), isNull(t.sessionSends.itemId)))
      .run();
  }
  return items.map((item) => {
    const send = item.kind === 'prompt' ? found.get(item.id) : undefined;
    if (item.kind !== 'prompt' || !send) return item;
    if (send.sender !== 'owner') return { ...item, sentBy: senderShown(db, send) };
    const sentFrom = readSent(send.sentFrom);
    return sentFrom ? { ...item, sentFrom } : item;
  });
}

// --------------------------------------------------------------- a branch

/** A transcript's lines that hold one of the marks, parsed; the file is read whole, once. */
function* linesWith(path: string, marks: readonly string[]): Generator<Record<string, unknown>> {
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!marks.some((mark) => line.includes(mark))) continue;
    try {
      const rec: unknown = JSON.parse(line);
      if (rec !== null && typeof rec === 'object') yield rec as Record<string, unknown>;
    } catch {
      // a line being written, or none of Claude Code's
    }
  }
}

/** The prompts of a transcript as the chat's items name them, for matchSends. */
function promptsIn(path: string): { id: string; at: number | null; text: string }[] {
  const prompts: { id: string; at: number | null; text: string }[] = [];
  for (const rec of linesWith(path, ['"type":"user"', '"queued_command"'])) {
    const line = lineOf(rec);
    if (!line || line.sidechain || typeof rec.uuid !== 'string') continue;
    line.records.forEach((r, sub) => {
      if (r.kind !== 'prompt') return;
      prompts.push({ id: `${rec.uuid}:${sub}`, at: line.at, text: withoutPasteMarks(r.text) });
    });
  }
  return prompts;
}

export interface CopiedConversation {
  parentId: string;
  parentPath: string;
  copyId: string;
  copyPath: string;
}

/** Whether another session, or the session itself, once sent it these words by command. */
export const sentByCommand = (db: Db, sessionId: string, text: string): boolean =>
  db
    .select({ id: t.sessionSends.id })
    .from(t.sessionSends)
    .where(
      and(
        sentTo(db, sessionId),
        ne(t.sessionSends.sender, 'owner'),
        eq(t.sessionSends.textHash, promptHash(text)),
      ),
    )
    .get() !== undefined;

/**
 * The prompts of a session's transcript, oldest first, without those another session or the session
 * itself sent it by command. By their words alone, whenever they were sent: words a command once
 * sent count for nobody's here, though the owner typed them again. What Vitrine and the master
 * typed is still among them (ownerTyped tells those).
 */
export function promptsNotSent(
  db: Db,
  sessionId: string,
  path: string,
): { id: string; at: number | null; text: string }[] {
  const sent = new Set(
    db
      .select({ hash: t.sessionSends.textHash })
      .from(t.sessionSends)
      .where(and(sentTo(db, sessionId), ne(t.sessionSends.sender, 'owner')))
      .all()
      .map((r) => r.hash),
  );
  return promptsIn(path).filter((p) => !sent.has(promptHash(p.text)));
}

/**
 * Gives a branch's copied prompts the senders they have in the original: the copy's messages have
 * new ids, and nobody sent it anything, so without this a session's prompt would read as the
 * owner's there. Which copied message is which is no guess: the Agent SDK writes the original's id
 * on each copied line (`forkedFrom.messageUuid`), and what the copy leaves out has no line. The
 * rows name no hosted session: they were sent to the original. Returns how many were carried.
 */
export function carrySends(db: Db, from: CopiedConversation): number {
  const sends = db
    .select()
    .from(t.sessionSends)
    .where(and(sentTo(db, from.parentId), notInArray(t.sessionSends.via, NO_PROMPT)))
    .orderBy(asc(t.sessionSends.createdAt), asc(t.sessionSends.id))
    .all();
  const says = (s: Row) => s.sender !== 'owner' || readSent(s.sentFrom) !== null;
  if (!sends.some(says)) return 0;
  // One the chat has not shown since it was sent has no item yet: it is found in the original.
  const unread = sends.some((s) => s.itemId === null);
  const found = matchSends(sends, unread ? promptsIn(from.parentPath) : []);
  if (found.size === 0) return 0;
  const copied = new Map<string, string>();
  for (const rec of linesWith(from.copyPath, ['"forkedFrom"'])) {
    const origin = rec.forkedFrom as { messageUuid?: unknown } | null | undefined;
    if (typeof origin?.messageUuid === 'string' && typeof rec.uuid === 'string') {
      copied.set(origin.messageUuid, rec.uuid);
    }
  }
  const carried = [...found].flatMap(([itemId, send]) => {
    const colon = itemId.lastIndexOf(':');
    const uuid = copied.get(itemId.slice(0, colon));
    if (!says(send) || !uuid) return [];
    const item = `${uuid}${itemId.slice(colon)}`;
    return [{ ...send, id: newId(), hostedId: '', sessionId: from.copyId, itemId: item }];
  });
  if (carried.length > 0) db.insert(t.sessionSends).values(carried).run();
  return carried.length;
}

// ---------------------------------------------------------------- the owner

/** A title inside the notice's own, which holds two. */
const short = (title: string) => (title.length > 45 ? `${title.slice(0, 44).trimEnd()}…` : title);

/** Whether the sender started the target (`session new`): a session's own children are its own. */
export function startedIt(
  db: Db,
  target: Pick<Target, 'id'>,
  sender: Pick<Sender, 'hostedId' | 'sessionId'>,
): boolean {
  const from = [
    ...(sender.hostedId ? [eq(t.sessionSends.fromHostedId, sender.hostedId)] : []),
    ...(sender.sessionId ? [eq(t.sessionSends.fromSessionId, sender.sessionId)] : []),
  ];
  if (from.length === 0) return false;
  const rows = db
    .select({ id: t.sessionSends.id })
    .from(t.sessionSends)
    .where(
      and(
        eq(t.sessionSends.hostedId, target.id),
        inArray(t.sessionSends.via, ['new', 'start']),
        eq(t.sessionSends.sender, 'session'),
        or(...from),
      ),
    )
    .limit(1)
    .all();
  return rows.length > 0;
}

/** What the notice says of the latest send. */
function latest(sending: Sending): string {
  if (sending.via === 'keys') return `keys (${keysWords(sending.keys ?? [])})`;
  return sending.via === 'answer' ? 'an answer to a question' : 'a prompt';
}

/** What the notice says was done, and what follows from it, for a command that types nothing. */
const DONE: Partial<Record<SessionSendVia, { did: string; body: string }>> = {
  stop: {
    did: 'stopped',
    body: 'By a command. It sleeps, with its conversation kept: open it to wake it.',
  },
  archive: {
    did: 'archived',
    body:
      'By a command. Nothing is deleted: Bring back returns it to the list. Its open questions ' +
      'and action items for you were dropped and its wake-ups cancelled.',
  },
  rename: {
    did: 'renamed',
    body: 'By a command. Rename in its menu gives it another title.',
  },
  wake: {
    did: 'woke',
    body: 'By a command. It runs again, in the conversation it had.',
  },
  unarchive: {
    did: 'brought back',
    body: 'By a command. It is in the list and on the board again, asleep.',
  },
};

/**
 * Tells the owner that another session typed into this one, or stopped, archived, renamed, woke or
 * brought it back: one notice for each of these per pair of sessions, which counts them. Nothing for the owner's own
 * commands, for a session that sends to itself, nor for one that sends to a session it started.
 */
export function tellOwner(
  db: Db,
  target: Target,
  sender: Sender,
  sending: Sending,
  now = Date.now(),
): void {
  if (sender.by !== 'session' || startedIt(db, target, sender)) return;
  const to = titleNow(db, target.claudeSessionId);
  const from = sender.title ?? 'A session';
  const into = to ?? target.title ?? 'another session';
  const done = DONE[sending.via];
  const was = sending.was ? ` It was “${short(sending.was)}”.` : '';
  raiseQuietly(
    db,
    {
      kind: 'session-sent',
      title: `“${short(from)}” ${done?.did ?? 'typed into'} “${short(into)}”`,
      body: done ? `${done.body}${was}` : `By a command. The latest: ${latest(sending)}.`,
      about:
        to !== null && target.claudeSessionId
          ? { type: 'session', id: target.claudeSessionId }
          : { type: 'page', id: 'sessions' },
      key: `session-sent:${sender.hostedId ?? sender.sessionId ?? 'unknown'}:${target.id}${done ? `:${sending.via}` : ''}`,
    },
    {
      now,
      // The sender, whose page the notice links to; a session the store does not hold has none.
      ...(sender.sessionId && getSession(db, sender.sessionId)
        ? { from: { by: 'session' as const, sessionId: sender.sessionId } }
        : {}),
    },
  );
}

/** What a session's command did to Vitrine itself, which the owner is told: never refused. */
const ACTS = {
  'hooks-uninstall': {
    did: 'took Vitrine’s hooks out of Claude Code',
    body: 'By a command. Sessions report nothing here and get no answers from here until vitrine hooks install puts them back.',
  },
} as const;
export type OwnerToldAct = keyof typeof ACTS;

/**
 * Tells the owner that a session took the hooks out, which an installer run inside one may do: one
 * notice per session and act, which counts them. Nothing for the owner's own command.
 */
export function tellOwnerOfAct(
  db: Db,
  act: OwnerToldAct,
  env: Env = process.env,
  now = Date.now(),
): void {
  // No session is acted on: the sender is told from the environment alone.
  const sender = senderOf(db, { id: 'vitrine', claudeSessionId: null, title: null }, env);
  if (sender.by !== 'session') return;
  const { did, body } = ACTS[act];
  raiseQuietly(
    db,
    {
      kind: 'session-sent',
      title: `“${short(sender.title ?? 'A session')}” ${did}`,
      body,
      about: { type: 'page', id: 'sessions' },
      key: `session-act:${sender.hostedId ?? sender.sessionId ?? 'unknown'}:${act}`,
    },
    {
      now,
      ...(sender.sessionId && getSession(db, sender.sessionId)
        ? { from: { by: 'session' as const, sessionId: sender.sessionId } }
        : {}),
    },
  );
}
