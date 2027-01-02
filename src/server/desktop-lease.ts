// Whether the desktop app, or a linked computer while the person is at that one and is told there
// (link/held-back.ts), notifies in this computer's place (docs/notifications.md, "By which way";
// docs/computers.md, "One notification"). The app takes a lease every 30 seconds; it lapses by
// itself, so an app that hangs, crashes or is killed is counted out within 75. A linked computer's
// word lapses the same way.
//
// The session daemon sends notifications too, plain ones, and has to while no server runs. While
// one does, it is silent: the server makes and sends them (notices.ts, `tells`).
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
  #stopping = false;
  #stopped = false;
  /** The app shows the notifications this server makes (notices.ts), not its own. */
  #rich = false;

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
    /** This server sends what the daemon would (notices.ts): the daemon is silent while it runs. */
    private readonly tells = false,
  ) {}

  /** The app that notifies now: one that shows what this server makes, or an older one. */
  app(): 'rich' | 'older' | null {
    if (!this.held()) return null;
    return this.#rich ? 'rich' : 'older';
  }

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
  take(notifying: boolean, rich = false): void {
    this.#open = this.now() + LEASE_MS;
    this.#rich = rich;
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
    const instead = app || elsewhere || (this.tells && !this.#stopping);
    letDaemonNotify(this.db, systemNotifications !== false && !instead);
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
    this.#stopping = true;
    this.settle();
    this.#stopped = true;
  }
}
