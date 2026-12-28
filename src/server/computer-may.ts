// What a linked computer may ask of this one (docs/computers.md, "What it may do"): a table that
// refuses by default. The gate asks it for every request that carries a link's key
// (src/server/gate.ts, check `computer`), with the level this computer keeps for the one calling. A
// route no row names is refused at every level, so a new one is, too; tests/gate.test.ts asks for
// each route the server registers.
//
//   look   titles, states, what waits, and that something changed
//   work   what a paired device may do with a session: nothing yet
//   host   a new session here, or one moved here: nothing yet
//
// Never, at any level: the vault, logins and tokens, the store and its backup, remote access,
// linking, levels, hooks, skills and plugins, the accept switch, the Mac-only list; and nothing that
// would go on to a third computer.
import { LEVELS } from '../core/computers.ts';
import type { ComputerLevel } from '../shared/types.ts';

/** Where everything a linked computer may ask for lives. */
export const LINK_PREFIX = '/api/link';
/** Linking itself: the code instead of a key, so it is no row below (link/pair.ts). */
export const LINK_PAIR = `${LINK_PREFIX}/pair`;

/** From which level on, a method and a path, both exactly: no spelling of another reaches it. */
export const COMPUTER_MAY: readonly (readonly [ComputerLevel, string, string])[] = [
  ['look', 'GET', `${LINK_PREFIX}/board`],
  ['look', 'GET', `${LINK_PREFIX}/events`],
  // Ending the link from the other side: only ever takes away.
  ['look', 'POST', `${LINK_PREFIX}/forget`],
];

/** Whether a computer let in at this level (null: one this build does not know) may ask for it. */
export function computerMay(level: ComputerLevel | null, method: string, path: string): boolean {
  if (level === null) return false;
  const reach = LEVELS.indexOf(level);
  return COMPUTER_MAY.some(
    ([from, how, what]) => how === method && what === path && LEVELS.indexOf(from) <= reach,
  );
}
