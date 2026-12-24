import type { HostedSession } from '@shared/types';
import { useSyncExternalStore } from 'react';

// The Ask panel: open or not, and for which session. Asked for from a session's menus and the
// palette; the panel loads the first time.
export interface AskTarget {
  /** What the route takes: the hosted session's id, or a Claude session's that Vitrine does not run. */
  ref: string;
  /** Its title; null when the page asking does not know it. */
  title: string | null;
  /** Its record, for what an answer reads again; null when Vitrine does not run it. */
  session: HostedSession | null;
}

interface State {
  open: boolean;
  /** Counts the openings, so each starts afresh. */
  seq: number;
  target: AskTarget | null;
}

let state: State = { open: false, seq: 0, target: null };
const listeners = new Set<() => void>();

export const loadAskPanel = () => import('./ask-panel');

function set(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

export function openAsk(target: AskTarget): void {
  void loadAskPanel();
  set({ open: true, seq: state.seq + 1, target });
}

export function closeAsk(): void {
  if (state.open) set({ ...state, open: false });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useAsk = (): State => useSyncExternalStore(subscribe, () => state);
