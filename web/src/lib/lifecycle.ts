// The sessions' life cycle as the Sessions page shows it (docs/sessions.md, "Life cycle"): why a
// session sleeps or was archived and since when, a wake waiting its turn, the resume after a
// restart, which opens wake a session, what archiving leaves open, and choosing several rows at
// once. Plain data in, plain data out; loaded with the Sessions page only.
import { sleepReason } from '@shared/sleep-reason';
import type { HostedSession, SessionLeftovers } from '@shared/types';
import { archivedWhyWords } from './archived';
import { LIFECYCLE, WAKE_UP } from './glossary-terminal';
import { endedLabel } from './hosted';
import { pullRequestLabel } from './work-status';

/** Archived: out of the list, the board and the counts until brought back. */
export const isArchived = (s: Pick<HostedSession, 'archivedAt'>): boolean => s.archivedAt != null;

/**
 * What Stop and Done reach of several sessions at once (rows chosen on the list, a whole team):
 * `live` can be archived, and `running` of them stopped.
 */
export function endsOf(sessions: readonly HostedSession[]): {
  live: HostedSession[];
  running: HostedSession[];
} {
  const live = sessions.filter((s) => !isArchived(s));
  return { live, running: live.filter((s) => s.state === 'running') };
}

/** The owner's limits, from the settings, for the words that name them. */
export interface LifecycleLimits {
  sleepAfterHours: number;
  archiveAfterDays: number;
}

export const DEFAULT_LIMITS: LifecycleLimits = { sleepAfterHours: 6, archiveAfterDays: 30 };

/**
 * The mark of a session kept awake, on its row and the terminal bar: what it means, with the idle
 * limit it escapes and where to undo it; null when it is not kept awake, or is archived.
 */
export function keepAwakeMark(
  s: Pick<HostedSession, 'keepAwake' | 'archivedAt'>,
  limits: LifecycleLimits = DEFAULT_LIMITS,
): string | null {
  if (s.keepAwake !== true || isArchived(s)) return null;
  return LIFECYCLE.keptAwakeMark(limits.sleepAfterHours);
}

/** Why it was archived, in words; null when it is not. */
export function archivedWords(
  s: Pick<HostedSession, 'archivedAt' | 'archivedWhy' | 'archivedFrom'>,
  limits: LifecycleLimits = DEFAULT_LIMITS,
): string | null {
  if (!isArchived(s)) return null;
  return archivedWhyWords(s, limits.archiveAfterDays);
}

/**
 * Why a session that does not run here sleeps, in a few words, and since when: a rule or the owner
 * put it to sleep, the daemon restarted, it was stopped, Claude exited or crashed. Null for a
 * running one, and for one brought over that never ran here.
 */
export function sleepWhy(
  s: Pick<
    HostedSession,
    'state' | 'sleptAt' | 'sleptWhy' | 'exitReason' | 'exitCode' | 'exitedAt' | 'startedAt'
  >,
  limits: LifecycleLimits = DEFAULT_LIMITS,
): { words: string; at: number | null } | null {
  const reason = sleepReason(s);
  switch (reason) {
    case null:
    // Brought over (from herdr) and never run here: nothing to say of how it stopped.
    case 'never':
      return null;
    case 'idle':
      return { words: LIFECYCLE.sleptIdle(limits.sleepAfterHours), at: s.sleptAt ?? null };
    case 'archived':
      return { words: LIFECYCLE.sleptArchived, at: s.sleptAt ?? null };
    case 'wake-up':
      return { words: LIFECYCLE.sleptWakeUp, at: s.sleptAt ?? null };
    case 'asked':
      return { words: LIFECYCLE.sleptAsked, at: s.sleptAt ?? null };
    case 'restart':
      return { words: LIFECYCLE.sleptRestart, at: s.exitedAt };
    default:
      return { words: endedLabel(s), at: s.exitedAt };
  }
}

/**
 * What an archived session's Chat view says (docs/sessions.md, "D: archive"), in the words and with
 * the action the Terminal view and the session's page use: why it was archived beside Bring back,
 * and the box's placeholder (its header names it Archived through hostedLook). Sending brings it back: the send route
 * (`promptSession`, src/server/chat-routes.ts) unarchives it and the prompt wakes it. One that runs
 * in another terminal is refused there, so its box keeps what it says of a sleeping one (null).
 * Null when it is not archived, or runs.
 */
export function archivedChat(
  s: Pick<
    HostedSession,
    'state' | 'archivedAt' | 'archivedWhy' | 'archivedFrom' | 'liveElsewhere'
  > | null,
  limits: LifecycleLimits = DEFAULT_LIMITS,
): { why: string; action: string; placeholder: string | null } | null {
  if (!s || !isArchived(s) || s.state === 'running') return null;
  return {
    why: archivedWords(s, limits) ?? LIFECYCLE.archived,
    action: LIFECYCLE.bringBack,
    placeholder: s.liveElsewhere ? null : LIFECYCLE.archivedSend,
  };
}

/** A wake waiting its turn or starting: "Waking", "Waking, 2 ahead"; null when none is asked. */
export function wakeWords(s: Pick<HostedSession, 'state' | 'wakeAhead'>): string | null {
  if (s.state === 'running' || s.wakeAhead === null || s.wakeAhead === undefined) return null;
  return LIFECYCLE.wakingAhead(s.wakeAhead);
}

/** What a restart did to a running session: resumed it by itself, maybe cut off mid-turn. */
export function restartWords(
  s: Pick<HostedSession, 'state' | 'restartResumedAt' | 'cutBusy'>,
): { words: string; interrupted: boolean } | null {
  if (s.state !== 'running' || !s.restartResumedAt) return null;
  return s.cutBusy
    ? { words: LIFECYCLE.interrupted, interrupted: true }
    : { words: LIFECYCLE.resumedAfterRestart, interrupted: false };
}

// --------------------------------------------------------------- wake on open

/**
 * How the page came to show a session. step: j or k (or w) moved the choice there, which shows
 * its last screen; every other way is the owner asking for it: a click or Enter on its row, a
 * link, the page loaded on it. outside: a tab opened on its address by a link or a command from
 * outside Vitrine, which is no word of the owner's (a session can run `open <address>` too).
 */
export type OpenHow = 'click' | 'enter' | 'link' | 'load' | 'step' | 'outside';

/**
 * How long the choice rests on a session j or k moved to before it wakes: passing over rows wakes
 * none of them, stopping on one is opening it.
 */
export const STEP_DWELL_MS = 1500;

/**
 * When opening a session this way wakes it, in ms from now (0: at once, STEP_DWELL_MS after a
 * step), or null when it does not: in a tab the owner cannot see, and for a session that runs
 * here, runs elsewhere, already has a wake asked for, is archived (showing an archived session
 * is not asking for it: Bring back or a prompt is) or was opened from outside.
 */
export function wakeDelay(
  s: Pick<HostedSession, 'state' | 'liveElsewhere' | 'wakeAhead' | 'archivedAt'>,
  how: OpenHow,
  visible: boolean,
): number | null {
  if (!visible || s.state === 'running' || s.liveElsewhere || isArchived(s)) return null;
  if (s.wakeAhead !== null && s.wakeAhead !== undefined) return null;
  if (how === 'outside') return null;
  return how === 'step' ? STEP_DWELL_MS : 0;
}

// --------------------------------------------------------------- what stays open

/** The warnings of what archiving a session leaves open, as lines; empty when nothing is. */
export function leftoverLines(left: SessionLeftovers, now = Date.now()): string[] {
  const lines: string[] = [];
  if (left.working) lines.push(LIFECYCLE.leftWorking);
  if (left.pullRequest) {
    lines.push(
      LIFECYCLE.leftPullRequest(pullRequestLabel(left.pullRequest), left.pullRequest.state),
    );
  }
  if (left.uncommittedCount > 0) lines.push(LIFECYCLE.leftUncommitted(left.uncommittedCount));
  const questions = left.openRecords.filter((r) => r.kind === 'question').length;
  const actions = left.openRecords.length - questions;
  if (questions + actions > 0) lines.push(LIFECYCLE.leftRecords(questions, actions));
  if (left.cache && left.cache.expiresAt > now) {
    lines.push(LIFECYCLE.leftCache(Math.max(1, Math.ceil((left.cache.expiresAt - now) / 60_000))));
  }
  // Its pending wake-ups: archiving cancels them (docs/scheduling.md).
  if ((left.wakeUps?.length ?? 0) > 0) lines.push(WAKE_UP.leftover(left.wakeUps?.length ?? 0));
  return lines;
}

// --------------------------------------------------------------- choosing rows

/**
 * The rows chosen after a click with a modifier: Cmd or Ctrl toggles the row, Shift chooses the
 * run from the last one chosen (the anchor) to it, in the list's order.
 */
export function chooseRows(
  chosen: readonly string[],
  id: string,
  how: 'toggle' | 'range',
  ordered: readonly string[],
  anchor: string | null,
): string[] {
  if (how === 'toggle') {
    return chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id];
  }
  const from = anchor === null ? -1 : ordered.indexOf(anchor);
  const to = ordered.indexOf(id);
  if (from < 0 || to < 0) return chosen.includes(id) ? [...chosen] : [...chosen, id];
  const run = ordered.slice(Math.min(from, to), Math.max(from, to) + 1);
  return [...new Set([...chosen, ...run])];
}

/** The chosen rows still listed, in the list's order. */
export const chosenShown = (chosen: readonly string[], ordered: readonly string[]): string[] =>
  ordered.filter((id) => chosen.includes(id));
