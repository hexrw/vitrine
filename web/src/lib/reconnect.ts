// When a page lets go of its streams and takes them back (docs/web.md, "Back after the page was
// hidden"). A phone's browser closes event streams and WebSockets about a second after the page is
// hidden, and what it closed does not always come back. So on a remote client the page closes them
// itself when hidden, and when it shows again reopens them at once and asks once for what it
// missed. It does the same when the network comes back (Wi-Fi to mobile data): the connections of
// the old network may hang without an error. A desk's page keeps its streams through a short look
// elsewhere, and lets go of its event streams once it has been hidden for a while (stayHidden): the
// server does its work for viewers only while a page listens. Shown again, it takes them back the
// same way. Pure: api/page-shown.ts runs it for every stream.

/**
 * Whether the page is in sight (`visibilitychange` and `pagehide`/`pageshow` say), that the network
 * came back (`online`), or that a stream has been open in a hidden desk's page for as long as it
 * may (`lapsed`).
 */
export type PageSight = 'hidden' | 'lapsed' | 'shown' | 'online';

export interface ReconnectState {
  /** The stream was closed for the page being hidden. */
  closed: boolean;
  /** The page is hidden (a remote client's stream is closed then, but for one that stays). */
  hidden: boolean;
}

/**
 * close: let go of the stream; reopen: open it again; refetch: ask once for what was missed;
 * hurry: a stream that waits to try again tries now; look: the page shows and the stream was never
 * let go, so only what went stale meanwhile is asked.
 */
export type ReconnectAction = 'close' | 'reopen' | 'refetch' | 'hurry' | 'look';

export const STREAM_OPEN: ReconnectState = { closed: false, hidden: false };
const STREAM_CLOSED: ReconnectState = { closed: true, hidden: true };

/** How long a hidden desk's page keeps an event stream. */
export const HIDDEN_MS = 30_000;
/** The same for the chat of a session whose turn runs: its reader waits for it elsewhere. */
export const HIDDEN_TURN_MS = 5 * 60_000;

/**
 * How long a hidden desk's page keeps an event stream. `turn`: it is the chat of a session whose
 * turn runs. `notifies`: this page's notifications hang on it, so it stays (null), on a remote
 * client too: that is the iPhone app, and the phone stops the page a while after it is left.
 */
export const stayHidden = ({
  turn = false,
  notifies = false,
}: {
  turn?: boolean;
  notifies?: boolean;
} = {}): number | null => (notifies ? null : turn ? HIDDEN_TURN_MS : HIDDEN_MS);

/**
 * One stream's next state and what to do, for the page going out of sight or coming back. Closed
 * once, it is reopened once and what it missed is asked once (visibilitychange and pageshow may
 * both say `shown`). A remote client's page (`remote`) closes as it is hidden, and opens anew when
 * the network is back while it shows; a desk's closes only when `lapsed`. `stays`: a remote
 * client's that is kept while hidden; as the page shows it is opened anew all the same, since the
 * phone may have cut it with no word.
 */
export function reconnectStep(
  state: ReconnectState,
  sight: PageSight,
  remote: boolean,
  stays = false,
): { state: ReconnectState; actions: ReconnectAction[] } {
  if (sight === 'shown') {
    if (state.closed) return { state: STREAM_OPEN, actions: ['reopen', 'refetch'] };
    if (remote && state.hidden) {
      return { state: STREAM_OPEN, actions: ['close', 'reopen', 'refetch'] };
    }
    if (remote) return { state, actions: [] };
    return { state: STREAM_OPEN, actions: state.hidden ? ['hurry', 'look'] : ['hurry'] };
  }
  if (state.closed) return { state, actions: [] };
  if (sight === 'online') {
    return { state, actions: remote ? ['close', 'reopen', 'refetch'] : ['hurry'] };
  }
  if (sight === 'hidden' && (!remote || stays))
    return { state: { closed: false, hidden: true }, actions: [] };
  return { state: STREAM_CLOSED, actions: ['close'] };
}

export interface HeldStream {
  /** Lets go of the connection: the page is hidden. */
  close(): void;
  /** Opens it again at once: the page shows. */
  open(): void;
  /** Asks once for what was missed while closed. */
  refetch?(): void;
  /** Asks for what went stale while the page was hidden and the stream stayed open. */
  look?(): void;
  /** Tries now if it waits between two tries. */
  hurry?(): void;
  /**
   * How long it may stay open in a hidden desk's page (stayHidden), asked as the page is hidden and
   * again when that time is over. Absent or null: as long as the page is there (a terminal). In a
   * remote client's page only null keeps it.
   */
  hiddenFor?(): number | null;
}

interface Held {
  readonly stream: HeldStream;
  state: ReconnectState;
  /** Calls off the wait before a hidden page lets it go; null when none runs. */
  callOff: (() => void) | null;
}

export interface StreamKeeperOptions {
  /** Whether this page is a remote client's. */
  remote(): boolean;
  now(): number;
  /** Runs `then` after `ms`; the returned function calls it off. */
  after(ms: number, then: () => void): () => void;
}

/** Holds every stream of a page to the rule. */
export class StreamKeeper {
  private readonly held = new Set<Held>();
  /** Since when the page is hidden; null while it shows. */
  private hiddenAt: number | null = null;

  constructor(private readonly options: StreamKeeperOptions) {}

  /** Holds an open stream to the rule until the returned function lets it go. */
  hold(stream: HeldStream): () => void {
    const held: Held = { stream, state: STREAM_OPEN, callOff: null };
    this.held.add(held);
    if (this.hiddenAt !== null) {
      // Opened in a page that is hidden already. A remote client's may be closed by its browser at
      // any time: taken as closed, so that the page asks for what it missed as it shows.
      if (this.options.remote()) held.state = STREAM_CLOSED;
      else this.tell(held, 'hidden', this.options.now());
    }
    return () => {
      held.callOff?.();
      held.callOff = null;
      this.held.delete(held);
    };
  }

  /** The page went out of sight or came back, or the network did. */
  sight(sight: Exclude<PageSight, 'lapsed'>): void {
    if (sight === 'hidden') this.hiddenAt ??= this.options.now();
    else if (sight === 'shown') this.hiddenAt = null;
    for (const held of [...this.held]) this.tell(held, sight, this.hiddenAt);
  }

  private tell(held: Held, sight: PageSight, hiddenAt: number | null): void {
    const remote = this.options.remote();
    const stays = remote && held.stream.hiddenFor?.() === null;
    const step = reconnectStep(held.state, sight, remote, stays);
    held.state = step.state;
    if (hiddenAt === null || held.state.closed) {
      held.callOff?.();
      held.callOff = null;
    } else if (sight === 'hidden' && !held.callOff) {
      this.wait(held, hiddenAt);
    }
    for (const action of step.actions) {
      if (action === 'close') held.stream.close();
      else if (action === 'reopen') held.stream.open();
      else if (action === 'refetch') held.stream.refetch?.();
      else if (action === 'look') held.stream.look?.();
      else held.stream.hurry?.();
    }
  }

  /** Lets the stream go once it has been open in the hidden page for as long as it may. */
  private wait(held: Held, since: number): void {
    const stay = held.stream.hiddenFor?.() ?? null;
    if (stay === null) return;
    const left = since + stay - this.options.now();
    if (left <= 0) {
      this.tell(held, 'lapsed', since);
      return;
    }
    held.callOff = this.options.after(left, () => {
      held.callOff = null;
      this.wait(held, since);
    });
  }
}
