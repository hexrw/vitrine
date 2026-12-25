// A session Vitrine just started has an address before the board has it: the session daemon tells
// Claude's session id at once, and the server reads Claude Code's live files a moment later. Its
// page opened in between is told there is no such session, and an answer of 4xx is not asked again
// by itself (api/live.ts). So while the Sessions list names the session as running, "not found"
// means "not yet": the page asks again instead of saying the session is gone. Pure.
import type { HostedSession } from '@shared/types';

/** The waits before the first tries, for a session that is there a moment later. */
const FIRST_WAITS_MS = [500, 1000, 2000] as const;
/** The wait before each try after those. */
const LATER_WAIT_MS = 3000;
/** Asked for this long at most: then it is not coming, and the page says it is gone. */
export const COMING_FOR_MS = 30_000;

/**
 * How long to wait before asking again, told `tries` times that it is not there; false once every
 * wait so far and this one would come to more than COMING_FOR_MS.
 */
export function comingWait(tries: number): number | false {
  let wait = 0;
  let all = 0;
  for (let n = 0; n < Math.max(1, tries); n++) {
    wait = FIRST_WAITS_MS[n] ?? LATER_WAIT_MS;
    all += wait;
    if (all > COMING_FOR_MS) return false;
  }
  return wait;
}

/**
 * Whether a session that was not found is on its way. `hosted`: the running record that names it,
 * null when none does; `tries`: how often the page was told it is not there.
 */
export const isComing = (
  hosted: Pick<HostedSession, 'state'> | null,
  notFound: boolean,
  tries: number,
): boolean => notFound && hosted?.state === 'running' && comingWait(tries) !== false;
