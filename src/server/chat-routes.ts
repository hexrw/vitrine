// The chat view's endpoints (docs/chat.md; the contract in src/shared/types.ts, "chat view").
//
// Reads (a session's conversation from its transcript, an image a line holds, what it does now
// as server-sent events, the requests held for the owner) are the owner's private text: behind
// the Activity panel's checks (Host, Origin, Sec-Fetch-Site; `refused` in skill-routes.ts).
//
// The hooks' intake, POST /api/hooks/:event, takes Claude Code's `http` hooks only: from this
// machine (a loopback peer, no proxy headers, a loopback name in Host), never from a page (no
// Origin, no Sec-Fetch-* headers, which browsers always send), with the per-install hook secret
// in X-Vitrine-Hook (src/hooks/chat-hooks.ts), for a session whose transcript would be in Claude
// Code's projects folder. It answers at once, except a PermissionRequest (src/server/chat-live.ts);
// a session run through the Agent SDK has neither its requests nor its text taken from here.
//
// Writes (a prompt typed, Esc, the input box's draft read, a held request answered) are on the
// terminal bridge (chatBridgeRoutes): its checks, the terminal token; they take only ids the
// server looks up and the answer itself.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import type { Context, Hono } from 'hono';
import { hostedFor } from '../core/answers.ts';
import { askOf } from '../core/asks.ts';
import {
  ATTACHMENT_MAX,
  AttachmentError,
  attachmentImage,
  removeAttachment,
  saveAttachment,
} from '../core/attachments.ts';
import {
  hostedAutoAccept,
  policyOf,
  recordSwitch,
  setAutoAcceptSwitch,
  switchAsker,
  switchLine,
} from '../core/auto-accept.ts';
import {
  ConversationImageError,
  conversation,
  conversationImage,
  findInConversation,
  olderConversation,
} from '../core/conversation.ts';
import type { Db } from '../core/db.ts';
import { heicToJpeg, isHeic } from '../core/heic.ts';
import { LOOPBACK_NAMES, parseHost } from '../core/host-names.ts';
import {
  findHosted,
  getHosted,
  HostedError,
  type HostedRow,
  hasTerminal,
  liveRecordOf,
} from '../core/hosted.ts';
import { locateTranscript } from '../core/indexer.ts';
import { unarchive } from '../core/lifecycle.ts';
import { claudeDir, listenHost, listenPort } from '../core/paths.ts';
import { readScreenDialog, screenRefusal } from '../core/screen-dialog.ts';
import { noteWord, sendAsOwner } from '../core/sent-from.ts';
import { withSenders } from '../core/session-sends.ts';
import { isVitrineFolder, readLive } from '../core/sessions.ts';
import * as store from '../core/store.ts';
import { call } from '../daemon/client.ts';
import { sameToken } from '../daemon/paths.ts';
import {
  chatHooksEdit,
  chatHooksState,
  HOOK_HEADER,
  hookBase,
  hookSecret,
} from '../hooks/chat-hooks.ts';
import { editSettingsFile, SettingsError } from '../hooks/settings.ts';
import { HEARTBEAT_MS, heartbeat } from '../shared/heartbeat.ts';
import { remoteAnswerRefusal } from '../shared/sdk-control.ts';
import type {
  ChatAnswer,
  ChatAnswerResponse,
  ChatAttachment,
  ChatDraftResponse,
  ChatDraftTakeResponse,
  ChatHooksInstallResponse,
  ChatHooksResponse,
  ChatPromptResponse,
  ChatRequest,
  ChatScreenResponse,
  ChatWithdrawResponse,
  ConversationResponse,
  HostedAutoAccept,
  HostedSession,
} from '../shared/types.ts';
import { ChatAnswerError, type ChatLive } from './chat-live.ts';
import { followRoutes } from './follow-routes.ts';
import { callerOf } from './gate.ts';
import { savedPromptRoutes } from './saved-prompt-routes.ts';
import { sdkCall } from './sdk-sessions.ts';
import { SEND_ID_MAX, SendOnce } from './send-once.ts';
import { sentFrom } from './sent-from.ts';
import { refused } from './skill-routes.ts';

export const HOOKS_PREFIX = '/api/hooks/';
const SESSION_ID = /^[\w.-]{1,100}$/;
const CALL_ID = /^[\w-]{1,100}$/;
/** A held request's id: this server's own for a hook's, the SDK's for one of its sessions. */
const REQUEST_ID = /^[\w.:-]{1,200}$/;
const EVENT = /^[A-Za-z]{1,40}$/;
/** A hook's body at most (a PermissionRequest for a Write carries the file's text). */
export const HOOK_BODY_MAX = 4 << 20;
export const PROMPT_MAX = 100_000;

/**
 * What a session run through the Agent SDK says there already: its hooks fire all the same, but
 * its requests come to canUseTool, which a decision from here would race, and its text streams.
 */
const SDK_SAYS: ReadonlySet<string> = new Set(['PermissionRequest', 'MessageDisplay']);

function runsThroughSdk(db: Db, input: Record<string, unknown>): boolean {
  const id = input.session_id;
  return typeof id === 'string' && hostedFor(db, id)?.backing === 'chat';
}

/** Ctrl+U: Claude Code's input box drops the line the cursor is on, or the break before it. */
const KILL_LINE = '\x15';
/** How long Claude Code takes to draw its box again after a key, about. */
const REDRAW_MS = 120;

/**
 * Empties Claude Code's own input box a line at a time, reading it after each press; says what it
 * held. Stops once it is empty, or after three presses in a row changed nothing (cleared: false).
 */
export async function takeDraft(io: {
  send(data: string): Promise<void>;
  read(): Promise<string | null>;
  pause(): Promise<void>;
}): Promise<ChatDraftTakeResponse> {
  const draft = (await io.read()) ?? '';
  if (!draft.trim()) return { draft: null, cleared: true };
  let now = draft;
  let still = 0;
  for (let press = 0; press < draft.split('\n').length * 2 + 4 && now.trim(); press++) {
    await io.send(KILL_LINE);
    await io.pause();
    const next = (await io.read()) ?? '';
    still = next === now ? still + 1 : 0;
    now = next;
    if (still >= 3) break;
  }
  return { draft, cleared: !now.trim() };
}

/** Why Send now is refused for a session in a terminal, which reads what is typed in its turn. */
export const NOW_NEEDS_SDK =
  'Send now is for sessions through the Agent SDK: in a terminal, stop the turn first, then send.';
/** Why a message cannot be taken back from a session in a terminal. */
export const QUEUE_NEEDS_SDK =
  'Only a session through the Agent SDK can give a queued message back; this one runs in a terminal.';

/** The chat's event stream of a session, by its path. */
export const isChatStream = (path: string): boolean =>
  /^\/api\/sessions\/[^/]+\/chat\/events$/.test(path);

/** Requests that stay open: the server must not time them out (serve.ts). */
export const longRequest = (path: string): boolean =>
  path === `${HOOKS_PREFIX}PermissionRequest` || isChatStream(path);

/** The session's transcript: its folder from Claude's live file, else the board's, else any. */
export const locator = (db: Db, id: string) => () =>
  locateTranscript(id, readLive().get(id)?.cwd ?? store.getSession(db, id)?.cwd ?? null);

/** Why a hook's call from this machine is refused when its secret is missing or wrong. */
const WRONG_SECRET = 'missing or wrong hook secret';

/** Claude Code's settings file, where the chat view's hooks are written. */
const settingsFile = () => join(claudeDir(), 'settings.json');

/**
 * Whether the chat view's hooks reach this server, read from Claude Code's settings.json now, and
 * what the server heard since it started (docs/chat.md, "Whether the hooks work").
 */
export function chatHooksNow(live: ChatLive): ChatHooksResponse {
  const file = settingsFile();
  const base = hookBase(listenHost(), listenPort());
  let unreadable: string | null = null;
  let hooks = chatHooksState('', { base, secret: '' });
  try {
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    hooks = chatHooksState(text, { base, secret: hookSecret() });
  } catch (error) {
    unreadable = error instanceof Error ? error.message : String(error);
  }
  return { hooks, file, unreadable, base, ...live.heard(), command: 'vitrine hooks install' };
}

/** Why a hook's request is refused, or null. */
export function hookRefused(c: Context, secret: () => string): string | null {
  const req = c.req.raw;
  // This machine, as the gate decided (a loopback peer, no proxy header).
  if (callerOf(c).kind !== 'local') return 'hooks come from this machine only';
  const host = parseHost(req.headers.get('host'));
  if (!host || !LOOPBACK_NAMES.has(host.name)) {
    return 'hooks name this machine in Host';
  }
  for (const header of req.headers.keys()) {
    if (header === 'origin' || header.startsWith('sec-fetch-'))
      return 'hooks never come from a page';
  }
  if (!sameToken(req.headers.get(HOOK_HEADER), secret())) return WRONG_SECRET;
  return null;
}

/** A session id whose transcript would be in Claude Code's projects folder (the hook says where). */
function knownSession(input: Record<string, unknown>): boolean {
  const id = input.session_id;
  const path = input.transcript_path;
  if (typeof id !== 'string' || !SESSION_ID.test(id) || typeof path !== 'string') return false;
  if (basename(path) !== `${id}.jsonl`) return false;
  if (typeof input.cwd === 'string' && isVitrineFolder(input.cwd)) return false;
  const roots = [resolve(claudeDir(), 'projects')];
  try {
    roots.push(realpathSync(roots[0] ?? ''));
  } catch {}
  let folder = resolve(dirname(path));
  try {
    folder = realpathSync(folder);
  } catch {}
  return roots.some((root) => folder.startsWith(root + sep) && dirname(folder) === root);
}

/** The hook's JSON body; null when it is not an object or longer than HOOK_BODY_MAX (left unread). */
async function hookBody(req: Request): Promise<Record<string, unknown> | null> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > HOOK_BODY_MAX) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  try {
    const data: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'));
    return data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function chatRoutes(
  app: Hono,
  db: Db,
  live: ChatLive,
  { secret }: { secret: () => string },
): void {
  for (const path of [
    '/api/sessions/:id/conversation',
    '/api/sessions/:id/conversation/*',
    '/api/sessions/:id/chat/*',
    '/api/chat/*',
  ]) {
    app.use(path, async (c, next) => {
      const why = refused(c.req.raw);
      if (why) return c.json({ error: why }, 403);
      await next();
    });
  }

  app.get('/api/sessions/:id/conversation', (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const locate = locator(db, id);
    const before = c.req.query('before');
    // A prompt another session sent by command says so (src/core/session-sends.ts).
    const signed = (answer: ConversationResponse): ConversationResponse => ({
      ...answer,
      items: withSenders(db, id, answer.items),
    });
    if (before !== undefined) {
      return c.json(signed(olderConversation(id, Number(before), { locate })));
    }
    const after = Number(c.req.query('after') ?? 0);
    const call = c.req.query('call') ?? null;
    const answer = conversation(id, Number.isFinite(after) ? after : 0, { locate, call });
    return c.json(call === null ? signed(answer) : answer);
  });

  // Where words are in the conversation, read back from the end (or from `before`).
  app.get('/api/sessions/:id/conversation/find', (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const before = c.req.query('before');
    return c.json(
      findInConversation(
        id,
        c.req.query('q') ?? '',
        before === undefined ? undefined : Number(before),
        {
          locate: locator(db, id),
        },
      ),
    );
  });

  // An attached image, for the conversation's thumbnail: an image's own type only, sandboxed.
  app.get('/api/chat/attachments/:hosted/:name', (c) => {
    let image: ReturnType<typeof attachmentImage> = null;
    try {
      image = attachmentImage(c.req.param('hosted'), c.req.param('name'));
    } catch {
      image = null;
    }
    if (!image) return c.json({ error: 'no such image' }, 404);
    return new Response(new Uint8Array(image.bytes), {
      headers: {
        'Content-Type': image.type,
        'Content-Length': String(image.bytes.length),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  });

  app.get('/api/sessions/:id/conversation/image', (c) => {
    const id = c.req.param('id');
    const at = Number(c.req.query('at'));
    const n = Number(c.req.query('n'));
    const callId = c.req.query('call') ?? null;
    if (!Number.isInteger(n) || n < 0 || n > 99 || (callId !== null && !CALL_ID.test(callId))) {
      return c.json({ error: 'no such image' }, 404);
    }
    try {
      const image = conversationImage(id, at, n, callId, locator(db, id));
      return new Response(new Uint8Array(image.bytes), {
        headers: {
          'Content-Type': image.type,
          'Content-Length': String(image.bytes.length),
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      });
    } catch (error) {
      if (error instanceof ConversationImageError) return c.json({ error: error.message }, 404);
      throw error;
    }
  });

  // What the session does now, pushed as it changes: `live` events of ChatLiveState.
  app.get('/api/sessions/:id/chat/events', (c) => {
    const id = c.req.param('id');
    if (!SESSION_ID.test(id)) return c.json({ error: 'no such session' }, 404);
    const encoder = new TextEncoder();
    let stop = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let open = true;
        const send = (text: string) => {
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            stop();
          }
        };
        const push = (state: unknown) => send(`event: live\ndata: ${JSON.stringify(state)}\n\n`);
        const unsubscribe = live.subscribe(id, push);
        const beat = setInterval(() => send(heartbeat()), HEARTBEAT_MS);
        stop = () => {
          if (!open) return;
          open = false;
          clearInterval(beat);
          unsubscribe();
        };
        c.req.raw.signal.addEventListener('abort', () => {
          stop();
          try {
            controller.close();
          } catch {}
        });
        send(`retry: 2000\n\n${heartbeat()}`);
        push(live.state(id));
      },
      cancel() {
        stop();
      },
    });
    return new Response(body, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    });
  });

  // Whether the chat view's hooks reach this server: the chat's note and Settings say so.
  app.get('/api/chat/hooks', (c) => c.json(chatHooksNow(live)));

  // Every request held for the owner now (To do, the Activity panel's Waiting group, the rows).
  app.get('/api/chat/requests', (c) =>
    c.json({ requests: live.requests() } satisfies { requests: ChatRequest[] }),
  );

  app.post(`${HOOKS_PREFIX}:event`, async (c) => {
    const why = hookRefused(c, secret);
    if (why) {
      // From this machine with an old secret: the settings carry hooks of another install's.
      if (why === WRONG_SECRET) live.refusedHook(why);
      return c.json({ error: why }, 403);
    }
    const event = c.req.param('event');
    const input = EVENT.test(event) ? await hookBody(c.req.raw) : null;
    // Anything else answers at once with nothing: Claude Code goes on as without the hook.
    if (!input || input.hook_event_name !== event || !knownSession(input)) {
      return c.body(null, 200);
    }
    if (SDK_SAYS.has(event) && runsThroughSdk(db, input)) return c.body(null, 200);
    // The copy of a session that answers an Ask (ask.ts): nothing of it is shown or held.
    if (askOf(db, String(input.session_id))) return c.body(null, 200);
    const reply = await live.hook(event, input, c.req.raw.signal);
    return reply
      ? new Response(JSON.stringify(reply), { headers: { 'Content-Type': 'application/json' } })
      : c.body(null, 200);
  });
}

/**
 * Types a prompt into a hosted session and submits it (the daemon's prompt call), as its chat box
 * does: a sleeping session wakes first, one that works queues it as typing would. Refused, in
 * words (HostedError 409), when it runs in another terminal or shows a screen of Claude Code's own
 * in place of its input box. The chat's send and the master's "Send as mine" both come here.
 */
export async function promptSession(
  db: Db,
  ref: string,
  text: string,
  opts: { socket: string },
): Promise<HostedSession> {
  const row = findHosted(db, ref);
  notElsewhere(row);
  // A screen of Claude Code's own in place of its input box (/config, /login, a question): the
  // text would be typed into it, choosing or searching there. Refused; the page keeps the text.
  if (row.state === 'running' && hasTerminal(row)) {
    const shows = readScreenDialog((await call('read', { id: row.id }, opts)).text);
    if (shows) throw new HostedError(screenRefusal(shows), 409);
  }
  unarchive(db, [row.id]);
  return call('prompt', { id: row.id, text }, opts);
}

/** Running in another terminal (not this daemon's): a prompt here would start a second one. */
export function notElsewhere(row: HostedRow): void {
  if (row.state !== 'running' && row.claudeSessionId && readLive().has(row.claudeSessionId)) {
    throw new HostedError('This session runs in another terminal.', 409);
  }
}

/**
 * Send now: the message interrupts the running turn. Only a session through the Agent SDK takes
 * one; the daemon wakes a sleeping one first. HostedError in words otherwise.
 */
async function sendNow(
  db: Db,
  ref: string,
  text: string,
  opts: { socket: string },
): Promise<ChatPromptResponse> {
  const row = findHosted(db, ref);
  if (hasTerminal(row)) throw new HostedError(NOW_NEEDS_SDK, 409);
  notElsewhere(row);
  unarchive(db, [row.id]);
  const content = [{ type: 'text' as const, text }];
  const sent = await sdkCall(call('sdkSend', { id: row.id, content, priority: 'now' }, opts));
  if (!sent.ok) throw new HostedError(sent.why, 409);
  return { session: await call('get', { id: row.id }, opts), uuid: sent.uuid };
}

export interface ChatBridgeOptions {
  /** The session daemon's socket. */
  socket: string;
  /** Tells the pages that a session's records changed. */
  notify: (sessions: string[]) => void;
  /** Tells the pages one small thing by an event of its own (ChangeHub.tell). */
  tell?: (name: string, data: unknown) => void;
}

/** The chat view's writes, mounted on the terminal bridge (src/server/terminals.ts). */
export function chatBridgeRoutes(
  app: Hono,
  db: Db,
  live: ChatLive,
  { socket, notify, tell }: ChatBridgeOptions,
  body: (req: Request) => Promise<Record<string, unknown>>,
): void {
  const opts = { socket };
  const once = new SendOnce<ChatPromptResponse>();

  // A prompt, typed into the session and submitted (the daemon's prompt call): a sleeping session
  // wakes first, one that works queues it as typing would. Slash commands go as typed. A press's
  // one-time id is typed once: the same id again gets the first answer (src/server/send-once.ts).
  // `now`, for a session through the Agent SDK: the message interrupts the turn (Send now).
  app.post('/api/hosted-sessions/:id/chat/prompt', async (c) => {
    const input = await body(c.req.raw);
    const text = typeof input.text === 'string' ? input.text : '';
    if (!text.trim() || text.length > PROMPT_MAX) {
      return c.json({ error: `expected { text } (at most ${PROMPT_MAX} characters)` }, 400);
    }
    const given = input.sendId ?? null;
    const sendId = typeof given === 'string' && given.length <= SEND_ID_MAX ? given : null;
    if (given !== null && !sendId) {
      return c.json({ error: `expected sendId as text of at most ${SEND_ID_MAX} characters` }, 400);
    }
    if (input.now !== undefined && typeof input.now !== 'boolean') {
      return c.json({ error: 'expected now as true or false' }, 400);
    }
    const row = findHosted(db, c.req.param('id'));
    const sent = await once.run(row.id, sendId, async () => {
      // With where the owner wrote it, kept before it is typed (src/core/sent-from.ts).
      const typed: ChatPromptResponse = await sendAsOwner(
        db,
        row,
        { via: 'prompt', text, from: sentFrom(c, db) },
        async () =>
          input.now === true
            ? await sendNow(db, row.id, text, opts)
            : { session: await promptSession(db, row.id, text, opts) },
      );
      notify(typed.session.claudeSessionId ? [typed.session.claudeSessionId] : []);
      return typed;
    });
    return c.json(sent satisfies ChatPromptResponse);
  });

  // A queued message taken back before Claude reads it. The Agent SDK reads one almost at once,
  // so the daemon mostly refuses, in words.
  app.delete('/api/hosted-sessions/:id/chat/queued/:uuid', async (c) => {
    const uuid = c.req.param('uuid');
    if (!REQUEST_ID.test(uuid)) return c.json({ error: 'no such message' }, 404);
    const row = findHosted(db, c.req.param('id'));
    if (hasTerminal(row)) return c.json({ error: QUEUE_NEEDS_SDK }, 409);
    const back = await sdkCall(call('sdkWithdraw', { id: row.id, uuid }, opts));
    if (!back.ok) return c.json({ error: back.why }, 409);
    return c.json({ withdrawn: true } satisfies ChatWithdrawResponse);
  });

  // A file attached in the box: kept under the data folder, named by the server, checked on its
  // bytes; the page puts its path in the prompt after an @.
  app.post('/api/hosted-sessions/:id/chat/attachments', async (c) => {
    const row = findHosted(db, c.req.param('id'));
    // Read to its end (a client still sending gets no answer), kept only up to the limit.
    const kept: Uint8Array[] = [];
    let size = 0;
    const reader = c.req.raw.body?.getReader();
    for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
      size += part.value.length;
      if (size <= ATTACHMENT_MAX) kept.push(part.value);
    }
    if (size > ATTACHMENT_MAX) {
      return c.json({ error: `Larger than ${ATTACHMENT_MAX >> 20} MB.` }, 413);
    }
    const bytes = new Uint8Array(Buffer.concat(kept));
    let original = '';
    try {
      original = decodeURIComponent(c.req.header('x-vitrine-name') ?? '');
    } catch {
      original = '';
    }
    try {
      // An iPhone's photo is kept as a JPEG, which Claude reads (src/core/heic.ts).
      const file = isHeic(bytes) ? await heicToJpeg(row.id, bytes) : bytes;
      return c.json(saveAttachment(row.id, file, original) satisfies ChatAttachment, 201);
    } catch (error) {
      if (error instanceof AttachmentError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  });

  app.delete('/api/hosted-sessions/:id/chat/attachments/:name', (c) => {
    const row = findHosted(db, c.req.param('id'));
    return c.json({ removed: removeAttachment(row.id, c.req.param('name')) });
  });

  // Stop: Esc, as in the terminal; the daemon interrupts the turn of one without.
  app.post('/api/hosted-sessions/:id/chat/stop', async (c) => {
    const row = findHosted(db, c.req.param('id'));
    if (row.state !== 'running') return c.json({ error: 'The session is not running.' }, 409);
    await call('send', { id: row.id, data: '\x1b' }, opts);
    return c.json({ ok: true });
  });

  // A screen of Claude Code's own that the session shows in place of its input box, which the
  // chat cannot draw: its name, its keys, whether Esc leaves it (src/core/screen-dialog.ts). One
  // without a terminal shows none, and has no box of its own below.
  app.get('/api/hosted-sessions/:id/chat/screen', async (c) => {
    const row = findHosted(db, c.req.param('id'));
    if (row.state !== 'running' || !hasTerminal(row)) {
      return c.json({ dialog: null, at: Date.now() } satisfies ChatScreenResponse);
    }
    const read = await call('read', { id: row.id }, opts);
    return c.json({
      dialog: readScreenDialog(read.text),
      at: Date.now(),
    } satisfies ChatScreenResponse);
  });

  // What is typed in Claude Code's own input box and not sent (the daemon reads its screen).
  app.get('/api/hosted-sessions/:id/chat/draft', async (c) => {
    const row = findHosted(db, c.req.param('id'));
    if (row.state !== 'running' || !hasTerminal(row) || !liveRecordOf(row, readLive())) {
      return c.json({ draft: null } satisfies ChatDraftResponse);
    }
    const read = await call('read', { id: row.id }, opts);
    const draft = read.draft?.trim() ? read.draft : null;
    return c.json({ draft } satisfies ChatDraftResponse);
  });

  // That text taken out of Claude Code's box, for the chat's box (an interrupt put a prompt back
  // there, or the owner moves what they typed in the terminal).
  app.post('/api/hosted-sessions/:id/chat/draft/take', async (c) => {
    const row = findHosted(db, c.req.param('id'));
    if (row.state !== 'running' || !hasTerminal(row) || !liveRecordOf(row, readLive())) {
      return c.json({ draft: null, cleared: true } satisfies ChatDraftTakeResponse);
    }
    const taken = await takeDraft({
      send: async (data) => {
        await call('send', { id: row.id, data }, opts);
      },
      read: async () => (await call('read', { id: row.id }, opts)).draft ?? null,
      pause: () => new Promise((done) => setTimeout(done, REDRAW_MS)),
    });
    return c.json(taken satisfies ChatDraftTakeResponse);
  });

  // Not this prompt: it waits for a person, whatever the setting (Don't accept on its card).
  app.post('/api/hosted-sessions/chat/requests/:request/keep', (c) => {
    const id = c.req.param('request');
    if (!REQUEST_ID.test(id)) return c.json({ error: 'no such request' }, 404);
    return c.json({ kept: live.keep(id) });
  });

  // A hosted session's own switch, "Accept prompts by itself" (src/core/auto-accept.ts). It lets
  // a session act without being asked, so it takes the session's exact id, as the page sends it:
  // never a prefix or a Claude session id that could name another one.
  app.put('/api/hosted-sessions/:id/auto-accept', async (c) => {
    const input = await body(c.req.raw);
    if (typeof input.on !== 'boolean') return c.json({ error: 'expected { on: boolean }' }, 400);
    const row = getHosted(db, c.req.param('id'));
    if (!row) return c.json({ error: `no session ${c.req.param('id')}` }, 404);
    // On while the setting accepts nothing would be kept and do nothing: refused, saying where.
    if (input.on && policyOf(db).kinds === 'nothing') {
      return c.json(
        { error: 'Nothing is accepted yet: choose what in Settings, Permission prompts.' },
        409,
      );
    }
    setAutoAcceptSwitch(db, row.id, input.on);
    // Who asked, kept for the session's Activity and said in the server's log.
    const change = { on: input.on, ...switchAsker(c.req.raw.headers) };
    recordSwitch(db, { hostedId: row.id, sessionId: row.claudeSessionId, ...change });
    console.log(`vitrine: ${switchLine(row, change)}`);
    notify(row.claudeSessionId ? [row.claudeSessionId] : []);
    const autoAccept = hostedAutoAccept(db, [row]).get(row.id) ?? null;
    return c.json({ autoAccept } satisfies { autoAccept: HostedAutoAccept | null });
  });

  // The owner's answer to a held request (src/server/chat-live.ts), by the id the server gave it.
  // The chat view's hooks written into Claude Code's settings.json, posting to this server with
  // this install's secret (what `vitrine hooks install` writes for them; the rest is left as it is).
  // A running session calls them from its next reply on.
  app.post('/api/hosted-sessions/chat/hooks/install', (c) => {
    if (hookBase(listenHost(), listenPort()) === null) {
      return c.json(
        {
          error:
            'This server listens beyond this machine only: Claude Code’s hooks cannot reach it.',
        },
        409,
      );
    }
    try {
      const { changed } = editSettingsFile(
        settingsFile(),
        chatHooksEdit(true, listenHost(), listenPort()),
      );
      return c.json({ ...chatHooksNow(live), changed } satisfies ChatHooksInstallResponse);
    } catch (error) {
      if (error instanceof SettingsError) {
        return c.json({ error: `${settingsFile()}: ${error.message}` }, 409);
      }
      throw error;
    }
  });

  app.post('/api/hosted-sessions/chat/requests/:request', async (c) => {
    const id = c.req.param('request');
    const input = await body(c.req.raw);
    const answer = input.answer;
    if (!REQUEST_ID.test(id) || !answer || typeof answer !== 'object') {
      return c.json({ error: 'expected { answer }' }, 400);
    }
    const asked = live.requests().find((r) => r.id === id);
    // A mode that asks less is the owner's to choose at the Mac, by a card too (sdk/control's rule).
    if (callerOf(c).kind !== 'local') {
      const refused = remoteAnswerRefusal(answer as ChatAnswer, asked?.suggestions);
      if (refused) return c.json({ error: refused }, 403);
    }
    try {
      const result = await live.respond(id, answer as ChatAnswer);
      if (asked && result.outcome === 'answered') noteWord(db, asked.sessionId, sentFrom(c, db));
      return c.json(result satisfies ChatAnswerResponse);
    } catch (error) {
      if (error instanceof ChatAnswerError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  });

  // Saved prompts: the owner's own texts for the box (saved-prompt-routes.ts).
  savedPromptRoutes(app, db, body);
  // The read marks and each session's draft, which follow the owner (follow-routes.ts).
  followRoutes(app, db, (name, data) => tell?.(name, data), body);
}
