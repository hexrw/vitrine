// A way in: what carries a remote device's requests to this server on loopback, and says who sent
// them (docs/remote.md). Remote access's switch (switch.ts) knows only this interface. One way is
// built: Tailscale's own proxy (tailscale.ts), the only file that names it. Another way, a VPN's
// address with the owner's own certificate, would be a second implementation of the same four
// calls; nothing outside this folder would change.
import { sayHere } from '../../core/say.ts';
import type { RemoteRefusal, RemoteRefusalCode } from '../../shared/types.ts';

/** What the way in found: the Mac's remote name and the owner's login on it. */
export interface Ready {
  /** The name a device opens, without a trailing dot: `mac.example.ts.net`. */
  name: string;
  /** The login the proxy names the owner by: what the gate's check 5 lets through. */
  login: string;
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; refusal: RemoteRefusal };

/**
 * What the way in serves on the port it uses:
 *   none     nothing: it can be turned on;
 *   ours     this server, and only this server, under `name`, private to the network;
 *   public   this server, but open to the internet too (never by Vitrine): refused, turned off;
 *   other    something else: never taken over;
 *   unknown  an answer this build does not understand: never read as "ours".
 */
export type Serving = (
  | { state: 'none' }
  | { state: 'ours'; name: string }
  | { state: 'public' }
  | { state: 'other' }
  | { state: 'unknown' }
) & {
  /**
   * Set when anything besides ours forwards to this server's port (a TCP forward, another port
   * proxying here): such a request arrives from loopback with no proxy headers, so the gate would
   * count it as this Mac's own. On is refused with it; a stored On goes off with it at the start,
   * and one that is on as soon as a later look finds it (RemoteAccess.look).
   */
  forwarded?: RemoteRefusal;
};

export interface WayIn {
  /** What Settings calls it, in the switch's words: "Tailscale". */
  readonly label: string;
  /** How to stop it by hand, for the docs and the Settings page: one command line. */
  readonly offByHand: string;
  /** Whether it can be used now: installed, running, signed in, HTTPS on; the name and login. */
  check(): Promise<Outcome<Ready>>;
  /** Serves `http://127.0.0.1:<port>` and reads it back; refuses rather than take a port over. */
  on(port: number): Promise<Outcome<Ready>>;
  /** Stops serving this server; leaves alone what it does not recognise as its own. */
  off(port: number): Promise<Outcome<null>>;
  /** What it serves now, read back. */
  status(port: number): Promise<Serving>;
}

/** A refusal: its code, what happened and what to do, in plain words. */
export const refusal = (
  code: RemoteRefusalCode,
  words: string,
  todo: string | null = null,
): RemoteRefusal => ({ code, words: sayHere(words), todo: todo === null ? null : sayHere(todo) });
