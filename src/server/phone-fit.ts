// Fit to this phone (docs/remote.md, "The one time a device sizes the terminal"). A paired device's
// size never reaches the Mac's terminal (terminals.ts drops it), except when the phone asks for it
// in so many words: a resize message with `fit: true`. The terminal then gets the phone's columns
// and rows, as one more viewer of the session daemon's: the bridge opens a connection of its own,
// the fit's, that attaches with the phone's size and draws nothing. The daemon's rule does the rest
// ("one size, that of the viewer that most recently attached, resized or typed",
// src/daemon/terminal.ts): a viewer on the Mac that attaches, resizes or types takes the size back
// with its own, and the fit ends, nothing to give back. Otherwise the size from before comes back
// when the phone presses Back to the Mac's size (`fit: false`) or its connection to the terminal
// ends (the page hidden or closed, the device revoked, remote access off): the fit's connection
// resizes to it, then detaches. No daemon change: attach, resize and detach are its own calls.
//
// One fit per session: a second device's fit takes it over and keeps the first size from before.
// A device acts only through the socket it has open on a session, so it can neither fit nor give
// back a terminal it is not attached to, and only the device that holds the fit gives it back.
import { DaemonConnection } from '../daemon/client.ts';

export interface FitSize {
  cols: number;
  rows: number;
}

/** A device's side of a fit: its socket on a session, told whether the fit holds. */
export interface FitOwner {
  readonly session: string;
  tell(fitted: boolean): void;
}

/**
 * The sizes a fit may ask for: a phone's or a tablet's, inside the terminal's own limits
 * (MIN_COLS to MAX_COLS, MIN_ROWS to MAX_ROWS in src/daemon/terminal.ts). Anything else is no
 * device's screen, and the bridge refuses it rather than draw the Mac's terminal at it.
 */
export const FIT_MIN: FitSize = { cols: 20, rows: 5 };
export const FIT_MAX: FitSize = { cols: 250, rows: 120 };

/** Whether a fit may ask for this size (whole numbers within FIT_MIN and FIT_MAX). */
export function fitSizeAllowed(cols: unknown, rows: unknown): boolean {
  return (
    Number.isInteger(cols) &&
    Number.isInteger(rows) &&
    (cols as number) >= FIT_MIN.cols &&
    (cols as number) <= FIT_MAX.cols &&
    (rows as number) >= FIT_MIN.rows &&
    (rows as number) <= FIT_MAX.rows
  );
}

interface Fit {
  owner: FitOwner;
  /** The terminal's size when the first device asked: what comes back. */
  before: FitSize;
  /** The fit's own connection to the daemon, once open. */
  conn: DaemonConnection | null;
  /** The size the daemon drew the terminal at (within its limits), once it said so. */
  at: FitSize | null;
}

/** How the fit reaches the daemon; tests may hand their own. */
export type OpenDaemon = typeof DaemonConnection.open;

export class PhoneFits {
  readonly #fits = new Map<string, Fit>();
  readonly #socket: () => string;
  readonly #open: OpenDaemon;

  constructor(socket: () => string, open: OpenDaemon = DaemonConnection.open) {
    this.#socket = socket;
    this.#open = open;
  }

  /** Whether this device's socket holds the fit of its session. */
  holds(owner: FitOwner): boolean {
    return this.#fits.get(owner.session)?.owner === owner;
  }

  /**
   * The phone asked for the terminal at `size`. `now`: the terminal's size as the daemon last told
   * this socket, which comes back afterwards (unless a fit already holds, whose size before stays).
   */
  ask(owner: FitOwner, size: FitSize, now: FitSize | null): void {
    const session = owner.session;
    const old = this.#fits.get(session);
    const before = old?.before ?? now;
    if (!before) {
      // Not attached yet: nothing known to give back later.
      owner.tell(false);
      return;
    }
    if (old) {
      this.#end(old, false);
      if (old.owner !== owner) old.owner.tell(false);
    }
    const fit: Fit = { owner, before, conn: null, at: null };
    this.#fits.set(session, fit);
    const live = () => this.#fits.get(session) === fit;
    const lost = () => {
      if (!live()) return;
      this.#fits.delete(session);
      owner.tell(false);
    };
    this.#open(
      {
        message: (m) => {
          if (!live()) return;
          if (m.t === 'error') {
            this.#end(fit, false);
            owner.tell(false);
            return;
          }
          if (m.t !== 'size') return;
          const said = { cols: m.cols, rows: m.rows };
          if (!fit.at) {
            fit.at = said;
            owner.tell(true);
            return;
          }
          if (said.cols !== fit.at.cols || said.rows !== fit.at.rows) {
            // A viewer on the Mac attached, resized or typed: its own size holds now.
            this.#end(fit, false);
            owner.tell(false);
          }
        },
        output: () => {},
        screen: () => {},
        close: lost,
      },
      this.#socket(),
    ).then((conn) => {
      if (!live()) {
        conn.close();
        return;
      }
      fit.conn = conn;
      conn.send({ t: 'attach', session, cols: size.cols, rows: size.rows, wake: false });
    }, lost);
  }

  /**
   * Back to the Mac's size: only the device that holds the fit gives it back. Whether it held it
   * (and so gave the size back).
   */
  back(owner: FitOwner): boolean {
    const fit = this.#fits.get(owner.session);
    const held = fit?.owner === owner;
    if (fit && held) this.#end(fit, true);
    owner.tell(false);
    return held;
  }

  /**
   * The device's connection to the terminal ended: the size from before comes back. Whether it
   * held the fit.
   */
  ended(owner: FitOwner): boolean {
    const fit = this.#fits.get(owner.session);
    const held = fit?.owner === owner;
    if (fit && held) this.#end(fit, true);
    return held;
  }

  /** Every fit ends with the size from before (the server is stopping). */
  close(): void {
    for (const fit of [...this.#fits.values()]) this.#end(fit, true);
  }

  #end(fit: Fit, restore: boolean): void {
    if (this.#fits.get(fit.owner.session) === fit) this.#fits.delete(fit.owner.session);
    const conn = fit.conn;
    fit.conn = null;
    // Still opening: its `then` sees the fit gone and closes it before it attaches.
    if (!conn) return;
    // In order on the one connection: after its attach, whether answered yet or not.
    if (restore) conn.send({ t: 'resize', cols: fit.before.cols, rows: fit.before.rows });
    conn.close();
  }
}
