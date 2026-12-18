// The watch: after the owner (Send as mine) or a pressed card types into a session from the master
// chat, the chat follows that session until its turn ends, then posts its reply as a note (the
// first 600 characters), with no model call. A question it asks the owner meanwhile is posted too.
// A watch ends at the turn's end, when the session goes, or after WATCH_MS. Watches are rows, so
// they go on after a restart.
import type { Db } from '../../core/db.ts';
import { hostedReplies } from '../../core/replies.ts';
import { timed } from '../../core/timed.ts';
import type { HostedSession, MasterNote, MasterTarget } from '../../shared/types.ts';
import { hostedState } from '../helper/tools.ts';
import { addWatch, getAction, openWatches, updateWatch, type WatchRow } from './store.ts';

export const WATCH_MS = 2 * 3_600_000;
export const REPLY_CHARS = 600;
/** How often the watched sessions are read while any is watched. */
const EVERY_MS = 3000;
/** A status that changed this long after the send counts as the turn having begun. */
const SETTLE_MS = 1500;

export interface WatchOptions {
  db: Db;
  now: () => number;
  hosted: () => Promise<HostedSession[]>;
  /** The newest reply written at or after `since`, or null. */
  reply?: (hostedId: string, since: number) => { text: string; at: number } | null;
  /** Posts a note into the current conversation. */
  post: (note: MasterNote) => void;
  everyMs?: number;
}

const clip = (text: string, max: number) => {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

function lastReply(db: Db, hostedId: string, since: number): { text: string; at: number } | null {
  try {
    const found = hostedReplies(db, hostedId, 3).replies.find((r) => (r.at ?? 0) >= since);
    return found ? { text: found.text, at: found.at ?? since } : null;
  } catch {
    return null;
  }
}

export class Watches {
  readonly #o: WatchOptions;
  #timer: ReturnType<typeof setInterval> | null = null;
  #ticking = false;

  constructor(options: WatchOptions) {
    this.#o = options;
  }

  /** Follows the sessions watched before a restart. */
  resume(): void {
    if (openWatches(this.#o.db).length > 0) this.#arm();
  }

  start(target: MasterTarget, actionId: string | null, messageId: string | null): void {
    const since = this.#o.now();
    addWatch(this.#o.db, {
      hostedId: target.hosted,
      title: target.title,
      actionId,
      messageId,
      since,
      until: since + WATCH_MS,
    });
    this.#arm();
  }

  watching(): { hosted: string; title: string; since: number }[] {
    return openWatches(this.#o.db).map((w) => ({
      hosted: w.hostedId,
      title: w.title ?? w.hostedId,
      since: w.since,
    }));
  }

  #arm(): void {
    if (this.#timer) return;
    this.#timer = setInterval(
      () => void timed('master watch', () => this.tick()),
      this.#o.everyMs ?? EVERY_MS,
    );
    // A watch never keeps the process alive by itself.
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Reads every watched session once; posts what ended or asked. */
  async tick(): Promise<void> {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      const open = openWatches(this.#o.db);
      if (open.length === 0) {
        this.stop();
        return;
      }
      let sessions: HostedSession[];
      try {
        sessions = await this.#o.hosted();
      } catch {
        return;
      }
      const byId = new Map(sessions.map((s) => [s.id, s]));
      for (const w of open) this.#check(w, byId.get(w.hostedId) ?? null);
      if (openWatches(this.#o.db).length === 0) this.stop();
    } finally {
      this.#ticking = false;
    }
  }

  #check(w: WatchRow, h: HostedSession | null): void {
    const { db } = this.#o;
    const now = this.#o.now();
    const target: MasterTarget = {
      hosted: w.hostedId,
      title: w.title ?? h?.title ?? w.hostedId,
      project: h?.project?.name ?? null,
    };
    // A note about a send from a card is shown under that card.
    const post = (note: MasterNote) => {
      const card = w.actionId ? (getAction(db, w.actionId)?.cardId ?? null) : null;
      this.#o.post(card ? { ...note, card } : note);
    };
    const end = (state: string, note: MasterNote | null) => {
      updateWatch(db, w.id, { state, endedAt: now });
      if (note) post(note);
    };
    if (!h) {
      end('gone', { kind: 'ended', target, text: 'the session is gone', at: now });
      return;
    }
    const busy = h.state === 'running' && h.status === 'busy';
    if (busy && w.busyAt === null) {
      updateWatch(db, w.id, { busyAt: now });
      w.busyAt = now;
    }
    // A question, a permission, a plan or the folder trust dialog it waits on (as the sessions list
    // says needs you): posted once per time it starts waiting, once when that time is unknown.
    if (h.state === 'running' && hostedState(h) === 'needs-you') {
      const since = h.statusAt ?? w.since;
      if (w.askedAt === null || w.askedAt < since) {
        updateWatch(db, w.id, { askedAt: now });
        post({
          kind: 'question',
          target,
          text: clip(
            h.waitingFor ??
              h.dialogText ??
              (h.dialog === 'trust' ? 'It asks whether to trust its folder.' : 'It waits on you.'),
            REPLY_CHARS,
          ),
          at: now,
        });
      }
    }
    const idle = h.state === 'running' && h.status === 'idle';
    const halted = idle || h.state !== 'running';
    const reply = halted
      ? (this.#o.reply ?? ((id, since) => lastReply(db, id, since)))(w.hostedId, w.since)
      : null;
    // The turn has begun when the watch saw it busy, when its status changed well after the send,
    // or when it wrote a reply dated after the send: a turn that began and ended between two checks.
    // A status alone, or a reply from before the send, is no proof the prompt was taken.
    const begun =
      w.busyAt !== null ||
      (h.statusAt ?? 0) > w.since + SETTLE_MS ||
      (reply !== null && reply.at > w.since);
    const stopped = h.state !== 'running' && begun;
    if (halted && begun) {
      end(
        'replied',
        reply
          ? { kind: 'reply', target, text: clip(reply.text, REPLY_CHARS), at: reply.at }
          : {
              kind: 'ended',
              target,
              text: stopped ? 'it stopped without a reply' : 'its turn ended without a reply',
              at: now,
            },
      );
      return;
    }
    if (now > w.until) {
      end('expired', {
        kind: 'ended',
        target,
        text: 'no reply within two hours; it is no longer watched',
        at: now,
      });
    }
  }
}
