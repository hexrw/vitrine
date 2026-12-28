// The sessions of another computer in the Sessions list, as plain data: what the list needs of one
// (a title, a state, whether it needs the owner, its address there), and its rows under a heading
// per computer, after this computer's own (features/terminal/computer-group.tsx draws them).
import { STATE_KEYS, type StateKey } from './terminal-list';

export interface ComputerRow {
  /** Unique across computers. */
  key: string;
  title: string;
  /** A StateKey; a word this version does not know reads as idle. */
  state: string;
  needsYou: boolean;
  /** The computer's name, as its heading says it. */
  computer: string;
  /** Its page on that computer: opened in a new tab. */
  href: string;
}

export interface ComputerGroup {
  /** `c:<computer>`, beside the list's own group keys: what its fold is kept by. */
  key: string;
  computer: string;
  rows: ComputerRow[];
  /** Of them, those that need the owner. */
  needs: number;
  collapsed: boolean;
}

export const computerKey = (computer: string): string => `c:${computer}`;

/** What a row's mark says. Needing the owner comes before whatever its state says. */
export const computerState = (row: Pick<ComputerRow, 'state' | 'needsYou'>): StateKey =>
  row.needsYou ? 'needs' : (STATE_KEYS.find((k) => k === row.state) ?? 'idle');

/**
 * The rows by computer, by name; in each what needs the owner first, then as they came. A computer
 * without rows has no heading.
 */
export function computerGroups(
  rows: readonly ComputerRow[],
  collapsed: readonly string[] = [],
): ComputerGroup[] {
  const byName = new Map<string, ComputerRow[]>();
  for (const row of rows) {
    const list = byName.get(row.computer);
    if (list) list.push(row);
    else byName.set(row.computer, [row]);
  }
  return [...byName]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map(([computer, list]) => {
      const asks = list.filter((r) => computerState(r) === 'needs');
      const key = computerKey(computer);
      return {
        key,
        computer,
        rows: [...asks, ...list.filter((r) => !asks.includes(r))],
        needs: asks.length,
        collapsed: collapsed.includes(key),
      };
    });
}
