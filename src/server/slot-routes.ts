// The heavy slot (src/core/slot.ts) for the Sessions page: who holds it, who waits, the last
// day's history, and the owner's Release, Keep and Unkeep. Mounted on the terminal bridge, so
// behind the same checks as every hosted-sessions endpoint (src/server/terminals.ts): a release
// stops processes. Also the server's reaper: a pass every 30 s, and the pages told when what they
// show changed, whoever changed it (the hook and `vitrine slot` write the same file).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Context, Hono } from 'hono';
import type { Db } from '../core/db.ts';
import { REAP_EVERY_MS, Slot } from '../core/slot.ts';
import { readConfig, slotDir } from '../core/slot-config.ts';
import { slotNames, slotView, viewSessions } from '../core/slot-view.ts';
import type { SlotResponse } from '../shared/types.ts';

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
    );
  }

  /** What the page shows changed since the last call (false the first time). */
  changed(): boolean {
    const slot = this.get(false);
    if (!slot) return false;
    let now = '';
    try {
      now = slot.signature();
    } catch {
      return false;
    }
    const before = this.#seen;
    this.#seen = now;
    return before !== '' && before !== now;
  }

  /** The reaper on a timer, while the slot is on or held; `notify` when a pass changed something. */
  start(notify: () => void, everyMs = REAP_EVERY_MS): void {
    if (this.#timer) return;
    this.#timer = setInterval(async () => {
      const slot = this.get(false);
      if (!slot) return;
      try {
        if (!slot.config().enabled && !slot.state().hold) return;
        await slot.reap({ force: true });
        if (this.changed()) notify();
      } catch (error) {
        console.error('vitrine: heavy slot reaper:', error);
      }
    }, everyMs);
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

  app.get(SLOT_PATH, (c) => answer(c));

  app.post(`${SLOT_PATH}/release`, async (c) => {
    await slot.get()?.release(null, 'by the owner');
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
    const kept = slot.get()?.keep(minutes);
    if (!kept) return c.json({ error: 'the heavy slot is free: nothing to keep' }, 409);
    notify();
    return answer(c);
  });

  app.post(`${SLOT_PATH}/unkeep`, (c) => {
    slot.get()?.unkeep();
    notify();
    return answer(c);
  });
}
