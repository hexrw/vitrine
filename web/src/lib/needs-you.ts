// What "Needs you" means wherever it is counted: everything that waits on the owner, across
// sessions. Its number comes from here for the column's To do count, the phone's bar and the home
// pane (its heading and its sentence); the home pane lists the same things (needsLines in home.ts).
// A session that asks something right now is the narrower thing, with a word of its own
// (ASKING in glossary.ts): the Sessions list's filter, the board's section, the window's title.
import type { HostedSession, SessionCard } from '@shared/types';
import { hostedLook } from './hosted';
import { isArchived } from './lifecycle';
import { sessionsToCheck } from './todo';

export interface NeedsYou {
  /** Sessions asking now: Claude Code's own dialogs, and those that ask on their own screen. */
  asking: number;
  /** Open questions and action items. */
  items: number;
  /** Sessions reported done that wait for the owner's check. */
  checks: number;
  /** All of them: the number "Needs you" shows. */
  count: number;
}

/**
 * Sessions Vitrine runs that ask on their own screen before Claude has a status (the folder's
 * trust, a login shell's question). `asked`: the Claude session ids whose dialog is known already.
 */
export const asksOnScreen = (
  hosted: readonly HostedSession[],
  asked: ReadonlySet<string>,
): HostedSession[] =>
  hosted.filter(
    (s) =>
      !isArchived(s) &&
      s.status !== 'waiting' &&
      hostedLook(s).needsYou &&
      !(s.claudeSessionId && asked.has(s.claudeSessionId)),
  );

/** What needs the owner, counted from the board's cards and the sessions Vitrine runs. */
export function needsYou(
  sessions: readonly SessionCard[],
  hosted: readonly HostedSession[],
): NeedsYou {
  const waiting = sessions.filter((s) => s.status === 'waiting' && !s.archived);
  const asking = waiting.length + asksOnScreen(hosted, new Set(waiting.map((s) => s.id))).length;
  const items = sessions.reduce((n, s) => n + (s.openQuestions ?? 0) + (s.openActions ?? 0), 0);
  const checks = sessionsToCheck(sessions).length;
  return { asking, items, checks, count: asking + items + checks };
}
