import { useEffect, useRef, useSyncExternalStore } from 'react';

// What the chat's prompt box on screen offers the palette (docs/chat.md, "Prepared and saved
// prompts"): Set aside this prompt, Prepared prompts and Saved prompts, each running the box's own
// function, under the names its buttons and keys have. The box drawn last offers them while it
// shows; the palette lists them only then. Each carries its name from the chat's glossary, so the
// palette's chunk does not load that glossary.

export interface BoxAction {
  /** Its name, as the box's button and key call it (lib/glossary-chat.ts). */
  label: string;
  /** More words it is found by. */
  words: string;
  run: () => void;
}

export interface BoxActions {
  /** Send now, while a turn of a session through the Agent SDK runs; null else. */
  sendNow: BoxAction | null;
  /** Set aside what the box holds. */
  setAside: BoxAction | null;
  /** Shows the prepared prompts and moves the focus to them; null while there are none. */
  prepared: BoxAction | null;
  /** Opens the saved prompts' picker. */
  saved: BoxAction | null;
}

let current: BoxActions | null = null;
const listeners = new Set<() => void>();

function set(next: BoxActions | null) {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The box's actions, for the palette; null while no box with them shows. */
export function useBoxActions(): BoxActions | null {
  return useSyncExternalStore(subscribe, () => current);
}

/** Offers the box's actions while it shows; read as the palette draws them, so always current. */
export function useOfferBoxActions(offer: BoxActions | null): void {
  const latest = useRef(offer);
  useEffect(() => {
    latest.current = offer;
  });
  const on = offer !== null;
  useEffect(() => {
    if (!on) return;
    const proxy: BoxActions = {
      get sendNow() {
        return latest.current?.sendNow ?? null;
      },
      get setAside() {
        return latest.current?.setAside ?? null;
      },
      get prepared() {
        return latest.current?.prepared ?? null;
      },
      get saved() {
        return latest.current?.saved ?? null;
      },
    };
    set(proxy);
    return () => {
      if (current === proxy) set(null);
    };
  }, [on]);
}
