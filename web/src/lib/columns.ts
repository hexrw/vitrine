// The columns layout: a column per status side by side, the quiet ones folded to rails. A project's
// tickets stand in columns by the same widths (ticket-board.ts).
import type { SessionStatus } from '@shared/types';
import { type BoardEntry, STATUSES } from './board';

/** A column open with its cards, folded to a narrow rail, or empty (a rail with nothing to open). */
export type ColumnMode = 'open' | 'rail' | 'empty';

/** The columns that are loud by default: what needs the owner and what is working. */
const LOUD: readonly SessionStatus[] = ['waiting', 'busy'];

/**
 * Which columns show their cards. Waiting and Working are open; Idle and Ended
 * fold to rails until the owner opens them. An empty column is always a rail,
 * and when nothing would be open the first column with cards opens.
 */
export function columnModes(
  columns: Record<SessionStatus, readonly BoardEntry[]>,
  opened: readonly SessionStatus[],
): Record<SessionStatus, ColumnMode> {
  const modes = {} as Record<SessionStatus, ColumnMode>;
  for (const status of STATUSES) {
    const empty = columns[status].length === 0;
    modes[status] = empty
      ? 'empty'
      : LOUD.includes(status) || opened.includes(status)
        ? 'open'
        : 'rail';
  }
  if (!STATUSES.some((s) => modes[s] === 'open')) {
    const first = STATUSES.find((s) => modes[s] === 'rail');
    if (first) modes[first] = 'open';
  }
  return modes;
}

/** A rail's width, and the gap between columns, in px. */
const RAIL = 52;
const COLUMN_GAP = 20;

/** The widths side by side: rails are narrow, open columns share the rest evenly, empty ones are left out. */
export const modesTemplate = (modes: readonly ColumnMode[]): string =>
  modes
    .filter((mode) => mode !== 'empty')
    .map((mode) => (mode === 'open' ? 'minmax(0,1fr)' : `${RAIL / 16}rem`))
    .join(' ');

/** How wide the columns are side by side with every open one `min` px wide, the gaps included. */
export function modesWidth(modes: readonly ColumnMode[], min: number): number {
  const open = modes.filter((mode) => mode === 'open').length;
  const rails = modes.filter((mode) => mode === 'rail').length;
  return open * min + rails * RAIL + Math.max(0, open + rails - 1) * COLUMN_GAP;
}

/**
 * Whether the columns stand side by side in `width` px with every open one at least a card
 * (`min` px) wide; when they do not, they stack and the page never scrolls sideways.
 */
export const modesFit = (modes: readonly ColumnMode[], width: number, min: number): boolean =>
  modesWidth(modes, min) <= width;

/** The same for the board's columns, one per status. */
export const columnTemplate = (modes: Record<SessionStatus, ColumnMode>): string =>
  modesTemplate(STATUSES.map((status) => modes[status]));
export const columnsFit = (
  modes: Record<SessionStatus, ColumnMode>,
  width: number,
  min: number,
): boolean =>
  modesFit(
    STATUSES.map((status) => modes[status]),
    width,
    min,
  );
