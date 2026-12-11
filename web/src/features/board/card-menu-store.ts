import { useSyncExternalStore } from 'react';
import {
  type MenuOpening,
  type MenuPlace,
  menuTriggers,
  openingOf,
  type RowMenuTriggers,
} from '@/components/menu-triggers';
import type { BoardEntry } from '@/lib/board';

// Which card's menu is open, and where (docs/web.md, "Where an action lives"). Cards and list rows
// ask for it on the board's first paint; the menu itself (card-menu.tsx) loads when first opened.

export interface CardMenuState extends MenuOpening {
  target: BoardEntry;
  seq: number;
}

let state: CardMenuState | null = null;
let seq = 0;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

export function openCardMenu(entry: BoardEntry, el: HTMLElement | null, place: MenuPlace): void {
  seq += 1;
  state = { target: entry, seq, ...openingOf(el, place) };
  emit();
}

export function closeCardMenu(): void {
  state = null;
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCardMenu(): CardMenuState | null {
  return useSyncExternalStore(subscribe, () => state);
}

/** What a card's link takes so a right-click, the menu key, Shift+F10 or a long press opens it. */
export const cardTriggers = (entry: BoardEntry): RowMenuTriggers =>
  menuTriggers((el, place) => openCardMenu(entry, el, place));

// Which card's answer box is open (its Answer button, or Answer in its menu); by the card's key.
let answering: string | null = null;

export function openCardAnswer(key: string | null): void {
  answering = key;
  emit();
}

export function useCardAnswer(key: string): boolean {
  return useSyncExternalStore(subscribe, () => answering === key);
}
