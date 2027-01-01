// The words about a restart of the session daemon that waits for a quiet moment (docs/sessions.md,
// "Restarting the daemon when nothing works"): what it waits for, until when, and how the last one
// ended. The same on the Settings page, in the Inbox, in `vitrine daemon status` and in `vitrine
// doctor`.
import { momentText, type TimePrefs } from './time-format.ts';
import type {
  DaemonRestartEnd,
  DaemonRestartRequest,
  DaemonRestartResponse,
  DaemonWait,
} from './types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How long a request waits when it does not say, and the least and the most it may say. */
export const RESTART_WAIT_MS = 24 * HOUR;
export const RESTART_WAIT_MIN_MS = 5 * MINUTE;
export const RESTART_WAIT_MAX_MS = 7 * 24 * HOUR;

/** The command that asks for it, as every other place names it. */
export const WHEN_IDLE_COMMAND = 'vitrine daemon restart --when-idle';

/** How long it may wait, or why not. */
export function restartWaitRefusal(ms: number): string | null {
  if (!Number.isFinite(ms) || ms < RESTART_WAIT_MIN_MS) {
    return 'the latest moment is at least 5 minutes away';
  }
  return ms > RESTART_WAIT_MAX_MS ? 'the latest moment is at most 7 days away' : null;
}

const NAMES_MAX = 3;
const NAME_LENGTH = 48;

const short = (name: string): string => {
  const line = name.replace(/\s+/g, ' ').trim();
  return line.length > NAME_LENGTH ? `${line.slice(0, NAME_LENGTH - 1).trimEnd()}…` : line;
};

/** " (Shop, Docs and 2 more)"; nothing without names. */
function named(names: readonly string[]): string {
  if (names.length === 0) return '';
  const shown = names.slice(0, NAMES_MAX).map(short).join(', ');
  const more = names.length - NAMES_MAX;
  return ` (${shown}${more > 0 ? ` and ${more} more` : ''})`;
}

const sessions = (n: number, one: string, many: string): string =>
  n === 1 ? `1 session ${one}` : `${n} sessions ${many}`;

/** One thing it waits for: "2 sessions are working (Shop, Docs)". */
export function waitWords({ why, count, names }: DaemonWait): string {
  const who = named(names);
  switch (why) {
    case 'daemon':
      return 'the session daemon does not answer';
    case 'working':
      return `${sessions(count, 'is working', 'are working')}${who}`;
    case 'waits':
      return `${sessions(count, 'has a question waiting', 'have a question waiting')}${who}`;
    case 'starting':
      return `${sessions(count, 'is starting', 'are starting')}${who}`;
    case 'typed':
      return `${sessions(count, 'was typed into a moment ago', 'were typed into a moment ago')}${who}`;
    case 'draft':
      return `${sessions(count, 'has text typed and not sent', 'have text typed and not sent')}${who}`;
    case 'background':
      return `${sessions(count, 'runs something in the background', 'run something in the background')}${who}`;
    case 'moving':
      return `${sessions(count, 'is moving to another computer', 'are moving to another computer')}${who}`;
    case 'routine':
      return count === 1 ? 'a routine runs' : `${count} routines run`;
    case 'due':
      return 'a wake-up or a routine is due within 3 minutes';
    case 'load':
      return 'this computer is under too much load';
  }
}

/** Everything it waits for, in one line; what it does next when that is nothing. */
export function waitsLine(r: Pick<DaemonRestartResponse, 'state' | 'waits'>): string {
  if (r.state === 'restarting') return 'it restarts now';
  if (r.waits.length > 0) return r.waits.map(waitWords).join(', ');
  return r.state === 'quiet'
    ? 'nothing works now: it restarts once that has lasted a minute'
    : 'looking whether anything works';
}

/** "asked at 02:10; latest at 07:00". */
export function untilLine(
  request: Pick<DaemonRestartRequest, 'by' | 'title' | 'askedAt' | 'until'>,
  now: number,
  prefs: TimePrefs,
  locale?: string,
): string {
  const who = request.by === 'session' ? ` by “${short(request.title ?? 'a session')}”` : '';
  const at = (ms: number) => momentText(ms, now, prefs, locale);
  return `asked${who} ${at(request.askedAt)}; latest ${at(request.until)}`;
}

/** The whole of it: "Waits to restart the session daemon: 1 session is working (Shop); asked …". */
export const pendingLine = (
  r: Pick<DaemonRestartResponse, 'state' | 'waits'> & { request: DaemonRestartRequest },
  now: number,
  prefs: TimePrefs,
  locale?: string,
): string =>
  `Waits to restart the session daemon: ${waitsLine(r)}; ${untilLine(r.request, now, prefs, locale)}`;

const broughtBack = ({ resumed = 0, asleep = 0 }: DaemonRestartEnd): string => {
  const back =
    resumed === 1 ? '1 session was brought back' : `${resumed} sessions were brought back`;
  const rest = asleep === 1 ? '1 sleeps until you open it' : `${asleep} sleep until you open them`;
  if (resumed === 0 && asleep === 0) return 'no session was running';
  if (asleep === 0) return back;
  return resumed === 0
    ? asleep === 1
      ? '1 session sleeps until you open it'
      : `${asleep} sessions sleep until you open them`
    : `${back}, ${rest}`;
};

/** What a restart did: "2 sessions were brought back, 3 sleep until you open them. New in it: …". */
export function doneLine(end: DaemonRestartEnd): string {
  const news = end.features?.length ? `. New in it: ${end.features.join(', ')}` : '';
  return `${broughtBack(end)}${news}`;
}

/** How the last request ended, for where the next one is asked for. */
export function endLine(
  end: DaemonRestartEnd,
  now: number,
  prefs: TimePrefs,
  locale?: string,
): string {
  const at = momentText(end.at, now, prefs, locale);
  switch (end.how) {
    case 'done':
      return `Last restarted ${at}: ${doneLine(end)}.`;
    case 'other':
      return `The last one asked for ended ${at}: the daemon had been restarted another way.`;
    case 'cancelled':
      return `The last one asked for was called off ${at}.`;
    case 'expired':
      return `The last one asked for was given up ${at}: no quiet moment came in time.`;
    case 'failed':
      return `The last one failed ${at}: ${end.why ?? 'the reason is in the server’s log'}.`;
  }
}
