// The server's own way to show a system notification (docs/notifications.md), for when neither the
// desktop app nor a page can: on a Mac terminal-notifier where it is installed, with the session's
// picture, a click that opens its page and one that takes the older one's place; else osascript,
// which has neither and shows as Script Editor. On Linux notify-send, with the picture. None of
// them has a button. $VITRINE_NOTIFY_LOG makes each a line in a file instead (tests).
import { appendFileSync } from 'node:fs';
import { localUrl } from '../core/paths.ts';
import { runCommand } from '../core/run.ts';
import type { SystemNotice } from '../shared/types.ts';

const EXTRA_PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
const SEND_MS = 10_000;

const which = (tool: string): string | null =>
  Bun.which(tool, { PATH: [process.env.PATH ?? '', ...EXTRA_PATH].join(':') });

/**
 * A text as the value of an option: never read as an option itself, and for terminal-notifier never
 * as a property list, which it takes a value for that starts with one of these.
 */
const value = (text: string): string => text.replace(/^[\s-]+/, '');
const escaped = (text: string): string => value(text).replace(/^(?=[[({"'<\\])/, '\\');
/** As a Linux desktop shows it letter by letter: it reads markup in a notification's text. */
const plain = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface Sends {
  platform: string;
  which: (tool: string) => string | null;
  /** The picture as a file of this computer; null for none. */
  picture: string | null;
  /** This server's address, as a browser here opens it. */
  address: string;
}

/** The command that shows it here; null when this computer has none. */
export function commandFor(notice: SystemNotice, sends: Sends): string[] | null {
  const { title, subtitle, sound } = notice;
  // None of the three shows one without a text.
  const body = notice.body || subtitle;
  const under = notice.body ? subtitle : '';
  if (sends.platform === 'darwin') {
    const notifier = sends.which('terminal-notifier');
    if (notifier) {
      return [
        notifier,
        ...['-title', escaped(title)],
        ...(under ? ['-subtitle', escaped(under)] : []),
        ...['-message', escaped(body)],
        ...['-group', `vitrine-${notice.replaces}`],
        ...['-open', `${sends.address}${notice.to}`],
        ...(sends.picture ? ['-contentImage', sends.picture] : []),
        ...(sound ? ['-sound', 'default'] : []),
      ];
    }
    // The texts go in as arguments, never into the script.
    return [
      'osascript',
      ...['-e', 'on run argv'],
      ...[
        '-e',
        `display notification (item 3 of argv) with title (item 1 of argv) subtitle (item 2 of argv)${sound ? ' sound name "Glass"' : ''}`,
      ],
      ...['-e', 'end run'],
      value(title) || 'Vitrine',
      value(under),
      value(body),
    ];
  }
  const send = sends.which('notify-send');
  if (!send) return null;
  return [
    send,
    '--app-name=Vitrine',
    ...(sends.picture ? [`--icon=${sends.picture}`] : []),
    '--',
    title,
    plain([under, body].filter(Boolean).join('\n')),
  ];
}

/** Shows it; whether this computer could. `picture`: the file that holds the notice's picture. */
export async function sendHere(
  notice: SystemNotice,
  picture: () => Promise<string | null>,
): Promise<boolean> {
  const log = process.env.VITRINE_NOTIFY_LOG;
  if (log) {
    const { title, body, subtitle, kind, to } = notice;
    const line = { session: notice.group, title, subtitle, body, kind, url: `${localUrl()}${to}` };
    appendFileSync(log, `${JSON.stringify({ ...line, at: notice.at })}\n`);
    return true;
  }
  const argv = commandFor(notice, {
    platform: process.platform,
    which,
    // Without its picture it is still worth showing.
    picture: await picture().catch(() => null),
    address: localUrl(),
  });
  if (!argv) return false;
  return (await runCommand(argv, { timeoutMs: SEND_MS })).code === 0;
}
