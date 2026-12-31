// What only a running session through the Agent SDK takes from the page (docs/sessions.md, "The
// server"), on the terminal bridge (src/server/terminals.ts):
//
//   POST /api/hosted-sessions/:id/sdk/control  its permission mode or its model, from now on
//   POST /api/hosted-sessions/:id/sdk/send     a prompt with images, as the SDK's content blocks
//   GET  /api/hosted-sessions/:id/context      what fills its context, as Claude Code counts it
//
// A session in a terminal is refused in words, and the session daemon's own refusals go through as
// they are (409). A paired device may use both, but puts a session only in a mode that asks more
// (remoteModeRefusal, src/shared/sdk-control.ts); nobody puts one in bypassPermissions.
import type { Hono } from 'hono';
import { attachmentImage, attachmentSize } from '../core/attachments.ts';
import { contextParts } from '../core/context-parts.ts';
import type { Db } from '../core/db.ts';
import { findHosted, HostedError, hasTerminal } from '../core/hosted.ts';
import { unarchive } from '../core/lifecycle.ts';
import { call } from '../daemon/client.ts';
import { MODEL_NAME } from '../daemon/protocol.ts';
import {
  imagesRefusal,
  isSessionMode,
  PROMPT_IMAGE_TYPES,
  PROMPT_IMAGES,
  remoteModeRefusal,
  toSdkMode,
} from '../shared/sdk-control.ts';
import { CLAUDE_DEFAULT, SDK_NO_BYPASS } from '../shared/start-options.ts';
import type {
  ChatPromptResponse,
  SdkContentBlock,
  SdkControlArgs,
  SdkControlCall,
  SdkControlResponse,
  SessionContextParts,
} from '../shared/types.ts';
import { notElsewhere, PROMPT_MAX } from './chat-routes.ts';
import { callerOf } from './gate.ts';
import { sdkCall } from './sdk-sessions.ts';
import { SEND_ID_MAX, SendOnce } from './send-once.ts';

/** Why a terminal's mode and model are not changed from the page. */
export const CONTROL_NEEDS_SDK =
  'Only a session through the Agent SDK changes its mode or model from here; in a terminal, use Shift+Tab or /model there.';
/** Why images do not go to a session in a terminal as such. */
export const IMAGES_NEED_SDK =
  'Images go as they are only to a session through the Agent SDK; in a terminal, a message names them by their path.';
/** An image the message names is not kept (any more), or is no image. */
export const NO_SUCH_IMAGE = 'An image of this message is not kept here any more: attach it again.';

/** How long a session may take to say what fills its context. */
const CONTEXT_MS = 15_000;

export interface SdkControlRoutesOptions {
  /** The session daemon's socket. */
  socket: string;
  /** Tells the pages that a session's records changed. */
  notify: (sessions: string[]) => void;
}

/** The daemon's call for a control the page asked for; a string says why it is not one. */
function controlOf(method: unknown, value: unknown): SdkControlCall | string {
  if (method === 'setPermissionMode') {
    return isSessionMode(value)
      ? { method, args: [toSdkMode(value)] }
      : 'expected value as manual, plan, acceptEdits or auto';
  }
  if (method === 'setModel') {
    if (value === CLAUDE_DEFAULT) return { method, args: [null] };
    return typeof value === 'string' && MODEL_NAME.test(value)
      ? { method, args: [value] }
      : 'expected value as a model name, or default';
  }
  return 'expected method as setPermissionMode or setModel';
}

/** The message's blocks: its text (when there is any), then its images in their order. */
function blocksOf(id: string, text: string, names: readonly string[]): SdkContentBlock[] {
  const sizes = names.map((name) => {
    const size = attachmentSize(id, name);
    if (size === null) throw new HostedError(NO_SUCH_IMAGE, 409);
    return size;
  });
  // Before any of them is read.
  const why = imagesRefusal(sizes);
  if (why) throw new HostedError(`${why}.`, 400);
  const images = names.map((name) => {
    const image = attachmentImage(id, name);
    const type = PROMPT_IMAGE_TYPES.find((t) => t === image?.type);
    if (!image || !type) throw new HostedError(NO_SUCH_IMAGE, 409);
    return { type, bytes: image.bytes };
  });
  return [
    ...(text.trim() ? [{ type: 'text' as const, text }] : []),
    ...images.map(({ type, bytes }) => ({
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: type, data: bytes.toString('base64') },
    })),
  ];
}

export function sdkControlRoutes(
  app: Hono,
  db: Db,
  { socket, notify }: SdkControlRoutesOptions,
  body: (req: Request) => Promise<Record<string, unknown>>,
): void {
  const opts = { socket };
  const once = new SendOnce<ChatPromptResponse>();
  const changed = (claudeSessionId: string | null) =>
    notify(claudeSessionId ? [claudeSessionId] : []);

  // Asked only of a session that can say it: the summary is what Claude Code knows already, with no
  // request to the API. Any other session gets why not, never an estimate.
  app.get('/api/hosted-sessions/:id/context', async (c) => {
    const row = findHosted(db, c.req.param('id'));
    const unknown = (why: 'terminal' | 'asleep' | 'failed', error?: string) =>
      c.json({ known: false, why, ...(error ? { error } : {}) } satisfies SessionContextParts);
    if (hasTerminal(row)) return unknown('terminal');
    if (row.state !== 'running') return unknown('asleep');
    try {
      const args: SdkControlArgs['getContextUsage'] = [{ detail: 'summary' }];
      const asked = { id: row.id, method: 'getContextUsage' as const, args };
      const done = await sdkCall(call('sdkControl', asked, { ...opts, timeoutMs: CONTEXT_MS }));
      if (!done.ok) return unknown('failed', done.why);
      const read = contextParts(done.value);
      if (!read) return unknown('failed');
      return c.json({ known: true, ...read, at: Date.now() } satisfies SessionContextParts);
    } catch (error) {
      return unknown('failed', error instanceof Error ? error.message : String(error));
    }
  });

  app.post('/api/hosted-sessions/:id/sdk/control', async (c) => {
    const { method, value } = await body(c.req.raw);
    const row = findHosted(db, c.req.param('id'));
    if (method === 'setPermissionMode' && value === 'bypassPermissions') {
      return c.json({ error: SDK_NO_BYPASS }, 409);
    }
    const control = controlOf(method, value);
    if (typeof control === 'string') return c.json({ error: control }, 400);
    if (method === 'setPermissionMode' && isSessionMode(value) && callerOf(c).kind !== 'local') {
      const refused = remoteModeRefusal(value);
      if (refused) return c.json({ error: refused }, 403);
    }
    if (hasTerminal(row)) return c.json({ error: CONTROL_NEEDS_SDK }, 409);
    const done = await sdkCall(call('sdkControl', { id: row.id, ...control }, opts));
    if (!done.ok) return c.json({ error: done.why }, 409);
    changed(row.claudeSessionId);
    return c.json({ ok: true } satisfies SdkControlResponse);
  });

  // A prompt with images: the box's files, uploaded before (POST .../chat/attachments) and named
  // here. As the prompt route: a press's one-time id is sent once, a sleeping session wakes first
  // (the daemon's sdkSend), `now` interrupts the turn.
  app.post('/api/hosted-sessions/:id/sdk/send', async (c) => {
    const input = await body(c.req.raw);
    const text = typeof input.text === 'string' ? input.text : '';
    const given: unknown[] = Array.isArray(input.images) ? input.images : [];
    const images = given.filter((name): name is string => typeof name === 'string');
    if (images.length < given.length || (input.images != null && !Array.isArray(input.images))) {
      return c.json({ error: 'expected images as the names of attached images' }, 400);
    }
    if ((!text.trim() && images.length === 0) || text.length > PROMPT_MAX) {
      return c.json({ error: `expected { text, images } (at most ${PROMPT_MAX} characters)` }, 400);
    }
    if (images.length > PROMPT_IMAGES.count) {
      return c.json({ error: `${imagesRefusal(images.map(() => 0))}.` }, 400);
    }
    const sendId = input.sendId ?? null;
    if (sendId !== null && (typeof sendId !== 'string' || sendId.length > SEND_ID_MAX)) {
      return c.json({ error: `expected sendId as text of at most ${SEND_ID_MAX} characters` }, 400);
    }
    if (input.now !== undefined && typeof input.now !== 'boolean') {
      return c.json({ error: 'expected now as true or false' }, 400);
    }
    const row = findHosted(db, c.req.param('id'));
    if (hasTerminal(row)) return c.json({ error: IMAGES_NEED_SDK }, 409);
    const answer = await once.run(row.id, sendId, async (): Promise<ChatPromptResponse> => {
      notElsewhere(row);
      const content = blocksOf(row.id, text, images);
      unarchive(db, [row.id]);
      const priority = input.now === true ? 'now' : 'next';
      const sent = await sdkCall(call('sdkSend', { id: row.id, content, priority }, opts));
      if (!sent.ok) throw new HostedError(sent.why, 409);
      const session = await call('get', { id: row.id }, opts);
      changed(session.claudeSessionId);
      return { session, uuid: sent.uuid };
    });
    return c.json(answer satisfies ChatPromptResponse);
  });
}
