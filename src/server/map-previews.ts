// GET /api/map/previews (docs/map.md): what the sessions nearest on the map show, live. One stream for
// a page, at most twelve sessions, each as its chat or as its terminal's last rows. All reading is done
// for a stream that is open and ends with it: nobody looks, nothing is read. On the terminal bridge, for
// its token: a preview holds a screen, as a terminal does. A paired device may follow it (mac-only.ts);
// never a linked computer, which has a map of its own, nor a Claude Code session (owner-table.ts).
import type { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { getHosted, type HostedRow, hasTerminal } from '../core/hosted.ts';
import { endOfText, MOST_PREVIEWS, previewItem, screenPart, Tails } from '../core/map/preview.ts';
import { unlanded } from '../shared/chat.ts';
import type { ChatItem, ChatLiveState, MapPreviewEvent } from '../shared/types.ts';

export const MAP_PREVIEWS = '/api/map/previews';

/** A chat is looked at so often, and sent at most as often. */
const LOOK_MS = 500;
/** A terminal's screen, while it changes and once it has been still for a while. */
const SCREEN_MS = 1000;
const STILL_MS = 3000;
const STILL_AFTER_MS = 10_000;
/** How long until a transcript that is not there is looked for again. */
const SEEK_MS = 5000;
const PING_MS = 20_000;
/** So many lines may wait for a slow connection before the next ones are left out. */
const BACKLOG = 24;
/** Streams open at once: a browser holds one for a tab with the map, four of any kind in all. */
export const MOST_STREAMS = 8;

const ID = /^[\w-]{1,64}$/;

export interface MapPreviewsOptions {
  db: Db;
  live: {
    state(sessionId: string): Pick<ChatLiveState, 'working' | 'messages'>;
    subscribe(sessionId: string, fn: () => void): () => void;
  };
  /** The screen of a running terminal, from the session daemon. */
  read: (id: string) => Promise<{ text: string; cols: number }>;
  /** The transcript of a Claude session; null while there is none. */
  locate: (sessionId: string) => string | null;
  now?: () => number;
  /** Calls `fn` every `ms` until the returned function is called (a test has a clock of its own). */
  every?: (ms: number, fn: () => void) => () => void;
}

const everyMs = (ms: number, fn: () => void): (() => void) => {
  const timer = setInterval(fn, ms);
  return () => clearInterval(timer);
};

export interface PreviewsAsked {
  chat: readonly string[];
  screen: readonly string[];
}

interface Follower {
  send: (event: MapPreviewEvent) => void;
  /** Whether the connection takes more now; what changed meanwhile is sent at the next look. */
  ready?: () => boolean;
  /** Too many newer streams are open: this one is over, and its page asks again. */
  end?: () => void;
}

/** One session of one stream. */
interface Seen {
  id: string;
  as: 'chat' | 'screen';
  /** The line sent last. */
  sent: string | null;
  /** The items it was made of, and whether Claude wrote since. */
  items: readonly ChatItem[] | null;
  wrote: boolean;
  session: string | null;
  path: string | null;
  soughtAt: number;
  unsubscribe: () => void;
  reading: boolean;
  readAt: number;
  changedAt: number;
}

export class MapPreviews {
  readonly tails = new Tails();
  readonly #o: MapPreviewsOptions;
  readonly #now: () => number;
  /** The sessions of every open stream, the oldest first, and what ends it. */
  readonly #open = new Map<Map<string, Seen>, () => void>();

  constructor(options: MapPreviewsOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
  }

  /** How many streams are open now. */
  get streams(): number {
    return this.#open.size;
  }

  /** Sends what these sessions show, now and as it changes, until the returned function is called. */
  follow(asked: PreviewsAsked, to: Follower): () => void {
    const seen = new Map<string, Seen>();
    for (const as of ['chat', 'screen'] as const) {
      for (const id of asked[as]) {
        seen.set(id, {
          id,
          as,
          sent: null,
          items: null,
          wrote: false,
          session: null,
          path: null,
          soughtAt: 0,
          unsubscribe: () => {},
          reading: false,
          readAt: 0,
          changedAt: this.#now(),
        });
      }
    }
    const look = () => {
      if (to.ready && !to.ready()) return;
      for (const one of seen.values()) {
        try {
          this.#look(one, to, seen);
        } catch (error) {
          // The store is busy, or a file cannot be read: the others go on, and it is looked at again.
          console.error('vitrine: a preview for the map could not be made:', error);
        }
      }
    };
    const rest = (this.#o.every ?? everyMs)(LOOK_MS, look);
    const stop = () => {
      if (!this.#open.delete(seen)) return;
      rest();
      for (const one of seen.values()) one.unsubscribe();
      this.#letGo();
    };
    this.#open.set(seen, () => {
      stop();
      to.end?.();
    });
    if (this.#open.size > MOST_STREAMS) this.#open.values().next().value?.();
    look();
    return stop;
  }

  /** Only the transcripts an open stream shows stay in memory. */
  #letGo(): void {
    const paths = new Set<string>();
    for (const seen of this.#open.keys())
      for (const { path } of seen.values()) if (path) paths.add(path);
    this.tails.keepOnly(paths);
  }

  #look(one: Seen, to: Follower, seen: Map<string, Seen>): void {
    const row = getHosted(this.#o.db, one.id);
    const screen = row?.state === 'running' && hasTerminal(row);
    const items = row && !(one.as === 'screen' && screen) ? this.#items(one, row) : null;
    if (items) this.#chat(one, to, items);
    // Also with no conversation yet: the terminal says what it waits for, such as whether to trust
    // a folder. One asleep is not asked: the daemon would load its whole screen for it.
    else if (screen) this.#screen(one, to, seen);
    else this.#say(one, to, { t: 'none', id: one.id });
  }

  #items(one: Seen, row: HostedRow): readonly ChatItem[] | null {
    const now = this.#now();
    if (one.session !== row.claudeSessionId) {
      // Another conversation in the same place (/clear), or its first.
      one.unsubscribe();
      one.session = row.claudeSessionId;
      one.path = null;
      one.soughtAt = 0;
      one.unsubscribe = one.session
        ? this.#o.live.subscribe(one.session, () => {
            one.wrote = true;
          })
        : () => {};
    }
    if (!one.session) return null;
    if (!one.path && now - one.soughtAt >= SEEK_MS) {
      one.soughtAt = now;
      one.path = this.#o.locate(one.session);
    }
    const items = one.path ? this.tails.of(one.path) : null;
    if (!items) one.path = null;
    return items;
  }

  #chat(one: Seen, to: Follower, items: readonly ChatItem[]): void {
    if (one.items === items && !one.wrote && one.sent !== null) return;
    one.items = items;
    const live = one.session ? this.#o.live.state(one.session) : null;
    const writing = live
      ? unlanded(live.messages, items, { now: this.#now(), busy: live.working }).at(-1)
      : undefined;
    // Looked at again while it is written: words that never reach the transcript end by their age.
    one.wrote = writing !== undefined;
    this.#say(one, to, {
      t: 'chat',
      id: one.id,
      items: items.map(previewItem),
      writing: writing ? { id: writing.id, text: endOfText(writing.text) } : null,
    });
  }

  #screen(one: Seen, to: Follower, seen: Map<string, Seen>): void {
    const now = this.#now();
    const every = now - one.changedAt > STILL_AFTER_MS ? STILL_MS : SCREEN_MS;
    if (one.reading || (one.readAt > 0 && now - one.readAt < every)) return;
    one.reading = true;
    one.readAt = now;
    this.#o
      .read(one.id)
      .then(({ text, cols }) => {
        if (!this.#open.has(seen)) return;
        one.items = null;
        const said = this.#say(one, to, {
          t: 'screen',
          id: one.id,
          text: screenPart(text),
          cols,
        });
        if (said) one.changedAt = now;
      })
      // The daemon restarts or the terminal just ended: what was shown stays.
      .catch(() => {})
      .finally(() => {
        one.reading = false;
      });
  }

  /** Sends a line unless it says what the last one of this session said. */
  #say(one: Seen, to: Follower, event: MapPreviewEvent): boolean {
    const line = JSON.stringify(event);
    if (line === one.sent) return false;
    one.sent = line;
    to.send(event);
    return true;
  }
}

/** The sessions a request names; null when it names none, too many, one twice or no id. */
export function previewsAsked(query: {
  chat?: string | undefined;
  screen?: string | undefined;
}): PreviewsAsked | null {
  const ids = (list: string | undefined) => (list ? list.split(',') : []);
  const asked = { chat: ids(query.chat), screen: ids(query.screen) };
  const all = [...asked.chat, ...asked.screen];
  const good = all.length > 0 && all.length <= MOST_PREVIEWS && all.every((id) => ID.test(id));
  return good && new Set(all).size === all.length ? asked : null;
}

export function mapPreviewRoutes(app: Hono, previews: MapPreviews): void {
  app.get(MAP_PREVIEWS, (c) => {
    const asked = previewsAsked({ chat: c.req.query('chat'), screen: c.req.query('screen') });
    if (!asked) {
      return c.json(
        { error: `expected chat and screen as ids of 1 to ${MOST_PREVIEWS} different sessions` },
        400,
      );
    }
    const encoder = new TextEncoder();
    let stop = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: MapPreviewEvent) => {
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            stop();
          }
        };
        const ping = setInterval(() => send({ t: 'ping' }), PING_MS);
        let leave = () => {};
        stop = () => {
          clearInterval(ping);
          leave();
        };
        leave = previews.follow(asked, {
          send,
          ready: () => (controller.desiredSize ?? 0) > -BACKLOG,
          end: () => {
            stop();
            try {
              controller.close();
            } catch {
              // Closed already.
            }
          },
        });
      },
      cancel() {
        stop();
      },
    });
    c.req.raw.signal.addEventListener('abort', () => stop());
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  });
}
