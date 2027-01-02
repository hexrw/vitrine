// The browser's side of a hosted session's terminal WebSocket (the contract is in
// src/shared/types.ts, hosted sessions): reading the server's frames, writing the browser's, and
// how long to wait before connecting again. No DOM here, so it runs (and is tested) anywhere.
import { FROM_QUERY } from '@shared/sent-hint';
import type {
  HostedSession,
  HostedTerminalClientMessage,
  HostedTerminalServerMessage,
} from '@shared/types';

/** Binary frames start with one type byte. */
export const FRAME_OUTPUT = 2;
export const FRAME_SNAPSHOT = 3;
export const FRAME_INPUT = 2;

/** The server closed the socket because the session daemon closed the terminal: connect again. */
export const CLOSE_DAEMON_CLOSED = 1012;
/** The server has no session daemon to relay to. */
export const CLOSE_NO_DAEMON = 1011;

export interface TerminalSize {
  cols: number;
  rows: number;
}

export type ServerFrame =
  | { kind: 'message'; message: HostedTerminalServerMessage }
  | { kind: 'output'; bytes: Uint8Array }
  | { kind: 'snapshot'; bytes: Uint8Array }
  | { kind: 'ignored' };

const IGNORED: ServerFrame = { kind: 'ignored' };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const isSize = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0;

const isSession = (v: unknown): v is HostedSession =>
  isRecord(v) && typeof v.id === 'string' && typeof v.state === 'string';

const codeOrNull = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const textOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** A JSON text frame as a server message; null when it is not one this page knows. */
export function parseServerMessage(text: string): HostedTerminalServerMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  switch (value.t) {
    case 'attached':
    case 'state':
      return isSession(value.session) ? { t: value.t, session: value.session } : null;
    case 'size':
      return isSize(value.cols) && isSize(value.rows)
        ? { t: 'size', cols: value.cols, rows: value.rows }
        : null;
    case 'exit':
      return {
        t: 'exit',
        code: codeOrNull(value.code),
        signal: textOrNull(value.signal),
        stopped: value.stopped === true,
      };
    case 'removed':
      return { t: 'removed' };
    case 'fit':
      return typeof value.fitted === 'boolean' ? { t: 'fit', fitted: value.fitted } : null;
    case 'error':
      return { t: 'error', message: textOrNull(value.message) ?? 'the terminal refused' };
    default:
      return null;
  }
}

/** One frame from the server: a JSON message, terminal output, or a snapshot. */
export function parseServerFrame(data: unknown): ServerFrame {
  if (typeof data === 'string') {
    const message = parseServerMessage(data);
    return message ? { kind: 'message', message } : IGNORED;
  }
  let bytes: Uint8Array;
  if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
  else if (data instanceof Uint8Array) bytes = data;
  else return IGNORED;
  if (bytes.byteLength === 0) return IGNORED;
  const body = bytes.subarray(1);
  if (bytes[0] === FRAME_OUTPUT) return { kind: 'output', bytes: body };
  if (bytes[0] === FRAME_SNAPSHOT) return { kind: 'snapshot', bytes: body };
  return IGNORED;
}

const encoder = new TextEncoder();

/** Typed text (UTF-8) as a keyboard frame. */
export function encodeInput(text: string): Uint8Array<ArrayBuffer> {
  const body = encoder.encode(text);
  const frame = new Uint8Array(body.byteLength + 1);
  frame[0] = FRAME_INPUT;
  frame.set(body, 1);
  return frame;
}

/** Bytes given as a string of char codes 0-255 (xterm's onBinary: mouse reports) as a keyboard frame. */
export function encodeBinaryInput(binary: string): Uint8Array<ArrayBuffer> {
  const frame = new Uint8Array(binary.length + 1);
  frame[0] = FRAME_INPUT;
  for (let i = 0; i < binary.length; i++) frame[i + 1] = binary.charCodeAt(i) & 0xff;
  return frame;
}

export const encodeMessage = (message: HostedTerminalClientMessage): string =>
  JSON.stringify(message);

/** The WebSocket address of a session's terminal on the page's own server. */
export function terminalUrl(
  page: { protocol: string; host: string },
  id: string,
  token: string,
  size: TerminalSize | null,
  /** What the page says of where it is shown (lib/sent-from.ts). */
  hints = '',
): string {
  const scheme = page.protocol === 'https:' ? 'wss:' : 'ws:';
  const query = new URLSearchParams({ token });
  if (hints) query.set(FROM_QUERY, hints);
  if (size) {
    query.set('cols', String(size.cols));
    query.set('rows', String(size.rows));
  }
  return `${scheme}//${page.host}/api/hosted-sessions/${encodeURIComponent(id)}/terminal?${query}`;
}

/**
 * How long to wait before the next attempt: quick at first, then doubling up to a cap, with up
 * to a fifth more at random so that many pages do not come back in step. `slow` is for a daemon
 * that is not running, which takes a person to start.
 */
export function reconnectDelay(attempt: number, slow = false, random = Math.random): number {
  const base = slow ? 2000 : 250;
  const cap = slow ? 15_000 : 8000;
  const delay = Math.min(cap, base * 2 ** Math.max(0, attempt));
  return Math.round(delay * (1 + 0.2 * random()));
}

/** Whether two sizes are the same. */
export const sameSize = (a: TerminalSize | null, b: TerminalSize | null): boolean =>
  a !== null && b !== null && a.cols === b.cols && a.rows === b.rows;
