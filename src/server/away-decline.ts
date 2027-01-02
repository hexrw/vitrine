// Declines the permission prompts nobody answers while the person is away (docs/chat.md, "Declining
// while you are away"), so that a session goes on with what needs no permission. Off by default. The
// answer goes the way the card's Deny goes (ChatLive.respond), with why in the words Claude reads.
// The Inbox says what was declined; the owner's Allow there lets the session make that one call
// again (src/core/refusals.ts) and tells it so.
//
// Never a question or a plan, never a prompt the setting would accept by itself or that the owner
// chose to keep (Don't accept), never while the person is here or near, or their presence cannot be
// read, never in a session somebody looked at a moment ago, on a phone say, and only in sessions
// Vitrine runs. Claude Code lets go of a prompt in a terminal after ten minutes, and then nobody but
// the terminal can answer it: it is declined just before that when the setting's time is longer.
import type { Context, Hono } from 'hono';
import { cannotSendNow, hostedFor, type PromptSender } from '../core/answers.ts';
import { verdictFor } from '../core/auto-accept.ts';
import type { Db } from '../core/db.ts';
import { wholeTarget } from '../core/desktop.ts';
import { getHosted } from '../core/hosted.ts';
import { lookedAt } from '../core/inbox.ts';
import { unarchive } from '../core/lifecycle.ts';
import { allowedPrompt, declinedText, NOT_WHOLE, tellDeclined } from '../core/refusal-notices.ts';
import { declinedById, grantDeclined, mayAllow, ungrant } from '../core/refusals.ts';
import { getSettings } from '../core/settings.ts';
import type { ChatRequest, DeclinedAllowResponse, PresenceWord } from '../shared/types.ts';
import type { ChatLive } from './chat-live.ts';

const MINUTE = 60_000;
const LOOK_MS = 15_000;
/** This long before a prompt is let go of, so that a look or two may come late. */
export const BEFORE_END_MS = 40_000;
/** Somebody read the session this recently: they may be about to answer. */
const LOOKED_MS = 2 * MINUTE;

/** When a held request is declined: after the setting's minutes, or just before its hold ends. */
export const declinesAt = (request: Pick<ChatRequest, 'at' | 'until'>, minutes: number): number =>
  Math.min(request.at + minutes * MINUTE, request.until - BEFORE_END_MS);

export interface AwayDeclineOptions {
  db: Db;
  chat: Pick<ChatLive, 'requests' | 'callOf' | 'respond'>;
  /** How near the person is, read only when a prompt has waited its time. */
  presence: () => Promise<{ word: PresenceWord }>;
  sender: PromptSender;
  notify: (sessions?: readonly string[]) => void;
  now?: () => number;
}

export class AwayDecline {
  readonly #options: AwayDeclineOptions;
  readonly #now: () => number;
  #timer: ReturnType<typeof setInterval> | null = null;
  #looking = false;

  constructor(options: AwayDeclineOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  start(everyMs = LOOK_MS): void {
    this.#timer ??= setInterval(() => {
      this.look().catch((error: unknown) =>
        console.error('vitrine: a prompt nobody answered could not be declined:', error),
      );
    }, everyMs);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** One look; returns the requests declined. */
  async look(): Promise<string[]> {
    const { db, chat, presence } = this.#options;
    const settings = getSettings(db);
    if (settings.declineUnanswered !== true || this.#looking) return [];
    const minutes = settings.declineAfterMinutes ?? 15;
    const except = settings.declineExcept ?? [];
    const over = chat
      .requests()
      .filter((r) => declinesAt(r, minutes) <= this.#now() && this.#mayDecline(r, except));
    if (over.length === 0) return [];
    this.#looking = true;
    try {
      const { word } = await presence();
      if (word !== 'away' && word !== 'nobody') return [];
      const declined: string[] = [];
      for (const request of over) if (await this.#decline(request)) declined.push(request.id);
      return declined;
    } finally {
      this.#looking = false;
    }
  }

  #mayDecline(request: ChatRequest, except: readonly string[]): boolean {
    const { db, chat } = this.#options;
    // `auto` null: it was to be accepted, and the owner chose Don't accept.
    if (request.kind !== 'permission' || request.auto !== undefined) return false;
    const hosted = hostedFor(db, request.sessionId);
    if (!hosted || except.includes(hosted.id)) return false;
    if (this.#now() - lookedAt(db, request.sessionId) < LOOKED_MS) return false;
    const call = chat.callOf(request.id);
    if (!call) return false;
    const { tool, input, cwd } = call;
    const asked = { session_id: request.sessionId, tool_name: tool, tool_input: input, cwd };
    return !verdictFor(db, asked).accept;
  }

  async #decline(request: ChatRequest): Promise<boolean> {
    const { db, chat, notify } = this.#options;
    const call = chat.callOf(request.id);
    if (!call) return false;
    const waited = Math.max(1, Math.round((this.#now() - request.at) / MINUTE));
    const message = declinedText(waited);
    const answer = await chat.respond(request.id, { kind: 'deny', message }, { away: true });
    if (answer.outcome !== 'answered') return false;
    const { sessionId } = request;
    const hostedId = hostedFor(db, sessionId)?.id ?? null;
    const declined = { sessionId, hostedId, ...call };
    tellDeclined(db, declined, wholeTarget(request), waited, notify, this.#now());
    return true;
  }

  /**
   * The owner allows a declined call: the session is told, woken when it sleeps, and that very call
   * runs once without asking. Null when done, else why not, in words.
   */
  async allow(id: string): Promise<{ status: 404 | 409; error: string } | null> {
    const { db, sender, notify } = this.#options;
    const row = declinedById(db, id);
    if (!row) return { status: 404, error: 'It is allowed already, or no longer known.' };
    if (!mayAllow(row)) return { status: 409, error: NOT_WHOLE };
    const hosted = row.hostedId ? getHosted(db, row.hostedId) : null;
    const why = cannotSendNow(hosted, false);
    if (why || !hosted) return { status: 409, error: `The session cannot be told: ${why}.` };
    // Before the session hears of it: it may make the call at once.
    grantDeclined(db, row, this.#now());
    try {
      unarchive(db, [hosted.id]);
      await sender.prompt(hosted.id, allowedPrompt(row));
    } catch (error) {
      ungrant(db, row);
      const reason = error instanceof Error ? error.message : String(error);
      return { status: 409, error: `The session could not be told: ${reason}` };
    }
    notify([row.sessionId]);
    return null;
  }
}

/** The owner's Allow for a declined prompt, on the terminals bridge's app so it gets its checks. */
export function awayDeclineRoutes(app: Hono, decline: Pick<AwayDecline, 'allow'>): void {
  app.post('/api/hosted-sessions/declined/:id/allow', async (c: Context) => {
    const refused = await decline.allow(c.req.param('id') ?? '');
    if (refused) return c.json({ error: refused.error }, refused.status);
    return c.json({ allowed: true } satisfies DeclinedAllowResponse);
  });
}
