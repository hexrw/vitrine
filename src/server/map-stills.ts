// GET /api/map/stills (docs/map.md, "All screens"): what many sessions showed last, for the tiles of
// the map that are not among the twelve followed live (map-previews.ts). Asked every few seconds for
// the tiles in view, so nothing is read that did not change: a transcript is looked at by its size and
// time, a terminal's screen is asked of the session daemon a few at a time, and less often once it
// stands still. Only text, cut to what a tile holds, without what is plainly a secret. On the terminal
// bridge, for its token. A paired device may ask (mac-only.ts); never a linked computer, which has a
// map of its own, nor a Claude Code session (owner-table.ts).
import { statSync } from 'node:fs';
import type { Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { getHosted, type HostedRow, hasTerminal } from '../core/hosted.ts';
import { newestOf, previewItem, screenPart } from '../core/map/preview.ts';
import { stillLines } from '../shared/map-still.ts';
import type { MapStill, MapStillsResponse } from '../shared/types.ts';

export const MAP_STILLS = '/api/map/stills';
/** Sessions in one request. */
export const MOST_STILLS = 100;

/** A screen is asked for again after so long, and once it stood still for a while after longer. */
const SCREEN_MS = 3000;
const STILL_MS = 12_000;
const STILL_AFTER_MS = 20_000;
/** So many screens are asked of the daemon at once: it is busy with the sessions themselves. */
const AT_ONCE = 4;
/** How long until a transcript that is not there is looked for again. */
const SEEK_MS = 5000;
/** Work goes on this long before whoever else waits has a turn. */
const TURN_MS = 8;
/** What nobody asked for since is let go. */
const KEEP_MS = 60_000;

const ASKED = /^([\w-]{1,64})(?:~([\w]{1,16}))?$/;

export interface MapStillsOptions {
  db: Db;
  /** The screen of a running terminal, from the session daemon. */
  read: (id: string) => Promise<{ text: string; cols: number }>;
  /** The transcript of a Claude session; null while there is none. */
  locate: (sessionId: string) => string | null;
  now?: () => number;
}

export interface StillAsked {
  id: string;
  as: 'chat' | 'screen';
  /** What the page has of it. */
  v: string | null;
}

type Shown = Extract<MapStill, { t: 'chat' | 'screen' }>;

/** What is kept of one session. */
interface Kept {
  askedAt: number;
  chat: Shown | null;
  screen: Shown | null;
  /** The transcript it was made of, as it was then. */
  session: string | null;
  path: string | null;
  soughtAt: number;
  size: number;
  mtimeMs: number;
  /** When its screen was last asked for, and when it last was another one. */
  readAt: number;
  changedAt: number;
  reading: Promise<Shown | null> | null;
}

const versionOf = (content: string): string => Bun.hash(content).toString(36);

const breath = () => new Promise<void>((done) => setImmediate(done));

export class MapStills {
  readonly #o: MapStillsOptions;
  readonly #now: () => number;
  readonly #kept = new Map<string, Kept>();
  #busy = 0;
  readonly #queue: (() => void)[] = [];
  /** How often a transcript was read, for the tests. */
  reads = 0;

  constructor(options: MapStillsOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
  }

  /** How many sessions something is kept of. */
  get size(): number {
    return this.#kept.size;
  }

  async of(asked: readonly StillAsked[]): Promise<MapStill[]> {
    const now = this.#now();
    for (const [id, kept] of this.#kept) {
      if (now - kept.askedAt > KEEP_MS) this.#kept.delete(id);
    }
    const found: Promise<MapStill>[] = [];
    let turn = performance.now();
    for (const one of asked) {
      found.push(this.#one(one, now));
      // A hundred transcripts read one after the other would hold up every other answer.
      if (performance.now() - turn > TURN_MS) {
        await breath();
        turn = performance.now();
      }
    }
    return Promise.all(found);
  }

  async #one({ id, as, v }: StillAsked, now: number): Promise<MapStill> {
    try {
      const row = getHosted(this.#o.db, id);
      const still = row && (await this.#still(row, as, now));
      if (!still) return { t: 'none', id };
      return still.v === v ? { t: 'same', id } : still;
    } catch (error) {
      // The store is busy, or a file cannot be read: the others have theirs, and it is asked again.
      console.error('vitrine: a still for the map could not be made:', error);
      return { t: 'none', id };
    }
  }

  async #still(row: HostedRow, as: 'chat' | 'screen', now: number): Promise<Shown | null> {
    const kept: Kept = this.#kept.get(row.id) ?? {
      askedAt: now,
      chat: null,
      screen: null,
      session: null,
      path: null,
      soughtAt: 0,
      size: -1,
      mtimeMs: -1,
      readAt: 0,
      changedAt: now,
      reading: null,
    };
    kept.askedAt = now;
    this.#kept.set(row.id, kept);
    // One asleep has no screen: the daemon would load the whole of it. What it said last is there.
    const screen = row.state === 'running' && hasTerminal(row);
    if (as === 'screen' && screen) {
      return (await this.#screen(kept, row.id, now)) ?? this.#chat(kept, row, now);
    }
    // With no conversation yet the terminal says what it waits for, such as whether to trust a folder.
    return this.#chat(kept, row, now) ?? (screen ? this.#screen(kept, row.id, now) : null);
  }

  #chat(kept: Kept, row: HostedRow, now: number): Shown | null {
    if (kept.session !== row.claudeSessionId) {
      // Another conversation in the same place (/clear), or its first.
      Object.assign(kept, { session: row.claudeSessionId, path: null, soughtAt: 0, size: -1 });
    }
    if (!kept.session) return null;
    if (!kept.path && now - kept.soughtAt >= SEEK_MS) {
      kept.soughtAt = now;
      kept.path = this.#o.locate(kept.session);
    }
    if (!kept.path) return null;
    let file: { size: number; mtimeMs: number };
    try {
      file = statSync(kept.path);
    } catch {
      kept.path = null;
      return null;
    }
    if (kept.size === file.size && kept.mtimeMs === file.mtimeMs) return kept.chat;
    this.reads++;
    const lines = stillLines((newestOf(kept.path) ?? []).map(previewItem));
    kept.size = file.size;
    kept.mtimeMs = file.mtimeMs;
    kept.chat =
      lines.length > 0
        ? { t: 'chat', id: row.id, v: versionOf(JSON.stringify(lines)), lines }
        : null;
    return kept.chat;
  }

  #screen(kept: Kept, id: string, now: number): Promise<Shown | null> {
    if (kept.reading) return kept.reading;
    const every = now - kept.changedAt > STILL_AFTER_MS ? STILL_MS : SCREEN_MS;
    if (kept.screen && now - kept.readAt < every) return Promise.resolve(kept.screen);
    kept.readAt = now;
    kept.reading = this.#inTurn(() => this.#o.read(id))
      .then(({ text, cols }): Shown => {
        const part = screenPart(text);
        const still: Shown = { t: 'screen', id, v: versionOf(`${cols} ${part}`), text: part, cols };
        if (kept.screen?.v !== still.v) kept.changedAt = now;
        kept.screen = still;
        return still;
      })
      // The daemon restarts or the terminal just ended: what was shown stays.
      .catch(() => kept.screen)
      .finally(() => {
        kept.reading = null;
      });
    return kept.reading;
  }

  async #inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (this.#busy >= AT_ONCE) await new Promise<void>((go) => this.#queue.push(go));
    else this.#busy++;
    try {
      return await work();
    } finally {
      // Whoever waits takes the place over, so the count stays.
      const next = this.#queue.shift();
      if (next) next();
      else this.#busy--;
    }
  }
}

/** The sessions a request names; null when it names none, too many, one twice or no id. */
export function stillsAsked(query: {
  chat?: string | undefined;
  screen?: string | undefined;
}): StillAsked[] | null {
  const asked: StillAsked[] = [];
  for (const as of ['chat', 'screen'] as const) {
    for (const one of query[as] ? (query[as] as string).split(',') : []) {
      const found = ASKED.exec(one);
      if (!found?.[1] || asked.length === MOST_STILLS) return null;
      asked.push({ id: found[1], as, v: found[2] ?? null });
    }
  }
  return asked.length > 0 && new Set(asked.map((a) => a.id)).size === asked.length ? asked : null;
}

export function mapStillRoutes(app: Hono, stills: MapStills): void {
  app.get(MAP_STILLS, async (c) => {
    const asked = stillsAsked({ chat: c.req.query('chat'), screen: c.req.query('screen') });
    if (!asked) {
      return c.json(
        { error: `expected chat and screen as ids of 1 to ${MOST_STILLS} different sessions` },
        400,
      );
    }
    const answer: MapStillsResponse = { stills: await stills.of(asked) };
    return c.json(answer, 200, { 'Cache-Control': 'no-store' });
  });
}
