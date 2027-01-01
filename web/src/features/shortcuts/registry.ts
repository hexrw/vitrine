// One keydown listener for the app's shortcuts. Screens add their handlers while mounted;
// the player and the lightbox handle their own keys and mark them handled first. The key map
// and the sequence reader load just after the first paint (shortcut-engine.ts), so the
// first load leaves them out.
import { useEffect, useRef } from 'react';
import { currentMode } from '@/features/mode/mode-store';
import type { ShortcutId, ShortcutScope } from '@/lib/keymap';
import type { FocusTarget, Sequence } from '@/lib/keys';
import { keyAnswers } from '@/lib/modes-shell';

type Engine = typeof import('./shortcut-engine');

let engine: Engine | null = null;
const loadEngine = () =>
  import('./shortcut-engine').then((m) => {
    engine = m;
  });

/** Return false when the key turned out to mean nothing here, so the browser keeps it. */
export type ShortcutHandler = (event: KeyboardEvent) => unknown;
export type ShortcutHandlers = Partial<Record<ShortcutId, ShortcutHandler>>;

interface Layer {
  scope: ShortcutScope;
  handlers: { current: ShortcutHandlers };
}

const layers: Layer[] = [];
let sequence: Sequence | null = null;
let listening = false;

function focusTarget(): FocusTarget | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return null;
  return {
    tagName: el.tagName,
    isContentEditable: el.isContentEditable,
    type: el instanceof HTMLInputElement ? el.type : null,
  };
}

/**
 * A dialog, the palette, a popover, a sheet, the lightbox, a menu or a select's
 * list is open (Radix unmounts closed ones): its keys are its own.
 */
export function dialogOpen(): boolean {
  return (
    document.querySelector(
      ':is([role="dialog"], [role="alertdialog"], [role="menu"], [data-slot="select-content"]):not([data-state="closed"])',
    ) !== null
  );
}

/** The screens whose shortcuts apply now. */
export function activeScopes(): ShortcutScope[] {
  return [...new Set(layers.map((l) => l.scope))];
}

function onKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || !engine) return;
  const { allowShortcut, bindingsFor, EMPTY_SEQUENCE, feedKey, keyName } = engine;
  if (!allowShortcut(event, focusTarget(), dialogOpen())) {
    sequence = EMPTY_SEQUENCE;
    return;
  }
  const bindings = bindingsFor(activeScopes());
  const result = feedKey(sequence ?? EMPTY_SEQUENCE, keyName(event), event.timeStamp, [
    ...bindings.keys(),
  ]);
  sequence = result.state;
  const id = result.match ? bindings.get(result.match) : undefined;
  if (!id) return;
  // The way to a page the simple mode hides does nothing there (lib/modes.ts).
  if (!keyAnswers(id, currentMode())) return;
  // The page's own handlers come before the app-wide ones; the newest first.
  const ordered = [
    ...layers.filter((l) => l.scope !== 'everywhere').reverse(),
    ...layers.filter((l) => l.scope === 'everywhere'),
  ];
  for (const layer of ordered) {
    const handler = layer.handlers.current[id];
    if (!handler) continue;
    if (handler(event) !== false) event.preventDefault();
    return;
  }
}

/** Answers the given shortcuts while the component is mounted (none while `scope` is null). */
export function useShortcuts(scope: ShortcutScope | null, handlers: ShortcutHandlers): void {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });
  useEffect(() => {
    if (scope === null) return;
    const layer: Layer = { scope, handlers: ref };
    layers.push(layer);
    if (!listening) {
      window.addEventListener('keydown', onKeyDown);
      listening = true;
      void loadEngine();
    }
    return () => {
      const at = layers.indexOf(layer);
      if (at >= 0) layers.splice(at, 1);
    };
  }, [scope]);
}
