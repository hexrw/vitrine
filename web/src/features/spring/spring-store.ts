// What a file dragged over the window and the parts it can reach tell each other (docs/chat.md, "A
// file carried to another session"): that one is on its way, which prompt boxes are drawn, and which
// session it opened. Small: the prompt box and the Sessions page load it, not the host.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { DroppedFile } from '@/lib/desktop-app';

let dragging = false;
const listeners = new Set<() => void>();

/** The host says when a file comes over the window and when it is gone. */
export function setFileDrag(next: boolean): void {
  if (next === dragging) return;
  dragging = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether a file is dragged over the window now. */
export const useFileDrag = (): boolean => useSyncExternalStore(subscribe, () => dragging);

/** Files let go: as the page has them, and those whose paths the desktop app saw. */
export interface Dropped {
  given: readonly File[];
  known: readonly DroppedFile[];
}

export interface BoxDrops {
  /** Takes them as if they had been let go on the box. */
  take: (dropped: Dropped) => void;
  /** Takes files out by the names the server gave them, and these words out of the text. */
  takeOut: (names: readonly string[], words: string) => void;
}

const boxes = new Map<string, BoxDrops>();
const waiting = new Map<string, Dropped>();

/** The box of a session, while it is drawn here. */
export const boxOf = (hostedId: string): BoxDrops | undefined => boxes.get(hostedId);

/** Keeps them for the session's box, which is about to be drawn. */
export const keepForBox = (hostedId: string, dropped: Dropped): void => {
  waiting.set(hostedId, dropped);
};

/** The drawn box of `hostedId` (null: one that takes no file) takes what is let go on its card. */
export function useBoxDrops(hostedId: string | null, box: BoxDrops): void {
  const now = useRef(box);
  useEffect(() => {
    now.current = box;
  });
  useEffect(() => {
    if (!hostedId) return;
    const drawn: BoxDrops = {
      take: (dropped) => now.current.take(dropped),
      takeOut: (names, words) => now.current.takeOut(names, words),
    };
    boxes.set(hostedId, drawn);
    const kept = waiting.get(hostedId);
    waiting.delete(hostedId);
    if (kept) drawn.take(kept);
    return () => {
      if (boxes.get(hostedId) === drawn) boxes.delete(hostedId);
    };
  }, [hostedId]);
}

let sprung: { id: string; at: number } | null = null;

/** A file that rested on it opens this session now. */
export const setSprung = (hostedId: string): void => {
  sprung = { id: hostedId, at: Date.now() };
};

/** Whether the session was opened so just now, not by a click (use-wake-on-open.ts). */
export const wasSprung = (hostedId: string | null): boolean =>
  sprung !== null && sprung.id === hostedId && Date.now() - sprung.at < 3000;
