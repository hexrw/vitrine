// The master's check-ins on the Master page, as plain data (docs/master.md, "Check-ins"): the quiet
// status line (off and how to turn them on; on, the next time; the last one's outcome: sent,
// nothing new, or held with its reason) and a check-in entry's mark in the chat. Times follow the
// install's clock settings, as every time the app writes.
import type { MasterCheckIn, MasterCheckIns, MasterMessage } from '@shared/types';
import { clockTime } from './format';
import { CHECKIN_TEXT } from './glossary-master';

/** The last check-in's outcome in words, or null when there was none. */
export function lastCheckInText(
  last: MasterCheckIn | null,
  clock: (ms: number) => string,
): string | null {
  if (!last) return null;
  const at = clock(last.slot);
  switch (last.outcome) {
    case 'sent':
      return CHECKIN_TEXT.sent(at);
    case 'nothing':
      return CHECKIN_TEXT.nothing(at);
    case 'held':
      return CHECKIN_TEXT.held(at, last.why ?? null);
    case 'stopped':
      return CHECKIN_TEXT.stopped(at);
    case 'failed':
      return CHECKIN_TEXT.failed(at);
  }
}

/** The page's status line, or null from a server that does not know check-ins. */
export function checkInLine(
  status: MasterCheckIns | null | undefined,
  locale?: string,
): string | null {
  if (!status) return null;
  const clock = (ms: number) => clockTime(ms, locale);
  const first = !status.on
    ? CHECKIN_TEXT.off
    : status.nextAt !== null
      ? CHECKIN_TEXT.next(clock(status.nextAt))
      : CHECKIN_TEXT.noTimes;
  const last = lastCheckInText(status.last, clock);
  return last ? `${first} · ${last}` : first;
}

/** A check-in entry's mark above its text, with its time; null for any other message. */
export function checkInMark(message: MasterMessage, locale?: string): string | null {
  const c = message.checkIn;
  if (!c) return null;
  const at = clockTime(c.at, locale);
  return c.by === 'owner' ? CHECKIN_TEXT.markAsked(at) : CHECKIN_TEXT.mark(at);
}
