import { useEffect, useRef, useSyncExternalStore } from 'react';

// What the page on screen offers for the thing it shows (the Sessions page's open session): the
// same entries as its menu, under the same names and keys, for the palette to list and run
// (docs/web.md, "Where an action lives"). A page registers them while it shows; one at a time.

export interface PageAction {
  id: string;
  label: string;
  /** The key that does the same, as a keyboard prints it. */
  hint: string | null;
  /** Why it cannot run now; the palette shows it, dimmed. */
  disabled: string | null;
  /** A switch: on or off now. */
  checked?: boolean;
  /** One line on what it does, as its menu says it under its name (Done archives; Remove deletes). */
  note?: string | null;
  run: () => void;
}

export interface PageActions {
  /** What they act on: "Fix the cart total". */
  title: string;
  actions: readonly PageAction[];
}

let current: PageActions | null = null;
const listeners = new Set<() => void>();

function set(next: PageActions | null) {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The page's actions, for the palette. */
export function usePageActions(): PageActions | null {
  return useSyncExternalStore(subscribe, () => current);
}

/**
 * Offers these actions to the palette while the component shows. They are read when the palette
 * renders, so they follow every change without registering again.
 */
export function useOfferActions(offer: PageActions | null): void {
  const latest = useRef(offer);
  useEffect(() => {
    latest.current = offer;
  });
  const on = offer !== null;
  useEffect(() => {
    if (!on) return;
    const proxy: PageActions = {
      get title() {
        return latest.current?.title ?? '';
      },
      get actions() {
        return latest.current?.actions ?? [];
      },
    };
    set(proxy);
    return () => {
      if (current === proxy) set(null);
    };
  }, [on]);
}
