import type { HostedSession } from '@shared/types';
import { useSyncExternalStore } from 'react';
import { rowOfMenu } from '@/lib/return-focus';
import type { SendTo } from '@/lib/team-messages';

// What teams ask in a dialog, from the list, a menu, a dropped row, a team's page or the palette:
// what a new team is called, whether dropped sessions go into a team, and what the owner writes to
// one. The dialogs load the first time, the message's in a file of its own.
export type TeamAsk =
  | {
      kind: 'new';
      /** Who is in it from the start; none from the palette. */
      sessions: readonly HostedSession[];
      /** Its name to begin with: the group it is made of. */
      name?: string;
    }
  | { kind: 'add'; sessions: readonly HostedSession[]; team: { id: string; name: string } }
  | {
      kind: 'message';
      /** The team's id. */
      team: string;
      /** Whom the dialog begins with. */
      to: SendTo;
      /** It begins as a task, for one session. */
      task?: boolean;
    };

interface State {
  open: boolean;
  /** Counts the openings, so each starts afresh. */
  seq: number;
  ask: TeamAsk | null;
  /** What asked: the row or heading of the menu, or what had the focus. It goes back there. */
  from: HTMLElement | null;
}

let state: State = { open: false, seq: 0, ask: null, from: null };
const listeners = new Set<() => void>();

export const loadTeamDialogs = () => import('./team-dialogs');
export const loadMessageDialog = () => import('./message-dialog');

function set(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

/** `had`: what had the focus before the palette it is asked from; else what has it now. */
export function askTeam(ask: TeamAsk, had: Element | null = document.activeElement): void {
  void (ask.kind === 'message' ? loadMessageDialog() : loadTeamDialogs());
  const from = rowOfMenu() ?? (had instanceof HTMLElement && had !== document.body ? had : null);
  set({ open: true, seq: state.seq + 1, ask, from });
}

export function closeTeamAsk(): void {
  if (state.open) set({ ...state, open: false });
}

/** A dialog's `onCloseAutoFocus`: the focus goes to what asked, while that is on the page. */
export function focusBackTo(from: HTMLElement | null, event: Event): void {
  if (!from?.isConnected) return;
  event.preventDefault();
  from.focus();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useTeamAsk = (): State => useSyncExternalStore(subscribe, () => state);
