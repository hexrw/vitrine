// The session daemon's protocol, on its Unix socket (<data>/terminals/daemon.sock, mode 0600).
//
// Both ways the stream is a sequence of frames: one type byte, the payload's length as a 32-bit
// big-endian number, then the payload.
//
//   1  JSON   a control message (UTF-8), one of the types below
//   2  DATA   terminal bytes: output from the daemon, keyboard input to it
//   3  SCREEN a snapshot (from the daemon): escape sequences that redraw the screen and its
//             scrollback on an emulator that was just reset to the size of the last `size`
//
// A connection either makes calls ({t:'call'} answered by {t:'result'} with the same id, any
// number, in any order) or attaches to one session: {t:'attach'} is answered by {t:'attached'},
// then {t:'size'} and a SCREEN frame, then live DATA frames in order. While attached, DATA frames
// from the client are typed into the terminal, and {t:'resize'}, {t:'snapshot'} (send a fresh
// snapshot; a client that fell behind asks for one) and {t:'detach'} are accepted. The daemon
// sends {t:'size'} whenever the terminal's size changes, {t:'state'} when the session starts,
// exits or is removed, and {t:'error'} before closing a connection it refuses.
//
// A session run through the Agent SDK (backing 'chat') has no terminal. {t:'attach', view:'sdk'}
// streams it as JSON frames only (SdkFrame in src/shared/types.ts), in this order: `attached`;
// with `since`, an `sdk-gap` when some of what was asked is gone, then the `sdk` messages after
// it; an `sdk-request` for each request held, oldest first; `sdk-state`; then all of them live.
// An attach without the view, and a DATA frame or a `resize` in it, are refused with an error
// frame saying SDK_NO_TERMINAL. A viewer that falls behind gets `sdk-gap` in place of what it
// missed. Daemons with SDK_FEATURE have this.
import { isDefaultStart, RESTART_FIRST, startDefaults } from '../shared/start-options.ts';
import type {
  AppSettings,
  HostedBacking,
  HostedSession,
  HostedStartOptions,
  SdkAnswerResult,
  SdkContentBlock,
  SdkControlCall,
  SdkFrame,
  SdkHeld,
  SdkPriority,
  SdkRelayed,
  SdkState,
} from '../shared/types.ts';

/** Bumped when the protocol changes incompatibly; install.sh restarts the daemon only then. */
export const PROTOCOL = 1;

export const FRAME_JSON = 1;
export const FRAME_DATA = 2;
export const FRAME_SCREEN = 3;
export type FrameType = typeof FRAME_JSON | typeof FRAME_DATA | typeof FRAME_SCREEN;

/** No frame is larger; a peer that sends one is cut off. */
export const MAX_FRAME = 16 * 1024 * 1024;

export interface Frame {
  type: FrameType;
  payload: Uint8Array;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeFrame(type: FrameType, payload: Uint8Array | string): Uint8Array {
  const body = typeof payload === 'string' ? encoder.encode(payload) : payload;
  const out = new Uint8Array(5 + body.byteLength);
  out[0] = type;
  new DataView(out.buffer).setUint32(1, body.byteLength);
  out.set(body, 5);
  return out;
}

export const jsonFrame = (message: ServerMessage | ClientMessage): Uint8Array =>
  encodeFrame(FRAME_JSON, JSON.stringify(message));

/** Splits a byte stream into frames; throws on a frame type it does not know or one too large. */
export class FrameReader {
  #buffer = new Uint8Array(0);

  push(chunk: Uint8Array): Frame[] {
    let joined = chunk;
    if (this.#buffer.byteLength > 0) {
      joined = new Uint8Array(this.#buffer.byteLength + chunk.byteLength);
      joined.set(this.#buffer);
      joined.set(chunk, this.#buffer.byteLength);
    }
    const view = new DataView(joined.buffer, joined.byteOffset, joined.byteLength);
    const frames: Frame[] = [];
    let at = 0;
    while (joined.byteLength - at >= 5) {
      const type = joined[at];
      const length = view.getUint32(at + 1);
      if (type !== FRAME_JSON && type !== FRAME_DATA && type !== FRAME_SCREEN) {
        throw new Error(`unknown frame type ${type}`);
      }
      if (length > MAX_FRAME) throw new Error(`frame of ${length} bytes is too large`);
      if (joined.byteLength - at - 5 < length) break;
      frames.push({ type, payload: joined.slice(at + 5, at + 5 + length) });
      at += 5 + length;
    }
    this.#buffer = joined.slice(at);
    return frames;
  }
}

export const decodeText = (payload: Uint8Array): string => decoder.decode(payload);

/** A JSON frame's message, or null when it is not an object with a string `t`. */
export function parseMessage(payload: Uint8Array): { t: string; [key: string]: unknown } | null {
  try {
    const value: unknown = JSON.parse(decoder.decode(payload));
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      const t = record.t;
      if (typeof t === 'string') return { ...record, t };
    }
  } catch {
    // not JSON
  }
  return null;
}

// --------------------------------------------------------------------- calls

export interface CreateParams {
  cwd: string;
  title?: string | null;
  /** The first prompt, given to claude as its argument. */
  prompt?: string | null;
  /** A Claude session id to resume instead of starting a new one. */
  resume?: string | null;
  /**
   * The model for this start only (`claude --model`): Claude Code's settings are not written, so
   * other sessions keep their default, and a later wake starts with the default again. A daemon
   * without the 'model' feature (Hello.features) ignores it: ask hello first (modelRefusal).
   */
  model?: string | null;
  /**
   * How claude starts for this session (src/shared/start-options.ts), the whole record, kept with
   * it and applied at each start of its terminal. Absent: the defaults (the settings
   * startPermissionMode, startEffort, startAddDirs) as they are now; null or {}: none. The daemon
   * checks it itself and refuses anything else. A daemon without the 'start-options' feature
   * ignores it: ask hello first (startOptionsRefusal).
   */
  startOptions?: HostedStartOptions | null;
  /**
   * What it runs in; absent: a terminal. 'chat' is through the Agent SDK. A daemon without the
   * 'sdk' feature ignores it and starts a terminal: ask hello first (backingRefusal).
   */
  backing?: HostedBacking;
  cols?: number;
  rows?: number;
  /** The caller's SSH agent, used when the daemon has none that works. */
  sshAuthSock?: string | null;
}

/** Each call's parameters and answer. */
export interface Calls {
  hello: { params: Record<string, never>; result: Hello };
  list: { params: Record<string, never>; result: HostedSession[] };
  get: { params: { id: string }; result: HostedSession };
  create: { params: CreateParams; result: HostedSession };
  /** Starts it, in its turn in the wake queue; answers once it runs. */
  wake: {
    params: { id: string; cols?: number; rows?: number; sshAuthSock?: string | null };
    result: HostedSession;
  };
  /**
   * Puts a wake in the queue and answers at once, with `wakeAhead`; viewers hear each move of the
   * queue and the start (`state`). Older daemons answer `unknown method queueWake`.
   */
  queueWake: { params: { id: string; cols?: number; rows?: number }; result: HostedSession };
  stop: { params: { id: string }; result: HostedSession };
  remove: { params: { id: string }; result: { removed: true } };
  rename: { params: { id: string; title: string | null }; result: HostedSession };
  reorder: { params: { ids: string[] }; result: HostedSession[] };
  /**
   * Types raw bytes (as text with escapes) into a running session. One through the Agent SDK
   * refuses them (409, SDK_NO_TERMINAL), `vitrine session keys` included, except a lone Esc,
   * which interrupts the turn.
   */
  send: { params: { id: string; data: string }; result: { sent: number } };
  /**
   * Types a prompt and submits it: wakes a sleeping session first and waits until Claude is
   * ready; refused while Claude waits on a question unless `force`. The daemon routes it by the
   * session's backing: one through the Agent SDK gets it as a message with priority `next`.
   */
  prompt: { params: { id: string; text: string; force?: boolean }; result: HostedSession };
  /**
   * The screen as plain text: the visible rows, or the last `lines` rows with scrollback. A
   * session through the Agent SDK has none: its last reply's text, with `draft` null.
   */
  read: { params: { id: string; lines?: number }; result: ReadResult };

  // Sessions through the Agent SDK. An older daemon answers each of these `unknown method`, so ask
  // hello for SDK_FEATURE first (backingRefusal). Each fails, as any call does, with 400 for
  // params that do not fit, 404 for no such session and 409 for a session in a terminal. What can
  // happen in normal use is answered instead: `ok: false`, with `why` in words for the owner.

  /**
   * What a server that comes later needs: the requests held, oldest first, the newest message's
   * `seq` (attach with it as `since` to miss none) and the state. For a session that does not
   * run: no requests, and a state with `pid` null.
   */
  sdkPending: {
    params: { id: string };
    result: { requests: SdkHeld[]; seq: number; state: SdkState };
  };
  /**
   * Answers a held request; the first answer counts. Refused: the request is not held any more
   * (answered elsewhere, cancelled, lost), or `result` is of another kind (a tool's for an
   * elicitation), which leaves it held.
   */
  sdkAnswer: {
    params: { id: string; requestId: string; result: SdkAnswerResult };
    result: { ok: true } | { ok: false; why: string };
  };
  /**
   * Says that this connection's server shows a held elicitation, or a dialog of Claude Code's own,
   * to a person: the daemon then no longer declines it after its time. It waits until it is answered, cancelled or lost; once the
   * last connection that holds it has closed, its time runs again from the start. So make the call
   * on the connection that is attached: one made for the call alone lets go of it at once. Any
   * number of connections may hold one request, and one may say so twice. Refused: the request is
   * not held any more, or is a tool's, which has no time limit. Ask hello for SDK_HOLD_FEATURE
   * first.
   */
  sdkHold: {
    params: { id: string; requestId: string };
    result: { ok: true } | { ok: false; why: string };
  };
  /**
   * Calls one method of the running session; `value` is what the SDK answered, absent when
   * nothing. Refused: the session does not run, Claude Code refused, or a mode this session may
   * not take (`bypassPermissions`). The daemon does not know who asks: whether a paired device may
   * is the server's to check.
   */
  sdkControl: {
    params: { id: string } & SdkControlCall;
    result: { ok: true; value?: unknown } | { ok: false; why: string };
  };
  /**
   * Sends a message made of blocks (images), or one with a priority; plain text goes through
   * `prompt`. Wakes a sleeping session first, as `prompt` does. `priority` absent: `next`. `uuid`
   * names the message, in the transcript too: one sent already is answered ok and not sent again;
   * absent, the daemon makes it. The whole call fits in one frame (MAX_FRAME). Refused: the
   * session could not start, or no content.
   */
  sdkSend: {
    params: { id: string; content: SdkContentBlock[]; priority?: SdkPriority; uuid?: string };
    result: { ok: true; uuid: string } | { ok: false; why: string };
  };
  /** Takes back a queued message. Refused: Claude has read it already, or there is none such. */
  sdkWithdraw: {
    params: { id: string; uuid: string };
    result: { ok: true } | { ok: false; why: string };
  };
  /**
   * The messages after `seq` that the daemon's ring still holds, oldest first (0: all of them),
   * and the newest one's `seq`. `gap`: some after `seq` are gone, or `seq` is newer than any (a
   * restarted daemon counts anew): read the transcript.
   */
  sdkSince: {
    params: { id: string; seq: number };
    result: { messages: SdkRelayed[]; gap: boolean; seq: number };
  };
  /**
   * Moves a session between a terminal and the Agent SDK, the same Claude session going on
   * (switch.ts). The one call of these that a session in a terminal takes. One that runs is
   * stopped and started again as the other kind, and the answer comes once it runs; one that
   * sleeps only changes its kind. That kind already: ok, and nothing is done. Refused: it starts,
   * ends, works, waits on the owner, holds unsent text, runs something in the background, has
   * ended or is archived; or the other kind cannot run it. `why` also says how a switch that
   * failed on its way left the session. Ask hello for SDK_SWITCH_FEATURE first.
   */
  switchBacking: {
    params: { id: string; to: HostedBacking };
    result: { ok: true } | { ok: false; why: string };
  };
}

export type Method = keyof Calls;

/** Hello.features of a daemon that starts claude with the model a create names. */
export const MODEL_FEATURE = 'model';

/** A model name or alias as `claude --model` takes it: `sonnet`, `claude-opus-5-5`, `opus[1m]`. */
export const MODEL_NAME = /^[A-Za-z0-9][\w.:/@[\]-]{0,99}$/;

/**
 * Why a create naming `model` cannot go to this daemon, or null when it can: a name `claude
 * --model` would not take, or a daemon too old to pass it on (it would start the default model).
 */
export function modelRefusal(model: string, hello: Pick<Hello, 'features'> | null): string | null {
  if (!MODEL_NAME.test(model)) return `not a model name: ${model}`;
  if (!hello) return null;
  if (!hello.features?.includes(MODEL_FEATURE)) {
    return (
      'the session daemon runs an older build that cannot choose the model: start without one, ' +
      'or have the daemon restarted first, once nothing works (vitrine daemon restart --when-idle)'
    );
  }
  return null;
}

/**
 * Hello.features of a daemon that keeps a create's start options with the session and applies
 * them at each start; it also fills in the defaults for a create without them.
 */
export const START_OPTIONS_FEATURE = 'start-options';

/**
 * Why a create whose start options are `options` (the request's, else the defaults) cannot go to
 * this daemon, or null when it can: a daemon without the feature would start claude without
 * them, and a session must not start looser than asked, or be shown with options it lacks.
 * Unknown (no hello): null, as modelRefusal.
 */
export function startOptionsRefusal(
  options: HostedStartOptions | null | undefined,
  hello: Pick<Hello, 'features'> | null,
): string | null {
  if (isDefaultStart(options) || !hello) return null;
  return hello.features?.includes(START_OPTIONS_FEATURE) ? null : RESTART_FIRST;
}

/**
 * startOptionsRefusal for a create that names no start options, so that the defaults in
 * `settings` apply (a routine, a wake-up "fresh"): the daemon is asked only when they are other
 * than Claude Code's own.
 */
export async function defaultsRefusal(
  settings: Partial<AppSettings>,
  hello: () => Promise<Pick<Hello, 'features'> | null>,
): Promise<string | null> {
  const defaults = startDefaults(settings);
  return isDefaultStart(defaults) ? null : startOptionsRefusal(defaults, await hello());
}

/** Hello.features of a daemon that starts no session that is on its way to another computer. */
export const MOVES_FEATURE = 'moves';

/** Hello.features of a daemon that runs sessions through the Agent SDK. */
export const SDK_FEATURE = 'sdk';

/** Hello.features of a daemon that moves a session between the kinds (switchBacking). */
export const SDK_SWITCH_FEATURE = 'sdk-switch';

/** Hello.features of a daemon that lets a server hold an MCP server's question (sdkHold). */
export const SDK_HOLD_FEATURE = 'sdk-hold';

/**
 * Hello.features of a daemon whose sessions through the Agent SDK keep a copy of each file before
 * Claude changes it, and put the files back (sdkControl's rewindFiles).
 */
export const SDK_FILES_FEATURE = 'sdk-files';

/**
 * What a session through the Agent SDK answers to anything that needs a terminal: an attach
 * without `view: 'sdk'`, keys, `send` (except a lone Esc) and `resize`.
 */
export const SDK_NO_TERMINAL = 'This session runs without a terminal.';
/** After a forced stop of the daemon: why one without a terminal is not woken yet. */
export const FINISHES_TURN =
  'Claude still finishes the turn it was in when the session daemon was cut off. ' +
  'The session wakes by itself once that turn has ended: send this again then.';

/** Why a build whose daemon lacks SDK_FEATURE cannot run a session through the Agent SDK. */
export const SDK_NOT_YET =
  'This build’s session daemon cannot run sessions through the Agent SDK yet.';

/**
 * Why a session with this backing cannot go to the running daemon, or null when it can. `own` is
 * what this build's daemon announces (FEATURES in daemon.ts): a restart helps only when that has
 * the feature. Unknown (no hello) with a build that has it: null, as modelRefusal.
 */
export function backingRefusal(
  backing: HostedBacking | null | undefined,
  hello: Pick<Hello, 'features'> | null,
  own: readonly string[],
): string | null {
  if (backing !== 'chat' || hello?.features?.includes(SDK_FEATURE)) return null;
  if (!own.includes(SDK_FEATURE)) return SDK_NOT_YET;
  return hello ? RESTART_FIRST : null;
}

export interface Hello {
  protocol: number;
  pid: number;
  startedAt: number;
  /** The Bun the daemon runs on (built with); absent from daemons built before it was added. */
  bun?: string;
  socket: string;
  running: number;
  sessions: number;
  /**
   * What this daemon does beyond protocol 1: wake-queue (queueWake, wakeAhead), restart-resume
   * (rule C, lifecycle.json), draft (ReadResult.draft), model (CreateParams.model),
   * start-options (CreateParams.startOptions), sdk (SDK_FEATURE: CreateParams.backing, the sdk
   * calls and the attach view), sdk-switch (switchBacking), sdk-hold (sdkHold),
   * sdk-files (sdkControl's rewindFiles). Absent from older daemons.
   */
  features?: string[];
}

export interface ReadResult {
  text: string;
  cols: number;
  rows: number;
  state: HostedSession['state'];
  /** Text typed in Claude Code's input box and not sent (see promptDraft); absent from older daemons. */
  draft?: string | null;
}

// ------------------------------------------------------------------ messages

export type ClientMessage =
  | { t: 'call'; id: number; method: Method; params: unknown }
  | {
      t: 'attach';
      session: string;
      cols?: number;
      rows?: number;
      /** Wake a sleeping session (an exited one too with 'any'). */
      wake?: boolean | 'any';
      /** Watch only: the size and keyboard of this client never count. */
      readOnly?: boolean;
      /**
       * sdk: a session through the Agent SDK, as SdkFrames; `cols` and `rows` are then not read.
       * Absent: the terminal. A session of the other kind refuses it with an error frame. An older
       * daemon ignores it and streams a terminal: ask hello first (backingRefusal).
       */
      view?: 'sdk';
      /** With view sdk: first the messages after this `seq`, as sdkSince; absent: only new ones. */
      since?: number;
    }
  /** Refused by a session through the Agent SDK (SDK_NO_TERMINAL). */
  | { t: 'resize'; cols: number; rows: number }
  | { t: 'snapshot' }
  | { t: 'detach' };

export type ServerMessage =
  | { t: 'result'; id: number; ok: true; value: unknown }
  /** `status`: 400 bad input, 404 no such session, 409 not possible now. */
  | { t: 'result'; id: number; ok: false; error: string; status?: number }
  | { t: 'attached'; session: HostedSession }
  | { t: 'size'; cols: number; rows: number }
  | { t: 'state'; session: HostedSession }
  /** `stopped`: the stop was asked for (stop, remove, the daemon ending). */
  | { t: 'exit'; code: number | null; signal: string | null; stopped?: boolean }
  | { t: 'removed' }
  | { t: 'error'; message: string }
  /** Only to an attach with `view: 'sdk'`. */
  | SdkFrame;
