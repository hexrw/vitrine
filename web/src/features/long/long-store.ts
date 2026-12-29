import { useSyncExternalStore } from 'react';
import { rowOfMenu } from '@/lib/return-focus';

// The dialog that makes a session long-living: open or not, and for which one. Asked for from the
// session's menus and the palette; the dialog loads the first time.
export interface LongTarget {
  /** What the route takes: the Claude session's id, or the hosted record's. */
  ref: string;
  title: string;
}

interface State {
  open: boolean;
  /** Counts the openings, so each starts afresh. */
  seq: number;
  target: LongTarget | null;
  /** The row whose menu asked: the focus goes back there. */
  from: HTMLElement | null;
}

let state: State = { open: false, seq: 0, target: null, from: null };
const listeners = new Set<() => void>();

export const loadLongDialog = () => import('./long-dialog');

function set(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

export function openLong(target: LongTarget): void {
  void loadLongDialog();
  set({ open: true, seq: state.seq + 1, target, from: rowOfMenu() });
}

export function closeLong(): void {
  if (state.open) set({ ...state, open: false });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useLong = (): State => useSyncExternalStore(subscribe, () => state);
