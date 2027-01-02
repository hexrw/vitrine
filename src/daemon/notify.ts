// System notifications from the session daemon: when a session starts waiting on the owner, or
// finishes a turn after working for a while.
//
// macOS: terminal-notifier when it is installed (a click opens the session's page), otherwise
// osascript's `display notification` (no click action; it shows as Script Editor). Linux:
// notify-send when present. Rate-limited per session and overall; the sessionNotifications
// setting turns them off. $VITRINE_NOTIFY_LOG makes them lines in a file instead (tests).
import { appendFileSync } from 'node:fs';

export interface Notice {
  /** The hosted session. */
  session: string;
  title: string;
  body: string;
  /** Opened on a click, where the notifier supports it. */
  url?: string;
}

/** A session gets at most one notification per this long. */
export const PER_SESSION_MS = 30_000;
/** And all of them together at most this many per minute. */
export const PER_MINUTE = 6;

const EXTRA_PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];

function which(tool: string): string | null {
  const path = [process.env.PATH ?? '', ...EXTRA_PATH].join(':');
  return Bun.which(tool, { PATH: path });
}

export function command(
  notice: Notice,
  platform: string = process.platform,
  find: (tool: string) => string | null = which,
): string[] | null {
  if (platform === 'darwin') {
    const notifier = find('terminal-notifier');
    if (notifier) {
      return [
        notifier,
        '-title',
        notice.title,
        '-message',
        notice.body,
        '-group',
        `vitrine-${notice.session}`,
        ...(notice.url ? ['-open', notice.url] : []),
      ];
    }
    // The text goes in as arguments, never into the script.
    return [
      'osascript',
      '-e',
      'on run argv',
      '-e',
      'display notification (item 2 of argv) with title (item 1 of argv)',
      '-e',
      'end run',
      notice.title,
      notice.body,
    ];
  }
  const send = find('notify-send');
  // The desktop reads markup in the text; neither is an option, whatever it begins with.
  const body = notice.body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return send ? [send, '--app-name=Vitrine', '--', notice.title, body] : null;
}

export class Notifier {
  readonly #last = new Map<string, number>();
  #sent: number[] = [];

  constructor(
    /** Whether notifications are on now (the owner's setting). */
    private readonly enabled: () => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  /** Sends it unless off or rate-limited; returns whether it went out. */
  notify(notice: Notice): boolean {
    if (!this.enabled()) return false;
    const now = this.now();
    if (now - (this.#last.get(notice.session) ?? 0) < PER_SESSION_MS) return false;
    this.#sent = this.#sent.filter((at) => now - at < 60_000);
    if (this.#sent.length >= PER_MINUTE) return false;
    this.#last.set(notice.session, now);
    this.#sent.push(now);
    const log = process.env.VITRINE_NOTIFY_LOG;
    if (log) {
      appendFileSync(log, `${JSON.stringify({ ...notice, at: now })}\n`);
      return true;
    }
    const argv = command(notice);
    if (!argv) return false;
    try {
      Bun.spawn(argv, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }).unref();
      return true;
    } catch {
      return false;
    }
  }
}
