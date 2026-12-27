// Remote access's switch (docs/remote.md, "The switch"): what Settings' On and Off do, and what
// the server's start does with the state it finds. The state lives in the data folder's
// `remote.json` (0600): on or off, the remote name and the owner's login recorded as it was
// turned on, when, and whether the certificate logs' warning was shown. It is no setting: neither
// `vitrine settings`, the helper nor PATCH /api/settings can write it, and only this board's own
// page on this machine reaches the routes that change it (routes.ts).
//
// On: the way in checks and serves (way-in.ts); only then does the gate learn the name and login
// (RemoteSwitch.turnOn), so checks 3 to 8 go live. Off: the gate forgets the name first (check 10:
// the next remote request is refused, every held answer and WebSocket ends), then the way in stops.
// At the start, a state that says on is believed only when the way in still serves this server
// under the same name and the owner's login is the same; otherwise it is off, with the reason.
// While on, the way in is read again every LOOK_EVERY_MS (look): a forward to this server's port
// made since then would let its callers in as this Mac's own, so it goes off with the reason.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homeDir } from '../../core/paths.ts';
import { sayHere } from '../../core/say.ts';
import { timed } from '../../core/timed.ts';
import { writePrivate } from '../../daemon/paths.ts';
import type { RemoteRefusal, RemoteStatusResponse } from '../../shared/types.ts';
import type { RemoteSwitch } from '../gate.ts';
import { type Outcome, type Ready, refusal, type Serving, type WayIn } from './way-in.ts';

/** Where the switch's state is kept. */
export const remoteFile = (): string => join(homeDir(), 'remote.json');

interface Stored {
  on: boolean;
  name: string | null;
  login: string | null;
  since: number | null;
  /** The certificate logs' warning was confirmed once. */
  warned: boolean;
  offReason: string | null;
}

const OFF: Stored = {
  on: false,
  name: null,
  login: null,
  since: null,
  warned: false,
  offReason: null,
};

/** The stored state; off when the file is missing or not what this build writes. */
export function readStored(file: string): Stored {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { ...OFF };
  }
  if (typeof value !== 'object' || value === null) return { ...OFF };
  const v = value as Record<string, unknown>;
  const text = (x: unknown) => (typeof x === 'string' && x !== '' ? x : null);
  const stored: Stored = {
    on: v.on === true,
    name: text(v.name),
    login: text(v.login),
    since: typeof v.since === 'number' ? v.since : null,
    warned: v.warned === true,
    offReason: text(v.offReason),
  };
  if (stored.on && (!stored.name || !stored.login)) return { ...stored, on: false };
  return stored;
}

export const CERTIFICATES = refusal(
  'certificates',
  "Turning remote access on puts this Mac's remote name in public certificate logs, where anyone can read it. Nothing outside your private network can reach the Mac through it.",
  'Confirm to go on; this is asked once.',
);

/** While on: how often what the way in serves is read again. */
export const LOOK_EVERY_MS = 3 * 60_000;

/**
 * At the start, a way in that does not answer yet (the Mac just booted, and its app is still
 * connecting) is asked again this often, for this long, before a stored On goes off.
 */
export const START_AGAIN_MS = 15_000;
export const START_WAIT_MS = 10 * 60_000;

/** How long a check's answer is reused for the page's reads while off. */
const CHECK_KEPT_MS = 5_000;

/** Why a forward to this server's port turns it off, with what to do. */
const forwardedReason = (found: RemoteRefusal): string =>
  [found.words, found.todo].filter(Boolean).join(' ');

export interface RemoteAccessOptions {
  way: WayIn;
  /** The gate's switch: what checks 1, 3 to 8 and 10 read. */
  gate: RemoteSwitch;
  /** The port the server listens on, on loopback: where the way in sends requests. */
  port: () => number;
  file?: string;
  now?: () => number;
  /** Remote access went on or off (pairing forgets its code; the pages hear). */
  changed?: (on: boolean) => void;
  /** How long the start waits for a way in that does not answer yet, and how often it asks. */
  startWaitMs?: number;
  startAgainMs?: number;
  /** It went off by itself, at the start or while on, and why: the owner's Inbox says it. */
  wentOff?: (reason: string) => void;
}

export class RemoteAccess {
  readonly #way: WayIn;
  readonly #gate: RemoteSwitch;
  readonly #port: () => number;
  readonly #file: string;
  readonly #now: () => number;
  readonly #changed: (on: boolean) => void;
  readonly #wentOff: (reason: string) => void;
  readonly #startWaitMs: number;
  readonly #startAgainMs: number;
  #timer: ReturnType<typeof setInterval> | null = null;
  /** Waiting at the start for the way in to answer: since when, and the next time it is asked. */
  #waiting: { since: number; timer: ReturnType<typeof setTimeout> | null } | null = null;
  #stopped = false;
  #stored: Stored;
  #queue: Promise<unknown> = Promise.resolve();
  #checked: { at: number; outcome: Outcome<Ready> } | null = null;
  /** Why the last On or Off did not go through; cleared by the next one that does. */
  #last: RemoteRefusal | null = null;

  constructor({
    way,
    gate,
    port,
    file = remoteFile(),
    now = Date.now,
    changed,
    wentOff,
    startWaitMs = START_WAIT_MS,
    startAgainMs = START_AGAIN_MS,
  }: RemoteAccessOptions) {
    this.#way = way;
    this.#gate = gate;
    this.#port = port;
    this.#file = file;
    this.#now = now;
    this.#changed = changed ?? (() => {});
    this.#wentOff = wentOff ?? (() => {});
    this.#startWaitMs = startWaitMs;
    this.#startAgainMs = startAgainMs;
    this.#stored = readStored(file);
  }

  /** One change at a time: On and Off wait for the one before them. */
  #serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(work, work);
    this.#queue = next.catch(() => {});
    return next;
  }

  #save(stored: Stored): void {
    this.#stored = stored;
    writePrivate(this.#file, `${JSON.stringify(stored, null, 2)}\n`);
  }

  /**
   * The server's start: a stored On is kept only when the way in still serves this server under
   * the same name, for the same login. Remote access stays off until this settles. A way in that
   * does not answer yet is asked again for a while before it is taken for off (START_WAIT_MS).
   */
  start(): Promise<void> {
    return this.#serial(async () => {
      const stored = this.#stored;
      const since = this.#waiting?.since ?? this.#now();
      // Turned on or off by the owner while the start waited: settled.
      if (this.#gate.on || !stored.on || !stored.name || !stored.login) return this.#endWaiting();
      const label = this.#way.label;
      const serving = await this.#way.status(this.#port());
      const ready = serving.state === 'ours' ? await this.#way.check() : null;
      // The server stopped meanwhile: the next start decides.
      if (this.#stopped) return;
      const silent =
        !serving.forwarded &&
        (serving.state === 'unknown' ||
          (ready?.ok === false && ready.refusal.code === 'not-running'));
      if (silent && this.#now() - since < this.#startWaitMs) {
        const timer = setTimeout(() => {
          this.start().catch((error: unknown) => console.error('vitrine: remote access:', error));
        }, this.#startAgainMs);
        timer.unref?.();
        this.#waiting = { since, timer };
        return;
      }
      this.#endWaiting();
      let reason: string | null = null;
      if (serving.forwarded) {
        reason = forwardedReason(serving.forwarded);
      } else if (serving.state === 'unknown') {
        reason = `Vitrine could not read what ${label} serves on this Mac as the server started.`;
      } else if (serving.state !== 'ours') {
        reason = `${label} no longer served Vitrine on this Mac as the server started.`;
      } else if (!ready?.ok) {
        reason = ready?.refusal.words ?? `${label} did not answer as the server started.`;
      } else if (ready.value.login !== stored.login) {
        reason = `The login on ${label} is no longer the one remote access was turned on for.`;
      } else if (ready.value.name !== stored.name || serving.name !== stored.name) {
        reason = "This Mac's remote name changed since remote access was turned on.";
      }
      if (reason === null && this.#gate.turnOn({ name: stored.name, login: stored.login })) {
        this.#changed(true);
        return;
      }
      await this.#offByItself(serving, reason ?? 'Not verified.');
    });
  }

  #endWaiting(): void {
    if (this.#waiting?.timer) clearTimeout(this.#waiting.timer);
    this.#waiting = null;
  }

  /** Stops what is served under this server's port, its own, and keeps and tells the reason. */
  async #offByItself(serving: Serving, why: string): Promise<void> {
    const reason = sayHere(why);
    this.#gate.off();
    this.#save({ ...this.#stored, on: false, since: null, offReason: reason });
    this.#changed(false);
    this.#wentOff(reason);
    if (serving.state === 'ours' || serving.state === 'public') await this.#way.off(this.#port());
  }

  /**
   * While on: reads again what the way in serves, and goes off when something besides it forwards
   * to this server's port or it is open to the internet. An answer that cannot be read changes
   * nothing: one slow command does not end the owner's access.
   */
  look(): Promise<void> {
    return this.#serial(async () => {
      if (!this.#stored.on || !this.#gate.on) return;
      const serving = await this.#way.status(this.#port());
      // Off may have come while it answered: it forgets the name without waiting its turn.
      if (!this.#gate.on) return;
      if (serving.forwarded) await this.#offByItself(serving, forwardedReason(serving.forwarded));
      else if (serving.state === 'public') {
        await this.#offByItself(
          serving,
          `${this.#way.label} opened Vitrine's port on this Mac to the internet.`,
        );
      }
    });
  }

  /** Looks every `everyMs` until stop(); a look runs no command while remote access is off. */
  watch(everyMs = LOOK_EVERY_MS): void {
    this.#stopLooking();
    this.#timer = setInterval(() => {
      timed('remote access look', () => this.look()).catch((error: unknown) =>
        console.error('vitrine: remote access:', error),
      );
    }, everyMs);
    this.#timer.unref?.();
  }

  /** Stops looking and waiting (the server is stopping). */
  stop(): void {
    this.#stopped = true;
    this.#endWaiting();
    this.#stopLooking();
  }

  #stopLooking(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async #check(): Promise<Outcome<Ready>> {
    const at = this.#now();
    if (this.#checked && at - this.#checked.at < CHECK_KEPT_MS) return this.#checked.outcome;
    const outcome = await this.#way.check();
    this.#checked = { at, outcome };
    return outcome;
  }

  /** On or off, the address, and while off whether it could go on and why not. */
  async status(): Promise<RemoteStatusResponse> {
    const stored = this.#stored;
    const on = this.#gate.on;
    const base = {
      way: this.#way.label,
      warnCertificates: !stored.warned,
      offByHand: this.#way.offByHand,
      offReason: stored.offReason,
      waiting: this.#waiting !== null,
    };
    if (on) {
      return {
        ...base,
        on: true,
        address: `https://${on.name}`,
        name: on.name,
        login: on.login,
        since: stored.since,
        ready: true,
        refusal: this.#last,
      };
    }
    const checked = await this.#check();
    return {
      ...base,
      on: false,
      address: null,
      name: checked.ok ? checked.value.name : null,
      login: checked.ok ? checked.value.login : null,
      since: null,
      ready: checked.ok,
      refusal: checked.ok ? this.#last : checked.refusal,
    };
  }

  /** On: the way in serves this server, read back; then the gate. `acknowledged`: the warning. */
  turnOn(acknowledged = false): Promise<RemoteStatusResponse> {
    return this.#serial(async () => {
      if (this.#gate.on) return this.status();
      if (!this.#stored.warned && !acknowledged) {
        this.#last = CERTIFICATES;
        return this.status();
      }
      this.#checked = null;
      const done = await this.#way.on(this.#port());
      if (!done.ok) {
        this.#last = done.refusal;
        return this.status();
      }
      const { name, login } = done.value;
      if (!this.#gate.turnOn({ name, login })) {
        await this.#way.off(this.#port());
        this.#last = refusal('no-name', `The remote name "${name}" is not one host name.`, null);
        return this.status();
      }
      this.#endWaiting();
      this.#last = null;
      this.#save({ on: true, name, login, since: this.#now(), warned: true, offReason: null });
      this.#changed(true);
      return this.status();
    });
  }

  /** Off: the gate forgets the name and ends what devices hold open, then the way in stops. */
  turnOff(): Promise<RemoteStatusResponse> {
    // Check 10 at once, not after a change in progress: the name is forgotten before any wait.
    this.#gate.off();
    return this.#serial(async () => {
      this.#endWaiting();
      this.#gate.off();
      const wasOn = this.#stored.on;
      this.#save({ ...this.#stored, on: false, since: null, offReason: null });
      if (wasOn) this.#changed(false);
      this.#checked = null;
      const done = await this.#way.off(this.#port());
      this.#last = done.ok ? null : done.refusal;
      return this.status();
    });
  }
}
