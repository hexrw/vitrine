import type { HostedSession } from '@shared/types';
import { useSyncExternalStore } from 'react';
import { rowOfMenu } from '@/lib/return-focus';

// The two questions teams ask, from the list, a menu, a dropped row or the palette: what a new team
// is called, and whether dropped sessions go into a team. The dialogs load the first time.
export type TeamAsk =
  | {
      kind: 'new';
      /** Who is in it from the start; none from the palette. */
      sessions: readonly HostedSession[];
      /** Its name to begin with: the group it is made of. */
      name?: string;
    }
  | { kind: 'add'; sessions: readonly HostedSession[]; team: { id: string; name: string } };

interface State {
  open: boolean;
  /** Counts the openings, so each starts afresh. */
  seq: number;
  ask: TeamAsk | null;
  /** The row or heading whose menu asked: the focus goes back there. */
  from: HTMLElement | null;
}

let state: State = { open: false, seq: 0, ask: null, from: null };
const listeners = new Set<() => void>();

export const loadTeamDialogs = () => import('./team-dialogs');

function set(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

export function askTeam(ask: TeamAsk): void {
  void loadTeamDialogs();
  set({ open: true, seq: state.seq + 1, ask, from: rowOfMenu() });
}

export function closeTeamAsk(): void {
  if (state.open) set({ ...state, open: false });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useTeamAsk = (): State => useSyncExternalStore(subscribe, () => state);
