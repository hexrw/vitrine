import type { HostedBranchResponse, HostedSession } from '@shared/types';
import { useSyncExternalStore } from 'react';
import type { BranchPoint } from '@/lib/branch';
import { rowOfMenu } from '@/lib/return-focus';

// The Branch dialog: open or not, and for which session and message. Asked for from a session's
// menus, the palette and a message's menu in the chat; the dialog loads the first time.
export interface BranchTarget {
  /** What the route takes: the hosted session's id, or a Claude session's that Vitrine does not run. */
  ref: string;
  /** Its title; null when the page asking does not know it. */
  title: string | null;
  /** Its record, for what a copy of it costs and where it ends; null when Vitrine does not run it. */
  session: HostedSession | null;
  /** The message the copy ends at; null: the conversation's end. */
  point: BranchPoint | null;
}

interface State {
  open: boolean;
  /** Counts the openings, so each starts afresh. */
  seq: number;
  target: BranchTarget | null;
  /** The message or row whose menu asked: the focus goes back there when no branch is made. */
  from: HTMLElement | null;
}

let state: State = { open: false, seq: 0, target: null, from: null };
const listeners = new Set<() => void>();
const followers = new Set<(made: HostedBranchResponse, target: BranchTarget) => void>();

export const loadBranchDialog = () => import('./branch-dialog');

function set(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

export function openBranch(target: BranchTarget): void {
  void loadBranchDialog();
  set({ open: true, seq: state.seq + 1, target, from: rowOfMenu() });
}

/** `made`: a branch was made, whose session takes the focus. */
export function closeBranch(made = false): void {
  if (state.open) set({ ...state, open: false, from: made ? null : state.from });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useBranch = (): State => useSyncExternalStore(subscribe, () => state);

/** Told of each branch made here, before its session opens: the Sessions list unfolds its thread. */
export function onBranched(
  follow: (made: HostedBranchResponse, target: BranchTarget) => void,
): () => void {
  followers.add(follow);
  return () => {
    followers.delete(follow);
  };
}

export function branched(made: HostedBranchResponse, target: BranchTarget): void {
  for (const follow of followers) follow(made, target);
}
