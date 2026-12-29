// This computer's own notifications, held back while the person is at a linked computer that tells
// them what waits here (docs/computers.md, "One notification"). The session daemon sends them, reads
// at each notice whether it may, and knows nothing of links: it is silenced as for the desktop app,
// by the row the server writes (desktop-lease.ts).
//
// Better told twice than not at all. The other computer says that it tells them only while it can
// (LinkNotices.tells), with each sign of life, and its word lapses by itself. It counts only from a
// computer that may work here, and only while the person is nearer to that one than to this. The
// other one hears of what waits here some seconds later, when either may have changed: so it is told
// that this computer was silent (`quiet` on its question how near the person is), and tells them.
import { linkedComputers } from '../../core/computers.ts';
import type { Db } from '../../core/db.ts';
import type { DesktopLease } from '../desktop-lease.ts';
import { notifiesOn } from './notices.ts';
import type { Self } from './self.ts';
import { stillCounts, wordUntil } from './told.ts';

export interface HeldBackOptions {
  db: Db;
  self: Pick<Self, 'presence'>;
  lease: Pick<DesktopLease, 'elsewhere'>;
  now?: () => number;
}

export class HeldBack {
  readonly #options: HeldBackOptions;
  readonly #now: () => number;
  /** Until when each linked computer's word holds this one's notifications back. */
  readonly #until = new Map<string, number>();
  /** Which word of each was the last: how near the person is here is read meanwhile. */
  readonly #words = new Map<string, number>();

  constructor(options: HeldBackOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** A linked computer's word: it tells the person, who is at it, what waits here; or no longer. */
  async said(id: string, on: boolean): Promise<void> {
    const word = (this.#words.get(id) ?? 0) + 1;
    this.#words.set(id, word);
    const holds = on && (await this.#leftTo(id));
    if (this.#words.get(id) !== word) return;
    this.#until.set(id, wordUntil(this.#until.get(id) ?? 0, holds, this.#now()));
    this.#options.lease.elsewhere(Math.max(...this.#until.values()));
  }

  /** Whether what began to wait here a moment ago may have been told by nobody but that computer. */
  heldFor(id: string): boolean {
    return stillCounts(this.#until.get(id) ?? 0, this.#now());
  }

  async #leftTo(id: string): Promise<boolean> {
    const { db, self } = this.#options;
    const other = linkedComputers(db).find((one) => one.id === id);
    // One that may only look here silences nothing here.
    if (other?.level !== 'work' && other?.level !== 'host') return false;
    return notifiesOn(await self.presence(), { word: 'here', kind: other.kind }) === 'other';
  }
}
