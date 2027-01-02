import type { HostedSession } from '@shared/types';
import { useSyncExternalStore } from 'react';
import { rowOfMenu } from '@/lib/return-focus';

// The Start fresh dialog: open or not, and from which session's handoff. Asked for from a session's
// menus, the palette and its page; the dialog loads the first time.
export interface FreshTarget {
  /** What the route takes: the hosted record's id. */
  ref: string;
  title: string;
  /** For when its handoff was written, and whether it goes on by itself. */
  session: HostedSession;
}

interface State {
  open: boolean;
  /** Counts the openings, so each starts afresh. */
  seq: number;
  target: FreshTarget | null;
  /** The row whose menu asked: the focus goes back there when nothing is started. */
  from: HTMLElement | null;
}

let state: State = { open: false, seq: 0, target: null, from: null };
const listeners = new Set<() => void>();

export const loadFreshDialog = () => import('./fresh-dialog');

function set(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

export function openFresh(target: FreshTarget): void {
  void loadFreshDialog();
  set({ open: true, seq: state.seq + 1, target, from: rowOfMenu() });
}

/** `made`: a session was started, which takes the focus. */
export function closeFresh(made = false): void {
  if (state.open) set({ ...state, open: false, from: made ? null : state.from });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useFresh = (): State => useSyncExternalStore(subscribe, () => state);
