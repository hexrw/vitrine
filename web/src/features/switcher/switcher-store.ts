// Whether the header's session switcher is open: opened by its button, its key (⌘O) and the
// palette. Its list is a chunk of its own (switcher-list.tsx), fetched by hand when first wanted
// and drawn once here, so the first load carries only the button (docs/web.md, "The header").
import { type ComponentType, useEffect, useSyncExternalStore } from 'react';

let open = false;
type ListModule = typeof import('./switcher-list');
let list: ListModule | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

export function setSwitcherOpen(next: boolean): void {
  if (next) void loadSwitcherList();
  if (next === open) return;
  open = next;
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSwitcherOpen(): boolean {
  return useSyncExternalStore(subscribe, () => open);
}

let loading: Promise<ListModule> | null = null;

/** Fetches the list's chunk (on the pointer or the focus coming to the button, or opening). */
export function loadSwitcherList(): Promise<ListModule> {
  loading ??= import('./switcher-list').then((m) => {
    list = m;
    notify();
    return m;
  });
  return loading;
}

/** The list's component once its chunk is here; null until then. */
export function useSwitcherList(): ComponentType<{ onDone: () => void }> | null {
  return useSyncExternalStore(subscribe, () => list?.default ?? null);
}

/**
 * Opens the switcher on ⌘O or Ctrl+O from anywhere: its own listener, since the app-wide one
 * leaves the ⌘ and Ctrl keys to the browser (KEYMAP's `switcher` is listed). Ctrl+O in the
 * terminal stays Claude Code's. Not `on` a page without the header the switcher is in.
 */
export function useSwitcherKey(on = true): void {
  useEffect(() => {
    if (!on) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey || event.isComposing) return;
      if (event.key.toLowerCase() !== 'o') return;
      // Either key on any system, as ⌘K, ⌘J and ⌘B: a browser's user agent may not name its
      // system. Ctrl+O in the terminal stays Claude Code's own key.
      if (event.metaKey === event.ctrlKey) return;
      const target = event.target;
      if (event.ctrlKey && target instanceof Element && target.closest('.xterm')) return;
      event.preventDefault();
      setSwitcherOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);
}
