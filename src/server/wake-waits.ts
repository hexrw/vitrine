// Looks at what wake-ups wait for (docs/scheduling.md, "Waiting for something to happen"), on the
// scheduler's tick: no timer of its own and no model. A file and another session's state are looked
// at on every tick; a check command and a forge at their own pace (lookGap), a few at once, never
// waited for by the tick. What a look saw is kept with the entry, so a restart goes on where it was,
// and after the Mac slept each wait gets one look, however many it missed. Once it has happened, or
// its last moment has come, the entry is an ordinary wake-up due now: the scheduler does the rest.
import { existsSync } from 'node:fs';
import type { Db } from '../core/db.ts';
import { getHosted } from '../core/hosted.ts';
import { type ScheduleRow, saveWait } from '../core/schedule-store.ts';
import type { readLive } from '../core/sessions.ts';
import { getSettings } from '../core/settings.ts';
import { startedFor } from '../core/vault/caller.ts';
import { checkRefusal } from '../core/wake-check.ts';
import { lookAt, sessionNow } from '../core/wake-look.ts';
import {
  afterLook,
  type Look,
  lookDue,
  openWait,
  outOfTime,
  type WakeWait,
} from '../core/wake-when.ts';
import type { HostedSession } from '../shared/types.ts';

/** Commands and forges asked at once; the rest at the next tick. */
const AT_ONCE = 3;

/** What a tick knows. */
export interface WaitTick {
  now: number;
  /** The clock has run steadily for a tick: a last look is not made before (no network yet). */
  settled: boolean;
  /** Scheduling is on; off, nothing is looked at. */
  on: boolean;
  /** The daemon's sessions; null when it did not answer. */
  byId: ReadonlyMap<string, HostedSession> | null;
  /** Claude sessions on their way to another computer: looked at where they then are. */
  moving: ReadonlySet<string>;
}

export interface WakeWaitsOptions {
  db: Db;
  now: () => number;
  live: typeof readLive;
  /** Something a page shows changed. */
  notify: () => void;
  /** A wait ended at its last moment with nothing: the Inbox hears of it. */
  nothing: (entry: ScheduleRow, wait: WakeWait) => void;
  /** Looks once (lookAt); tests hand their own. */
  look?: typeof lookAt;
}

export class WakeWaits {
  readonly #o: WakeWaitsOptions;
  readonly #look: typeof lookAt;
  readonly #looking = new Map<string, Promise<void>>();
  readonly #stopping = new AbortController();

  constructor(options: WakeWaitsOptions) {
    this.#o = options;
    this.#look = options.look ?? lookAt;
  }

  /** The server stops: the looks under way are stopped and forgotten; the next server makes them. */
  async stop(): Promise<void> {
    this.#stopping.abort();
    await this.settle();
  }

  /** Waits for the looks under way (tests). */
  async settle(): Promise<void> {
    await Promise.allSettled(this.#looking.values());
  }

  /** One tick over the open entries; whether something changed that a page shows. */
  async tick(open: readonly ScheduleRow[], t: WaitTick): Promise<boolean> {
    let changed = false;
    for (const entry of open) {
      const wait = entry.state === 'active' ? openWait(entry) : null;
      if (!wait || this.#looking.has(entry.id)) continue;
      if (entry.sessionId && t.moving.has(entry.sessionId)) continue;
      const over = t.now >= wait.by;
      if (over && !t.settled) continue;
      if (!t.on || !lookDue(wait, t.now)) {
        // With scheduling off it is held as any other due then, which the Inbox says already.
        if (over) changed = this.#keep(entry, outOfTime(wait, t.now), t.on) || changed;
        continue;
      }
      if (wait.on.kind === 'file' || wait.on.kind === 'session') {
        changed = this.#seen(entry, wait, await this.#once(entry, wait, t)) || changed;
      } else if (this.#looking.size < AT_ONCE) {
        const look = this.#once(entry, wait, t)
          .then((seen) => {
            if (this.#seen(entry, wait, seen)) this.#o.notify();
          })
          .catch((error: unknown) => console.error(error))
          .finally(() => this.#looking.delete(entry.id));
        this.#looking.set(entry.id, look);
      }
    }
    return changed;
  }

  async #once(entry: ScheduleRow, wait: WakeWait, t: WaitTick): Promise<Look> {
    const { db, live } = this.#o;
    const row = entry.targetId ? getHosted(db, entry.targetId) : null;
    const folder = existsSync(wait.folder) ? wait.folder : (row?.cwd ?? wait.folder);
    const sessionId = row?.claudeSessionId ?? entry.sessionId;
    if (wait.on.kind === 'command') {
      // What its owner barred since it was set ends the wait, and the session is told why.
      const never = getSettings(db).autoAcceptNever ?? [];
      const refused = checkRefusal(wait.on.command, folder, never, sessionId);
      if (refused) return { is: 'never', said: `Vitrine does not run this check: ${refused}` };
    }
    return this.#look(wait.on, folder, {
      self: { sessionId, terminal: entry.targetId },
      signal: this.#stopping.signal,
      session: (id) =>
        t.byId && sessionNow(getHosted(db, id), t.byId.get(id) ?? null, live(), t.now),
      // Whatever it asks of this server is the session's asking, not the owner's.
      started: (pid) => startedFor(pid, { sessionId: sessionId ?? '', cwd: folder }),
    });
  }

  #seen(entry: ScheduleRow, wait: WakeWait, look: Look): boolean {
    if (this.#stopping.signal.aborted) return false;
    const after = afterLook(wait, look, this.#o.now());
    const same = after.said === wait.said && after.trouble === wait.trouble;
    // A file or a session is looked at every tick: a look that saw nothing new is not kept.
    if (!after.result && same && after.nextLook === after.lookedAt) return false;
    return this.#keep(entry, after, true) && !(same && !after.result);
  }

  /** Keeps a wait, unless its wake-up was cancelled or delivered meanwhile. */
  #keep(entry: ScheduleRow, wait: WakeWait, tell: boolean): boolean {
    if (!saveWait(this.#o.db, entry.id, wait, this.#o.now())) return false;
    if (tell && wait.result?.how === 'time' && entry.action === 'wake') {
      this.#o.nothing(entry, wait);
    }
    return true;
  }
}
