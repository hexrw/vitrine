// A session Vitrine just started has an address before the board has it: the session daemon tells
// Claude's session id at once, and the server reads Claude Code's live files a moment later. Its
// page opened in between is told there is no such session, and an answer of 4xx is not asked again
// by itself (api/live.ts). So while the Sessions list names the session as running, "not found"
// means "not yet": the page asks again instead of saying the session is gone. Pure.
import type { HostedSession } from '@shared/types';

/** How long between two tries. */
export const COMING_EVERY_MS = 500;
/** After this many (30 s) it is not coming: the page says it is gone. */
export const COMING_TRIES = 60;

/**
 * Whether a session that was not found is on its way. `hosted`: the running record that names it,
 * null when none does; `tries`: how often the page was told it is not there.
 */
export const isComing = (
  hosted: Pick<HostedSession, 'state'> | null,
  notFound: boolean,
  tries: number,
): boolean => notFound && hosted?.state === 'running' && tries < COMING_TRIES;
