import { type RefObject, useEffect, useSyncExternalStore } from 'react';
import type { SpokenField } from '@/hooks/use-speech';

// The boxes on screen that can be spoken into, for what is pressed away from their button: the key
// (⌘⇧U or Ctrl+Shift+U, KEYMAP's `speak`) and the palette's Speak. Both run the button's own
// function on one box: the one with the focus, else the one written in last, else the one drawn last.

interface VoiceBox {
  field: RefObject<SpokenField | null>;
  press: () => void;
}

let boxes: readonly VoiceBox[] = [];
let used: VoiceBox | null = null;
const listeners = new Set<() => void>();

const shown = (box: VoiceBox) => (box.field.current?.getClientRects().length ?? 0) > 0;

function speak(): boolean {
  const here = boxes.filter(shown);
  const box =
    here.find((b) => b.field.current === document.activeElement) ??
    here.find((b) => b === used) ??
    here[here.length - 1];
  box?.press();
  return box !== undefined;
}

function onFocus(event: FocusEvent) {
  used = boxes.find((b) => b.field.current === event.target) ?? used;
}

function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || !event.shiftKey || event.isComposing) return;
  // Either of ⌘ and Ctrl on any system, as the app's other such keys.
  if (event.metaKey === event.ctrlKey || event.key.toLowerCase() !== 'u') return;
  // Ctrl's keys in the terminal are Claude Code's.
  if (event.ctrlKey && event.target instanceof Element && event.target.closest('.xterm')) return;
  if (speak()) event.preventDefault();
}

function set(next: readonly VoiceBox[]) {
  if (boxes.length === 0 && next.length > 0) {
    window.addEventListener('keydown', onKey);
    window.addEventListener('focusin', onFocus);
  } else if (boxes.length > 0 && next.length === 0) {
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('focusin', onFocus);
  }
  boxes = next;
  if (used && !next.includes(used)) used = null;
  for (const listener of listeners) listener();
}

/** Offers a box to the key and the palette while its button shows (`on`). */
export function useOfferVoice(
  on: boolean,
  field: RefObject<SpokenField | null>,
  press: () => void,
): void {
  useEffect(() => {
    if (!on) return;
    const box: VoiceBox = { field, press };
    set([...boxes, box]);
    return () => set(boxes.filter((b) => b !== box));
  }, [on, field, press]);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Speak, for the palette; null while no box on the page can be spoken into. */
export function useSpeak(): (() => void) | null {
  const some = useSyncExternalStore(subscribe, () => boxes.length > 0);
  return some ? speak : null;
}
