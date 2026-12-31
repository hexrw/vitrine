// Who sends the system notifications: the desktop app while it says so, a linked computer while the
// person is at that one and is told there (link/held-back.ts), else the session daemon
// (docs/desktop.md, "Notifications"; docs/computers.md, "One notification"). The app takes a lease
// every 30 seconds; it lapses by itself, so an app that hangs, crashes or is killed gives the daemon
// its voice back within 75. A linked computer's word lapses the same way, and the daemon speaks only
// when neither holds.
//
// The daemon is not told. It reads its switch from the store at each notice (src/daemon/daemon.ts),
// a daemon started long before this one too, so the server writes there whether it may notify:
// the owner's switch is on and nobody notifies in its place. It writes it as a lease comes, goes
// or lapses and as a setting changes, puts it right as it starts, after a server that was cut off,
// and gives the owner's own value back as it stops, for a daemon that runs on alone and for an
// older build that reads the same row as the owner's.
import type { Db } from '../core/db.ts';
import { getSettings, letDaemonNotify } from '../core/settings.ts';

/** How long a lease holds: two of the app's 30 seconds may go missing. */
export const LEASE_MS = 75_000;
/** While one holds, how often it is looked at: whether it lapsed, or a setting changed by command. */
const LOOK_MS = 5000;

export class DesktopLease {
  /** When the lease lapses; 0 for none. */
  #until = 0;
  /** Until when a linked computer tells the person what waits here; 0 for none. */
  #elsewhere = 0;
  /** Until when the app counts as running: it says every 30 seconds whether it notifies. */
  #open = 0;
  #look: ReturnType<typeof setInterval> | null = null;
  #stopped = false;

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether the app sends the notifications now. */
  held(): boolean {
    return this.now() < this.#until;
  }

  /** Whether a linked computer tells the person what waits here now. */
  toldElsewhere(): boolean {
    return this.now() < this.#elsewhere;
  }

  /** Whether the app runs now, notifying or not. */
  open(): boolean {
    return this.now() < this.#open;
  }

  /** The app quits. */
  closed(): void {
    this.#open = 0;
  }

  /** The app's word: it notifies from now on, or no longer. */
  take(notifying: boolean): void {
    this.#open = this.now() + LEASE_MS;
    if (this.#stopped) return;
    this.#until = notifying ? this.now() + LEASE_MS : 0;
    this.settle();
  }

  /** A linked computer tells the person what waits here, until then; a time that is over: none does. */
  elsewhere(until: number): void {
    if (this.#stopped) return;
    this.#elsewhere = until;
    this.settle();
  }

  /** Writes whether the daemon may notify, when that changed. */
  settle(): void {
    if (this.#stopped) return;
    const { systemNotifications, desktopNotifications } = getSettings(this.db);
    const app = this.held() && desktopNotifications !== false;
    const elsewhere = this.now() < this.#elsewhere;
    letDaemonNotify(this.db, systemNotifications !== false && !app && !elsewhere);
    if (this.held() || elsewhere) this.#look ??= setInterval(() => this.#again(), LOOK_MS);
    else this.#rest();
  }

  #again(): void {
    try {
      this.settle();
    } catch (error) {
      // The store held by another process past its wait: the next look writes it.
      console.error('vitrine: who notifies could not be written:', error);
    }
  }

  #rest(): void {
    if (this.#look) clearInterval(this.#look);
    this.#look = null;
  }

  /** The server stops: the daemon has the owner's own switch again, whatever is said after. */
  stop(): void {
    this.#until = 0;
    this.#elsewhere = 0;
    this.settle();
    this.#stopped = true;
  }
}
