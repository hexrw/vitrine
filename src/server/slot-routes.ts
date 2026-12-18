// The heavy slot (src/core/slot.ts) for the Sessions page: who holds each slot, who waits, the
// count, the last day's history, and the owner's Release, Keep and Unkeep of one hold. Mounted on
// the terminal bridge, so behind the same checks as every hosted-sessions endpoint
// (src/server/terminals.ts): a release stops processes. Also the server's reaper: a pass every
// 30 s, and the pages told when what they show changed, whoever changed it (the hook and
// `vitrine slot` write the same file). The machine is measured once as the server starts, for
// the automatic count.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { REAP_EVERY_MS, Slot, type Which } from '../core/slot.ts';
import { readConfig, slotDir } from '../core/slot-config.ts';
import { lastMeasured, machine, slotCount } from '../core/slot-count.ts';
import { slotNames, slotView, viewSessions } from '../core/slot-view.ts';
import { timed } from '../core/timed.ts';
import type { SlotCount, SlotResponse } from '../shared/types.ts';
import { versioned } from './app.ts';

export const SLOT_PATH = '/api/hosted-sessions/slot';

/**
 * The slot's state file, opened on first use; null (and said once) when it cannot be. Reading
 * never makes the file: until something takes the slot, there is nothing to show.
 */
export class ServerSlot {
  #slot: Slot | null = null;
  #failed = false;
  #timer: ReturnType<typeof setInterval> | null = null;
  #seen = '';

  constructor(
    private readonly open: () => Slot = () => new Slot(),
    private readonly exists: () => boolean = () => existsSync(join(slotDir(), 'slot.db')),
  ) {}

  /** The slot; `make` false: only when its file is there already. */
  get(make = true): Slot | null {
    if (this.#slot || this.#failed) return this.#slot;
    if (!make && !this.exists()) return null;
    try {
      this.#slot = this.open();
    } catch (error) {
      this.#failed = true;
      console.error('vitrine: the heavy slot’s state cannot be opened:', error);
    }
    return this.#slot;
  }

  /** The count: from what the state keeps of the machine, else what this server measured. */
  count(): SlotCount {
    const slot = this.get(false);
    const measured = lastMeasured();
    if (!slot) return slotCount(readConfig().count, measured);
    if (measured && !slot.facts()) slot.remember(measured);
    return slot.count();
  }

  /** Measures the machine (as the server starts) and keeps it in the state when there is one. */
  async measure(): Promise<void> {
    try {
      const facts = await machine();
      this.get(false)?.remember(facts);
    } catch (error) {
      console.error('vitrine: the machine could not be measured for the heavy slot:', error);
    }
  }

  view(db: Db): SlotResponse | null {
    const slot = this.get(false);
    if (!slot) {
      if (this.#failed) return null;
      const config = readConfig();
      const now = Date.now();
      return {
        enabled: config.enabled,
        now,
        holder: null,
        holders: [],
        count: this.count(),
        queue: [],
        history: [],
        limits: config.limits,
      };
    }
    const state = slot.state();
    return slotView(
      state,
      slot.config(),
      slotNames(db.sqlite, viewSessions(state)),
      slot.deps.now(),
      this.count(),
    );
  }

  /**
   * What the page shows changed since the last call (false the first time). No state file is a
   * state too: the hold that makes it is a change.
   */
  changed(): boolean {
    const slot = this.get(false);
    let now = 'no state file';
    try {
      if (slot) now = slot.signature();
    } catch {
      return false;
    }
    const before = this.#seen;
    this.#seen = now;
    return before !== '' && before !== now;
  }

  /**
   * The reaper on a timer, while the slot is on or held; `notify` when a pass changed something.
   * It first takes a look, so a change made before any page asked is a change at the next look.
   */
  start(notify: () => void, everyMs = REAP_EVERY_MS): void {
    if (this.#timer) return;
    this.changed();
    void this.measure();
    const reap = async () => {
      const slot = this.get(false);
      if (!slot) return;
      try {
        if (!slot.config().enabled && slot.state().holds.length === 0) return;
        await slot.reap({ force: true });
        if (this.changed()) notify();
      } catch (error) {
        console.error('vitrine: heavy slot reaper:', error);
      }
    };
    this.#timer = setInterval(() => void timed('slot reaper', reap), everyMs);
  }

  close(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#slot?.close();
    this.#slot = null;
  }
}

export function slotRoutes(
  app: Hono,
  db: Db,
  slot: ServerSlot,
  body: (req: Request) => Promise<Record<string, unknown>>,
  notify: () => void,
): void {
  /** The slot as it is now; 503 when its state file cannot be opened. */
  const answer = (c: Context) => {
    const view = slot.view(db);
    return view
      ? c.json(view satisfies SlotResponse)
      : c.json({ error: 'the heavy slot’s state cannot be opened (the server log says why)' }, 503);
  };

  /** The body, or nothing (an older page sends `{}`, or no body). */
  const read = (req: Request) => body(req).catch(() => ({}) as Record<string, unknown>);
  /** The hold a request names: `session`'s, else the first (an older page's `holder`). */
  const which = (data: Record<string, unknown>): Which =>
    typeof data.session === 'string' && data.session ? { session: data.session } : null;

  // The pages ask again on every change that names no session: unchanged, 304 and no body.
  app.use(SLOT_PATH, async (c, next) => {
    await next();
    await versioned(c);
  });
  app.get(SLOT_PATH, (c) => answer(c));

  app.post(`${SLOT_PATH}/release`, async (c) => {
    await slot.get()?.release(which(await read(c.req.raw)), 'by the owner');
    notify();
    return answer(c);
  });

  app.post(`${SLOT_PATH}/keep`, async (c) => {
    const data = await body(c.req.raw);
    const minutes = data.minutes;
    if (
      minutes !== null &&
      !(
        typeof minutes === 'number' &&
        Number.isInteger(minutes) &&
        minutes >= 1 &&
        minutes <= 10_080
      )
    ) {
      return c.json(
        { error: 'minutes: whole minutes from 1 to 10080, or null (until released)' },
        400,
      );
    }
    const kept = slot.get()?.keep(minutes, which(data));
    if (!kept) return c.json({ error: 'no such hold: nothing to keep' }, 409);
    notify();
    return answer(c);
  });

  app.post(`${SLOT_PATH}/unkeep`, async (c) => {
    slot.get()?.unkeep(which(await read(c.req.raw)));
    notify();
    return answer(c);
  });
}
