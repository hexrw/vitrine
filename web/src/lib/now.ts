// What a running session is doing now, and whether it is using a browser, from what the server
// says of its newest calls (GET /api/calls/now, api/now.ts). Loads with the board: keep it small.
import type { SessionNow, SessionStatus, SessionsNowResponse } from '@shared/types';
import { DOING } from './glossary';

/** A browser mark stays this long after the newest browser call, so pauses between steps keep it. */
export const BROWSER_QUIET_MS = 60_000;
/** A finished call still says what the session does for this long; then the line goes quiet. */
export const JUST_FINISHED_MS = 15_000;

export type Doing = keyof typeof DOING;

/** What a call of this tool is doing, in a word of DOING. */
export function doingOf(name: string, browser: boolean): Doing {
  if (browser) return 'browser';
  switch (name) {
    case 'Bash':
    case 'BashOutput':
    case 'KillShell':
      return 'command';
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return 'editing';
    case 'Read':
    case 'LS':
      return 'reading';
    case 'Grep':
    case 'Glob':
      return 'searching';
    case 'WebSearch':
      return 'web';
    case 'WebFetch':
      return 'fetching';
    case 'Agent':
    case 'Task':
      return 'subagent';
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'TaskList':
    case 'ExitPlanMode':
      return 'planning';
    case 'AskUserQuestion':
      return 'asking';
    case 'Skill':
      return 'skill';
    default:
      return 'tool';
  }
}

/**
 * The session's own newest call, in words: while it runs, or for a moment after it finished.
 * Null when nothing is known or the last call ended a while ago (the session is thinking or
 * writing between calls).
 */
export function nowWords(now: SessionNow | null | undefined, at: number): string | null {
  const call = now?.call;
  if (!call) return null;
  if (call.state !== 'running') {
    const ended = call.endAt ?? call.at;
    if (ended === null || at - ended > JUST_FINISHED_MS) return null;
  }
  return DOING[doingOf(call.name, call.browser)];
}

/** Whether the session uses a browser now: a browser call runs, or one ended within the quiet time. */
export function usingBrowser(now: SessionNow | null | undefined, at: number): boolean {
  if (!now) return false;
  if (now.browserRunning) return true;
  return now.browserAt !== null && at - now.browserAt <= BROWSER_QUIET_MS;
}

/** How often what they do is asked while one works, or something shown goes with time. */
export const NOW_MS = 3000;
/** And while none does: what can change then moves its stamp too (nowStamp), and is asked at once. */
export const NOW_QUIET_MS = 15_000;

/** A running session the Sessions page shows the doing and the marks of. */
export interface RunningSession {
  claudeSessionId: string | null;
  status: SessionStatus | null;
  /** `at`: when its transcript was last written, as the list says it. */
  context?: { at: number | null } | null;
}

/**
 * How long until what these sessions do is asked again. Between turns nothing they show changes but
 * what fades: the last call's words, the browser mark, a subagent still at work. A session that
 * waits on the owner stands still, whatever its open call says.
 */
export function nowPeriod(
  running: readonly RunningSession[],
  held: SessionsNowResponse | undefined,
): number {
  if (!held) return NOW_MS;
  const moves = running.some((s) => {
    if (s.status === 'busy') return true;
    if (s.status === 'waiting') return false;
    const now = s.claudeSessionId ? held.sessions[s.claudeSessionId] : undefined;
    return nowWords(now, held.now) !== null || usingBrowser(now, held.now);
  });
  return moves ? NOW_MS : NOW_QUIET_MS;
}

/**
 * Changes when what these sessions do may have changed though none works: one came, went or changed
 * its status, or an idle one's transcript was written (a mode switched, background work ended).
 */
export const nowStamp = (running: readonly RunningSession[]): string =>
  running
    .map((s) => `${s.claudeSessionId}:${s.status}:${s.status === 'busy' ? '' : s.context?.at}`)
    .sort()
    .join(' ');
