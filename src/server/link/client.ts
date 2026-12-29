// This computer's side of its links (docs/computers.md, "Live"): for each linked computer it may
// call, one event stream, open only while a page is open here and a minute after. On `change` it asks
// for that computer's board again, at most once a second, and tells its own pages with
// `only: ['computers']`, so they ask nothing else again.
//
// A line that ends is opened again after 1, 2, 5 and 15 seconds, then every 30; at once when this
// computer wakes from sleep, or a page is opened. 35 seconds without a word (the other side says
// `ping` every 15) end it too. A computer that refuses the key is asked again every 5 minutes.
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
import { LEVEL_HEADER } from './paths.ts';
import { askOther, type LinkFetch, NoAnswer, readJson } from './wire.ts';

/** How long after a line ended it is opened again, by how often that was tried. */
export const AGAIN_MS: readonly number[] = [1_000, 2_000, 5_000, 15_000, 30_000];
export const REFUSED_AGAIN_MS = 5 * 60_000;
/** After the last page closed. */
export const LINGER_MS = 60_000;
export const SILENCE_MS = 35_000;
export const ASK_EVERY_MS = 1_000;
/** The one timer of all open lines: silence, sleep, and the rows heard put on disk. */
export const LOOK_MS = 5_000;
/** A look this late: the computer slept. */
const SLEPT_MS = 15_000;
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

export interface LinkClientOptions {
  db: Db;
  hub: Pick<ChangeHub, 'pages' | 'onClients' | 'notify'>;
  fetch?: LinkFetch;
  now?: () => number;
  /** Tests make them short. */
  againMs?: readonly number[];
  lingerMs?: number;
  askEveryMs?: number;
  lookMs?: number;
}

/** One linked computer's line. */
interface Line {
  id: string;
  url: string;
  key: string;
  state: 'connecting' | 'live' | 'away' | 'refused';
  why: string | null;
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
  /** The line is over: its computer was unlinked, or no page is open. */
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

/** What ended a line that the other computer, or this one, will not take up by itself. */
class Refused extends Error {}

export class LinkClient {
  readonly #options: LinkClientOptions;
  readonly #now: () => number;
  readonly #lines = new Map<string, Line>();
  #stopWatching: (() => void) | null = null;
  #looking: ReturnType<typeof setInterval> | null = null;
  #lookedAt = 0;
  #lingering: ReturnType<typeof setTimeout> | null = null;
  #open = false;

  constructor(options: LinkClientOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** From here on it follows the pages that are open. */
  start(): void {
    const { hub } = this.#options;
    this.#stopWatching = hub.onClients((_, pages) => this.#pages(pages));
    this.#pages(hub.pages);
  }

  stop(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
    this.#close();
  }

  /** Whether nothing runs: no line, no timer. */
  get idle(): boolean {
    return this.#lines.size === 0 && this.#looking === null && this.#lingering === null;
  }

  /** A computer was linked, linked anew or unlinked. */
  changed(): void {
    if (this.#open) this.#follow();
    this.#tell();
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
      return {
        state: line.state,
        seenAt: line.state === 'live' ? null : line.heardAt,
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
      seenAt: kept?.at ?? null,
      why: keyless ? NO_KEY : null,
      daemon: kept?.daemon ?? false,
      sessions: kept?.sessions ?? [],
      levelThere: null,
    };
  }

  /** What waits for the person there, for the pages of this computer. */
  mine(id: string): MineView {
    const { state, why, levelThere } = this.view(id);
    const line = this.#lines.get(id);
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
    if (pages > 0) {
      if (this.#lingering) clearTimeout(this.#lingering);
      this.#lingering = null;
      if (this.#open) return;
      this.#open = true;
      this.#follow();
      // Somebody looks again: a line that waits for its next try is tried now.
      for (const line of this.#lines.values()) line.nudge?.();
      return;
    }
    this.#open = false;
    if (this.#lines.size === 0 || this.#lingering) return;
    this.#lingering = setTimeout(() => this.#close(), this.#options.lingerMs ?? LINGER_MS);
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
      if (now?.url !== line.url || now.key !== line.key) this.#end(line);
    }
    for (const [id, { url, key }] of wanted) {
      if (!this.#lines.has(id)) this.#begin(id, url, key);
    }
    if (this.#lines.size > 0 && this.#looking === null) {
      this.#lookedAt = this.#now();
      this.#looking = setInterval(() => this.look(), this.#options.lookMs ?? LOOK_MS);
    } else if (this.#lines.size === 0) this.#rest();
  }

  #begin(id: string, url: string, key: string): void {
    const kept = readKept(id);
    const line: Line = {
      id,
      url,
      key,
      state: 'connecting',
      why: null,
      heardAt: kept?.at ?? null,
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

  #close(): void {
    if (this.#lingering) clearTimeout(this.#lingering);
    this.#lingering = null;
    this.#open = false;
    for (const line of [...this.#lines.values()]) this.#end(line);
    this.#rest();
  }

  #rest(): void {
    if (this.#looking) clearInterval(this.#looking);
    this.#looking = null;
  }

  /** Every LOOK_MS while a line is held: what fell silent, a sleep, the rows not on disk yet. */
  look(): void {
    const now = this.#now();
    const slept = now - this.#lookedAt > (this.#options.lookMs ?? LOOK_MS) + SLEPT_MS;
    this.#lookedAt = now;
    for (const line of this.#lines.values()) {
      const silent = now - line.quietFrom > SILENCE_MS;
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
    if (!line.dirty || line.board === null || line.heardAt === null) return;
    line.dirty = false;
    try {
      writeKept(line.id, { at: line.heardAt, ...line.board, mine: line.mine });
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
    line.dirty ||= line.state === 'live' && line.board !== null;
    line.state = state;
    line.why = why;
    this.#tell();
  }

  // ------------------------------------------------------------------ one line

  /** Opens the line again and again until it is over. */
  async #holdOpen(line: Line): Promise<void> {
    const again = this.#options.againMs ?? AGAIN_MS;
    let tries = 0;
    while (!line.over) {
      let wait: number;
      try {
        await this.#listen(line);
        // It was live and ended: `away` is said only once the next try fails, so that a server
        // restarted there is no line gone here.
        tries = 0;
        wait = again[0] ?? 0;
      } catch (error) {
        if (error instanceof Refused) {
          this.#say(line, 'refused', error.message);
          wait = REFUSED_AGAIN_MS;
        } else if (error instanceof NoAnswer) {
          this.#say(line, 'away', AWAY[error.why]);
          wait = again[Math.min(tries, again.length - 1)] ?? 0;
          tries++;
        } else throw error;
      }
      if (line.over) return;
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

  /** Opens the line and reads it to its end; what stopped it before it was live is thrown. */
  async #listen(line: Line): Promise<void> {
    const ending = new AbortController();
    line.ending = ending;
    line.quietFrom = this.#now();
    let live = false;
    try {
      const res = await this.#ask(line, 'events', CONNECT_MS, ending.signal);
      this.#record(line, res.status);
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        const why = REFUSED[res.status];
        if (why !== undefined) throw new Refused(why);
        throw new NoAnswer('network');
      }
      this.#heard(line);
      const reading = this.#read(line, res, ending.signal);
      try {
        // The rows after the stream: a change in between is heard on it.
        await this.#askBoard(line, ending.signal);
        live = true;
        this.#say(line, 'live');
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
      if (line.askTimer) clearTimeout(line.askTimer);
      line.askTimer = null;
    }
  }

  #heard(line: Line): void {
    line.quietFrom = this.#now();
    // Its rows are only right again once the board was read: until then `heardAt` stays.
    if (line.state === 'live' || line.asking) line.heardAt = line.quietFrom;
    if (line.state === 'live' && line.mine) line.mine.at = line.quietFrom;
  }

  #ask(
    line: Line,
    what: string,
    timeoutMs: number,
    signal?: AbortSignal,
    etag?: string | null,
    method = 'GET',
  ) {
    const selfId = knownComputerId();
    if (selfId === null) throw new Refused(REFUSED[401] ?? '');
    // Read each time: another server on this data folder may have changed it, and an old key shuts
    // the link.
    const key = linkKey(line.id);
    if (key === null) throw new Refused(NO_KEY);
    line.key = key;
    return askOther(`${line.url}${LINK_PREFIX}/${what}`, {
      fetch: this.#options.fetch,
      method,
      key: keyHeader(selfId, line.key),
      etag,
      timeoutMs,
      signal,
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
      const res = await this.#ask(line, 'key', CONNECT_MS, undefined, null, 'POST');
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

  #levelSaid(line: Line, said: string | null): void {
    const level = isLevel(said) ? said : null;
    if (line.over || line.level === level) return;
    line.level = level;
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

  /** The events as they come: any word says it is there, `change` that its board is to be asked. */
  async #read(line: Line, res: Response, signal: AbortSignal): Promise<void> {
    const reader = res.body?.getReader();
    if (!reader) return;
    const stop = () => void reader.cancel().catch(() => {});
    signal.addEventListener('abort', stop, { once: true });
    const decoder = new TextDecoder();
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
        if (events.some((event) => /^event: ?change$/m.test(event))) this.#askSoon(line, signal);
      }
    } catch {
      // The line broke: the same as its end.
    } finally {
      signal.removeEventListener('abort', stop);
      stop();
    }
  }

  /** Asks for the board, at most once in ASK_EVERY_MS however often it changes. */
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
        } else if (error instanceof NoAnswer) this.#askSoon(line, signal, LOOK_MS);
        else console.error('vitrine: a linked computer:', error);
      });
    }, wait);
  }

  /** Its rows, then what waits there. */
  async #askBoard(line: Line, signal: AbortSignal): Promise<void> {
    line.asking = true;
    line.askAgain = false;
    line.askedAt = this.#now();
    try {
      await this.#askRows(line, signal);
      await this.#askMine(line, signal);
    } finally {
      line.asking = false;
      if (line.askAgain) this.#askSoon(line, signal);
    }
  }

  async #askRows(line: Line, signal: AbortSignal): Promise<void> {
    const res = await this.#ask(line, 'board', BOARD_MS, signal, line.etag);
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
    const res = await this.#ask(line, 'mine', BOARD_MS, signal, line.mineEtag);
    if (res.status === 304) {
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
    const at = this.#now();
    line.mineEtag = res.headers.get('etag');
    line.mine = { at, ahead: said.now - at, said };
    line.dirty = true;
    this.#tell();
  }
}
