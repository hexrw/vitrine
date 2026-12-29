// This computer's side of its links (docs/computers.md, "Live"): for each linked computer it may
// call, one event stream. While a page is open here and a minute after, on `change` it asks for that
// computer's board and what waits there again, at most once a second, and tells its own pages with
// `only: ['computers']`, so they ask nothing else again. The rest of the time the stream is quiet:
// on `waits` it asks what waits there, and nothing else.
//
// The waits of both, and what ends a line, are modes.ts's; a line that ended is tried again at once
// when this computer wakes from sleep, a page is opened, or the other computer calls here. One that
// refuses the key is asked again every 5 minutes.
//
// With no computer linked nothing here runs: no timer, no request (tests/link-client.test.ts).

import { knownComputerId } from '../../core/computer.ts';
import { keyDue } from '../../core/computer-keys.ts';
import {
  isKey,
  isLevel,
  keyHeader,
  linkedComputers,
  linkKey,
  linkKeyMadeAt,
  recordComputerAction,
  saveLinkKey,
  updateComputer,
} from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import type {
  ComputerLevel,
  LinkedComputerState,
  LinkedSession,
  LinkMine,
} from '../../shared/types.ts';
import type { ChangeHub } from '../app.ts';
import { LINK_PREFIX } from '../computer-may.ts';
import { dropKept, type HeardMine, type Kept, readBoard, readKept, writeKept } from './heard.ts';
import { readMine } from './heard-mine.ts';
import {
  againIn,
  GAP_MS,
  isSilent,
  LINGER_MS,
  type LineMode,
  leadsNowhere,
  modeAt,
  sleptSince,
  WAITS,
} from './modes.ts';
import { LEVEL_HEADER } from './paths.ts';
import { NOT_YET } from './routes.ts';
import { type AskOptions, askOther, type LinkFetch, NoAnswer, readJson } from './wire.ts';

export const REFUSED_AGAIN_MS = 5 * 60_000;
export const ASK_EVERY_MS = 1_000;
/** After an answer that did not come on a line that stands. */
const ASK_AGAIN_MS = 5_000;
const CONNECT_MS = 10_000;
/** How often the age of a key is looked at while its line is live. */
const KEY_LOOK_MS = 60 * 60_000;
const BOARD_MS = 15_000;
/** The most of one event that is read. */
const EVENT_MAX = 256 * 1024;

export interface LinkView {
  state: LinkedComputerState;
  /** When its rows were last known to be right; null while they are (`live`), or never were. */
  seenAt: number | null;
  /** Why it is refused, or cannot be reached. */
  why: string | null;
  daemon: boolean;
  sessions: LinkedSession[];
  /** What this computer may do there, as it last said; null when it did not (an older one, or none). */
  levelThere: ComputerLevel | null;
}

/** What waits for the person there, as last heard. */
export interface MineView extends Pick<LinkView, 'state' | 'seenAt' | 'why' | 'levelThere'> {
  ahead: number;
  said: LinkMine | null;
}

/** What others do with a line: the shared rows (shared.ts), the notifications (notices.ts, held-back.ts). */
export interface LineHears {
  /** What waits there is another list than it was; `before` null: heard for the first time. */
  mine?: (id: string, before: LinkMine | null, after: LinkMine) => void;
  /** It is live, or this computer may do more there than it knew. */
  live?: (id: string) => void;
  /** That computer has shared rows up to this place. */
  shared?: (id: string, to: number) => void;
  /** The person is at that computer, which tells them what waits here; false: no longer, or its line ended. */
  tells?: (id: string, on: boolean) => void;
}

export interface LinkClientOptions {
  db: Db;
  hub: Pick<ChangeHub, 'pages' | 'onClients' | 'notify'>;
  fetch?: LinkFetch;
  now?: () => number;
  /** Tests make them short. */
  againMs?: readonly number[];
  lingerMs?: number;
  gapMs?: number;
  askEveryMs?: number;
  lookMs?: number;
}

/** One linked computer's line. */
interface Line {
  id: string;
  url: string;
  key: string;
  mode: LineMode;
  state: 'connecting' | 'live' | 'away' | 'refused';
  why: string | null;
  /** When the line that was live ended; null while one stands. It shows as live for GAP_MS more. */
  endedAt: number | null;
  /** That computer called here while a line was open or a try was on its way: tried again at once. */
  called: boolean;
  /** Its stream was asked for and is not open yet. */
  opening: boolean;
  /** It said last that it tells the person what waits here. */
  tells: boolean;
  /** When anything was last heard on it, or its rows' file says. */
  heardAt: number | null;
  /** The same, or when it was last opened: silence counts from here. */
  quietFrom: number;
  board: Pick<Kept, 'daemon' | 'sessions'> | null;
  /** What waits there; null while it has not said, and for an older one, which cannot. */
  mine: HeardMine | null;
  mineEtag: string | null;
  /** What this computer may do there. */
  level: ComputerLevel | null;
  etag: string | null;
  /** The rows differ from the file's, or are newer. */
  dirty: boolean;
  /** Ends what is open now. */
  ending: AbortController | null;
  /** Ends the wait before the next try. */
  nudge: (() => void) | null;
  /** The line is over: its computer was unlinked, or another mode began. */
  over: boolean;
  /** The visit is in the record. */
  recorded: boolean;
  asking: boolean;
  askAgain: boolean;
  askTimer: ReturnType<typeof setTimeout> | null;
  askedAt: number;
  /** When the age of its key is looked at again. */
  keyLookAt: number;
}

const REFUSED: Readonly<Record<number, string>> = {
  401: 'It no longer lets this computer in: link the two again.',
  403: 'It refuses this computer: its private network may name this one by another login.',
  404: 'Its Vitrine does not know linked computers: update it.',
  421: 'It does not answer to this address any more: link the two again.',
};
const NO_KEY = 'The key to it is gone from this computer: link the two again.';
const ANOTHER = 'Another computer answers at its address: link the two again.';
const NOT_READ = 'What it answers cannot be read: update Vitrine on both.';
const AWAY: Readonly<Record<NoAnswer['why'], string | null>> = {
  network: null,
  late: null,
  size: NOT_READ,
  certificate: 'What answers at its address does not prove its name.',
};

/** Whether something is heard on it now. */
const stands = (line: Line): boolean => line.state === 'live' && line.endedAt === null;

/** What ended a line that the other computer, or this one, will not take up by itself. */
class Refused extends Error {}
/** The two are being linked: the other one does not count the key yet, and will in a moment. */
class NotYet extends Error {}

export class LinkClient {
  readonly #options: LinkClientOptions;
  readonly #now: () => number;
  readonly #lines = new Map<string, Line>();
  #stopWatching: (() => void) | null = null;
  #looking: ReturnType<typeof setInterval> | null = null;
  #lookingFor: LineMode = 'quiet';
  #lookedAt = 0;
  #lingering: ReturnType<typeof setTimeout> | null = null;
  #mode: LineMode = 'quiet';
  #closedAt: number | null = null;
  #started = false;
  #hears: LineHears = {};

  constructor(options: LinkClientOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** From here on it follows the pages that are open. */
  start(): void {
    const { hub } = this.#options;
    this.#started = true;
    this.#stopWatching = hub.onClients((_, pages) => this.#pages(pages));
    this.#pages(hub.pages);
  }

  stop(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
    this.#started = false;
    if (this.#lingering) clearTimeout(this.#lingering);
    this.#lingering = null;
    for (const line of [...this.#lines.values()]) this.#end(line);
    this.#rest();
  }

  /** Whether nothing runs: no line, no timer. */
  get idle(): boolean {
    return this.#lines.size === 0 && this.#looking === null && this.#lingering === null;
  }

  /** A computer was linked, linked anew or unlinked. */
  changed(): void {
    if (this.#started) this.#follow();
    this.#tell();
  }

  hears(hears: LineHears): void {
    this.#hears = hears;
  }

  /** Whether its line stands now: one that ended a moment ago shows as live still (GAP_MS). */
  stands(id: string): boolean {
    const line = this.#lines.get(id);
    return line !== undefined && stands(line);
  }

  /** Whether this computer may change something there, as far as it knows, and its line is live. */
  mayWorkOn(id: string): boolean {
    const line = this.#lines.get(id);
    return !!line && stands(line) && (line.level === 'work' || line.level === 'host');
  }

  /** One request of the link itself on a live line, a write when it has a body; null without one. */
  async request(
    id: string,
    what: string,
    timeoutMs: number,
    body?: unknown,
  ): Promise<Response | null> {
    const line = this.#lines.get(id);
    if (line === undefined || !(stands(line) || line.asking)) return null;
    if (body === undefined) return this.#ask(line, what, timeoutMs);
    // The shared rows alone: a row that is there already changes nothing.
    const write = { method: 'POST', body: JSON.stringify(body), repeatable: true };
    return this.#ask(line, what, timeoutMs, write);
  }

  /**
   * That computer called here, so it is there: a line that waits for its next try is tried now, and
   * what was open to it before it went, and leads nowhere, is given up for a new one.
   */
  arrived(id: string): void {
    const line = this.#lines.get(id);
    if (line === undefined) return;
    if (line.nudge) {
      line.nudge();
      return;
    }
    const open = { quietFrom: line.quietFrom, stands: stands(line) };
    const nowhere = leadsNowhere(open, this.#now(), WAITS[line.mode]);
    if (open.stands && !nowhere) return;
    line.called = true;
    if (nowhere && (open.stands || line.opening)) line.ending?.abort();
  }

  /** The link is over: what was heard of its sessions goes. */
  forget(id: string): void {
    const line = this.#lines.get(id);
    if (line) this.#end(line);
    dropKept(id);
  }

  /** What the pages show of a computer this one may call. */
  view(id: string): LinkView {
    const line = this.#lines.get(id);
    if (line) {
      // A quiet line hears nothing of its rows: they are as old as they are until it is open.
      const state = line.mode === 'quiet' && line.state === 'live' ? 'connecting' : line.state;
      return {
        state,
        seenAt: state === 'live' ? null : line.heardAt,
        why: line.why,
        daemon: line.board?.daemon ?? false,
        sessions: line.board?.sessions ?? [],
        levelThere: line.level,
      };
    }
    const kept = readKept(id);
    const keyless = linkKey(id) === null;
    return {
      state: keyless ? 'refused' : 'connecting',
      seenAt: kept?.at || null,
      why: keyless ? NO_KEY : null,
      daemon: kept?.daemon ?? false,
      sessions: kept?.sessions ?? [],
      levelThere: null,
    };
  }

  /** What waits for the person there, for the pages of this computer. */
  mine(id: string): MineView {
    const { why, levelThere, ...view } = this.view(id);
    const line = this.#lines.get(id);
    const state = line?.state ?? view.state;
    const heard = line ? line.mine : (readKept(id)?.mine ?? null);
    return {
      state,
      seenAt: state === 'live' ? null : (heard?.at ?? null),
      why,
      levelThere,
      ahead: heard?.ahead ?? 0,
      said: heard?.said ?? null,
    };
  }

  // ------------------------------------------------------------------ the pages

  #pages(pages: number): void {
    if (this.#lingering) clearTimeout(this.#lingering);
    this.#lingering = null;
    // Somebody looks again: a line that waits for its next try is tried now.
    if (pages > 0 && this.#closedAt !== null) for (const l of this.#lines.values()) l.nudge?.();
    if (pages > 0) this.#closedAt = null;
    else if (this.#mode === 'open') this.#closedAt ??= this.#now();
    const lingerMs = this.#options.lingerMs ?? LINGER_MS;
    const now = this.#now();
    const mode = modeAt({ pages, closedAt: this.#closedAt }, now, lingerMs);
    if (mode === 'open' && this.#closedAt !== null && this.#lines.size > 0) {
      this.#lingering = setTimeout(
        () => {
          this.#lingering = null;
          this.#turn('quiet');
        },
        this.#closedAt + lingerMs - now,
      );
      return;
    }
    this.#turn(this.#lines.size === 0 && pages === 0 ? 'quiet' : mode);
  }

  #turn(mode: LineMode): void {
    const same = this.#mode === mode;
    this.#mode = mode;
    if (mode === 'quiet') this.#closedAt = null;
    if (same && this.#lines.size > 0) return;
    this.#follow();
  }

  /** The lines as the links are now: a new one opened, one that is over or changed ended. */
  #follow(): void {
    const linked = linkedComputers(this.#options.db);
    const wanted = new Map<string, { url: string; key: string }>();
    for (const { id, url } of linked) {
      const key = url === null ? null : linkKey(id);
      if (url !== null && key !== null) wanted.set(id, { url, key });
    }
    for (const line of [...this.#lines.values()]) {
      const now = wanted.get(line.id);
      if (now?.url !== line.url || now.key !== line.key || line.mode !== this.#mode)
        this.#end(line);
    }
    for (const [id, { url, key }] of wanted) {
      if (!this.#lines.has(id)) this.#begin(id, url, key);
    }
    if (this.#lines.size === 0) this.#rest();
    else if (this.#looking === null || this.#lookingFor !== this.#mode) {
      this.#rest();
      this.#lookedAt = this.#now();
      this.#lookingFor = this.#mode;
      this.#looking = setInterval(() => this.look(), this.#lookMs);
    }
  }

  #begin(id: string, url: string, key: string): void {
    const kept = readKept(id);
    const line: Line = {
      id,
      url,
      key,
      mode: this.#mode,
      state: 'connecting',
      why: null,
      endedAt: null,
      called: false,
      opening: false,
      tells: false,
      heardAt: kept?.at || null,
      quietFrom: this.#now(),
      board: kept && { daemon: kept.daemon, sessions: kept.sessions },
      mine: kept?.mine ?? null,
      mineEtag: null,
      level: null,
      etag: null,
      dirty: false,
      ending: null,
      nudge: null,
      over: false,
      recorded: false,
      asking: false,
      askAgain: false,
      askTimer: null,
      askedAt: 0,
      keyLookAt: 0,
    };
    this.#lines.set(id, line);
    void this.#holdOpen(line).catch((error: unknown) => {
      console.error('vitrine: a linked computer:', error);
      this.#end(line);
    });
  }

  #end(line: Line): void {
    line.over = true;
    line.dirty ||= line.state === 'live';
    this.#save(line);
    if (line.askTimer) clearTimeout(line.askTimer);
    line.askTimer = null;
    line.ending?.abort();
    line.nudge?.();
    if (this.#lines.get(line.id) === line) this.#lines.delete(line.id);
  }

  get #lookMs(): number {
    return this.#options.lookMs ?? WAITS[this.#mode].lookMs;
  }

  #rest(): void {
    if (this.#looking) clearInterval(this.#looking);
    this.#looking = null;
  }

  /** Every few seconds while a line is held (modes.ts): what fell silent, a sleep, the rows not on disk yet. */
  look(): void {
    const now = this.#now();
    const slept = sleptSince(this.#lookedAt, now, this.#lookMs);
    this.#lookedAt = now;
    for (const line of this.#lines.values()) {
      const silent = isSilent(line.quietFrom, now, WAITS[line.mode]);
      if (line.ending !== null && (slept || silent)) {
        if (!slept) this.#say(line, 'away');
        line.ending.abort();
      }
      if (slept) line.nudge?.();
      this.#save(line);
      this.#keyLook(line);
    }
  }

  #save(line: Line): void {
    if (!line.dirty || (line.board === null && line.mine === null)) return;
    line.dirty = false;
    const { daemon, sessions } = line.board ?? { daemon: false, sessions: [] };
    try {
      writeKept(line.id, { at: line.heardAt ?? 0, daemon, sessions, mine: line.mine });
    } catch (error) {
      console.error('vitrine: a linked computer’s rows are not kept:', error);
    }
  }

  #tell(): void {
    this.#options.hub.notify(undefined, ['computers']);
  }

  #say(line: Line, state: Line['state'], why: string | null = null): void {
    if (line.over || (line.state === state && line.why === why)) return;
    // Until when its rows were right goes to disk with them.
    line.dirty ||= line.state === 'live';
    line.state = state;
    line.why = why;
    this.#tell();
  }

  // ------------------------------------------------------------------ one line

  /** Opens the line again and again until it is over. */
  async #holdOpen(line: Line): Promise<void> {
    const waits = { againMs: this.#options.againMs ?? WAITS[line.mode].againMs };
    let tries = 0;
    while (!line.over) {
      let wait: number;
      try {
        await this.#listen(line);
        // It was live and ended: `away` is said only once a try fails and GAP_MS are over, so that a
        // server restarted there is no line gone here.
        tries = 0;
        wait = againIn(waits, 0);
      } catch (error) {
        if (error instanceof Refused) {
          this.#say(line, 'refused', error.message);
          wait = REFUSED_AGAIN_MS;
        } else if (error instanceof NoAnswer || error instanceof NotYet) {
          if (error instanceof NoAnswer && !line.called && this.#isGone(line)) {
            this.#say(line, 'away', AWAY[error.why]);
          }
          wait = againIn(waits, tries);
          tries++;
        } else throw error;
      }
      if (line.over) return;
      if (line.called) {
        line.called = false;
        tries = 0;
        wait = 0;
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait);
        line.nudge = () => {
          clearTimeout(timer);
          tries = 0;
          resolve();
        };
      });
      line.nudge = null;
    }
  }

  /** Whether a try that failed says that it is away: not in the moments after its line ended. */
  #isGone(line: Line): boolean {
    if (line.state !== 'live' || line.endedAt === null) return true;
    return this.#now() - line.endedAt >= (this.#options.gapMs ?? GAP_MS);
  }

  /** Opens the line and reads it to its end; what stopped it before it was live is thrown. */
  async #listen(line: Line): Promise<void> {
    const ending = new AbortController();
    line.ending = ending;
    line.quietFrom = this.#now();
    line.opening = true;
    let live = false;
    try {
      const events = line.mode === 'quiet' ? 'events?quiet=1' : 'events';
      const res = await this.#ask(line, events, CONNECT_MS, { signal: ending.signal });
      line.opening = false;
      if (res.status === NOT_YET) {
        await res.body?.cancel().catch(() => {});
        throw new NotYet();
      }
      this.#record(line, res.status);
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        const why = REFUSED[res.status];
        if (why !== undefined) throw new Refused(why);
        throw new NoAnswer('network');
      }
      if (line.over) return void res.body?.cancel().catch(() => {});
      this.#heard(line);
      const reading = this.#read(line, res, ending.signal);
      try {
        // The rows after the stream: a change in between is heard on it.
        await this.#askBoard(line, ending.signal);
        live = true;
        line.endedAt = null;
        line.called = false;
        this.#say(line, 'live');
        this.#hears.live?.(line.id);
        this.#keyLook(line);
      } catch (error) {
        ending.abort();
        await reading.catch(() => {});
        throw error;
      }
      await reading;
    } catch (error) {
      if (!live || error instanceof Refused) throw error;
    } finally {
      ending.abort();
      line.ending = null;
      line.opening = false;
      if (live) line.endedAt = this.#now();
      if (line.tells) this.#tellsSaid(line, false);
      if (line.askTimer) clearTimeout(line.askTimer);
      line.askTimer = null;
    }
  }

  #heard(line: Line): void {
    line.quietFrom = this.#now();
    // Its rows are only right again once the board was read: until then `heardAt` stays.
    if (line.mode === 'open' && (stands(line) || line.asking)) line.heardAt = line.quietFrom;
    if (stands(line) && line.mine) line.mine.at = line.quietFrom;
  }

  #ask(
    line: Line,
    what: string,
    timeoutMs: number,
    more: Pick<AskOptions, 'signal' | 'etag' | 'method' | 'body' | 'repeatable'> = {},
  ) {
    const selfId = knownComputerId();
    if (selfId === null) throw new Refused(REFUSED[401] ?? '');
    // Read each time: another server on this data folder may have changed it, and an old key shuts
    // the link.
    const key = linkKey(line.id);
    if (key === null) throw new Refused(NO_KEY);
    line.key = key;
    return askOther(`${line.url}${LINK_PREFIX}/${what}`, {
      ...more,
      fetch: this.#options.fetch,
      key: keyHeader(selfId, line.key),
      timeoutMs,
    });
  }

  /** While a line is live, once an hour: a key a week old is changed. */
  #keyLook(line: Line): void {
    const now = this.#now();
    if (line.over || line.state !== 'live' || now < line.keyLookAt) return;
    line.keyLookAt = now + KEY_LOOK_MS;
    if (!keyDue(linkKeyMadeAt(line.id), now)) return;
    this.#changeKey(line).catch((error: unknown) =>
      console.error('vitrine: a linked computer’s key was not changed:', error),
    );
  }

  /**
   * Asks for a new key with the one held, keeps it, and uses it at once, which is what makes the
   * other computer let go of the old one. Until then the old one stands, so whatever goes wrong on
   * the way leaves the link as it was, and an hour later it is tried again.
   */
  async #changeKey(line: Line): Promise<void> {
    let status: number | null = null;
    let key: unknown;
    try {
      // Once: each one asked for is another key. Without an answer it is asked for in an hour.
      const res = await this.#ask(line, 'key', CONNECT_MS, { method: 'POST' });
      status = res.status;
      if (res.ok) key = ((await readJson(res)) as { key?: unknown } | null)?.key;
      else await res.body?.cancel();
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
    }
    recordComputerAction(this.#options.db, {
      computerId: line.id,
      at: this.#now(),
      direction: 'out',
      method: 'POST',
      path: `${LINK_PREFIX}/key`,
      status,
    });
    // The link may have ended, or been made anew, meanwhile.
    if (!isKey(key) || linkKey(line.id) !== line.key) return;
    saveLinkKey(line.id, key, undefined, this.#now());
    line.key = key;
    const used = await this.#ask(line, 'board', BOARD_MS);
    await used.body?.cancel();
  }

  #tellsSaid(line: Line, on: boolean): void {
    line.tells = on;
    this.#hears.tells?.(line.id, on);
  }

  #levelSaid(line: Line, said: string | null): void {
    const level = isLevel(said) ? said : null;
    if (line.over || line.level === level) return;
    line.level = level;
    if (line.state === 'live') this.#hears.live?.(line.id);
    this.#tell();
  }

  /** One line in the record for each time the links are opened. */
  #record(line: Line, status: number): void {
    if (line.recorded || line.over) return;
    line.recorded = true;
    recordComputerAction(this.#options.db, {
      computerId: line.id,
      at: this.#now(),
      direction: 'out',
      method: 'GET',
      path: `${LINK_PREFIX}/events`,
      status,
    });
  }

  /** The events as they come: any word says it is there, one that it is to be asked again. */
  async #read(line: Line, res: Response, signal: AbortSignal): Promise<void> {
    const reader = res.body?.getReader();
    if (!reader) return;
    const stop = () => void reader.cancel().catch(() => {});
    signal.addEventListener('abort', stop, { once: true });
    const decoder = new TextDecoder();
    const sign = line.mode === 'quiet' ? /^event: ?waits$/m : /^event: ?change$/m;
    let text = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || signal.aborted) return;
        this.#heard(line);
        text += decoder.decode(value, { stream: true });
        const events = text.split('\n\n');
        text = events.pop() ?? '';
        if (text.length > EVENT_MAX) return;
        if (events.some((event) => sign.test(event))) this.#askSoon(line, signal);
        const shared = events.findLast((event) => /^event: ?shared$/m.test(event));
        const to = shared && /"to":(\d{1,16})\b/.exec(shared)?.[1];
        if (to) this.#hears.shared?.(line.id, Number(to));
        const tells = events.findLast((event) => /^event: ?tells$/m.test(event));
        if (tells && !line.over) this.#tellsSaid(line, /"on": ?true\b/.test(tells));
      }
    } catch {
      // The line broke: the same as its end.
    } finally {
      signal.removeEventListener('abort', stop);
      stop();
    }
  }

  /** Asks again, at most once in ASK_EVERY_MS however often it changes. */
  #askSoon(line: Line, signal: AbortSignal, atLeast = 0): void {
    if (line.asking) {
      line.askAgain = true;
      return;
    }
    if (line.askTimer || signal.aborted) return;
    const every = this.#options.askEveryMs ?? ASK_EVERY_MS;
    const wait = Math.max(atLeast, line.askedAt + every - this.#now(), 0);
    line.askTimer = setTimeout(() => {
      line.askTimer = null;
      this.#askBoard(line, signal).catch((error: unknown) => {
        if (signal.aborted) return;
        if (error instanceof Refused) {
          this.#say(line, 'refused', error.message);
          line.ending?.abort();
        } else if (error instanceof NoAnswer) this.#askSoon(line, signal, ASK_AGAIN_MS);
        else console.error('vitrine: a linked computer:', error);
      });
    }, wait);
  }

  /** Its rows, on an open line, then what waits there. */
  async #askBoard(line: Line, signal: AbortSignal): Promise<void> {
    line.asking = true;
    line.askAgain = false;
    line.askedAt = this.#now();
    try {
      if (line.mode === 'open') await this.#askRows(line, signal);
      await this.#askMine(line, signal);
    } finally {
      line.asking = false;
      if (line.askAgain) this.#askSoon(line, signal);
    }
  }

  async #askRows(line: Line, signal: AbortSignal): Promise<void> {
    const res = await this.#ask(line, 'board', BOARD_MS, { signal, etag: line.etag });
    if (res.ok || res.status === 304) this.#levelSaid(line, res.headers.get(LEVEL_HEADER));
    if (res.status === 304) {
      this.#heard(line);
      return;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      const why = REFUSED[res.status];
      if (why !== undefined) throw new Refused(why);
      throw new NoAnswer('network');
    }
    const board = readBoard(await readJson(res));
    if (board === null) throw new Refused(NOT_READ);
    if (board.computer.id !== line.id) throw new Refused(ANOTHER);
    if (line.over) return;
    line.etag = res.headers.get('etag');
    this.#heard(line);
    line.board = { daemon: board.daemon, sessions: board.sessions };
    line.dirty = true;
    updateComputer(this.#options.db, line.id, board.computer);
    this.#tell();
  }

  /** What waits there, asked with the board; an older Vitrine does not know the question. */
  async #askMine(line: Line, signal: AbortSignal): Promise<void> {
    const res = await this.#ask(line, 'mine', BOARD_MS, { signal, etag: line.mineEtag });
    if (res.ok || res.status === 304) this.#levelSaid(line, res.headers.get(LEVEL_HEADER));
    if (res.status === 304) {
      this.#heard(line);
      if (line.mine) line.mine.at = this.#now();
      return;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      if (res.status === 401) throw new Refused(REFUSED[401]);
      // Its gate names no such route: an older Vitrine, whose board is all it says.
      if (res.status !== 403 && res.status !== 404) throw new NoAnswer('network');
      if (line.mine) this.#tell();
      line.mine = null;
      return;
    }
    const said = readMine(await readJson(res));
    if (said === null) throw new Refused(NOT_READ);
    if (said.computer.id !== line.id) throw new Refused(ANOTHER);
    if (line.over) return;
    this.#heard(line);
    const at = this.#now();
    line.mineEtag = res.headers.get('etag');
    const before = line.mine?.said ?? null;
    line.mine = { at, ahead: said.now - at, said };
    line.dirty = true;
    this.#hears.mine?.(line.id, before, said);
    this.#tell();
  }
}
