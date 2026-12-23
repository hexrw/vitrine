// What a phone asks for first (docs/web.md, "On a phone"): every page waits for the board's answer
// before it draws, and the board holds every session's whole card. Opening on Sessions, whose rows
// come from their own list, a phone takes the brief board (src/core/board-brief.ts) and the whole
// one a moment later. The rule alone; api/first-board.ts asks.

/** How long after the brief board the whole one is asked for (ms): the list's own answer first. */
export const FULL_BOARD_AFTER = 1500;

/** Whether the first board answer may be the brief one: a phone, on the Sessions list, with none yet. */
export function briefFirst(s: { phone: boolean; pathname: string; cached: boolean }): boolean {
  return s.phone && !s.cached && /^\/sessions\/?$/.test(s.pathname);
}
