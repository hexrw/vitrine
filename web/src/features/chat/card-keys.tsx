// A card in the chat and the keyboard (docs/chat.md): the key that presses its main button, shown
// on it, and where the focus goes once the card is answered.
import { createContext, type FocusEvent, useContext, useEffect, useRef } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { onMac } from '@/features/shortcuts/keys-view';
import { dialogOpen } from '@/features/shortcuts/registry';
import { pressesCard } from '@/lib/card-key';
import { isTyping } from '@/lib/keys';
import { keyHint } from '@/lib/row-menu';

/** Whether the card shown answers the key: the chat of the Sessions page, while it is in view. */
export const CardKeyed = createContext(false);

/** ⌘Enter runs `run` while the card has a main button to press (`ready`). */
export function useCardKey(run: () => void, ready: boolean): void {
  const on = useContext(CardKeyed) && ready;
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!on) return;
    const since = Date.now();
    const press = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const el = document.activeElement;
      const typing =
        el instanceof HTMLElement &&
        isTyping({
          tagName: el.tagName,
          isContentEditable: el.isContentEditable,
          type: el instanceof HTMLInputElement ? el.type : null,
        });
      // The whole plan's dialog is the card's own.
      const covered =
        dialogOpen() && !document.querySelector('[data-plan-dialog][data-state="open"]');
      if (!pressesCard(event, { typing, covered, since, now: Date.now() })) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [on]);
}

/** The key, on the button it presses; nothing where it does not answer. */
export function CardKeyHint() {
  if (!useContext(CardKeyed)) return null;
  return (
    <Kbd aria-hidden="true" className="-mr-1 bg-black/20 text-current max-md:hidden">
      {keyHint({ keys: ['Mod+Enter'] }, onMac())}
    </Kbd>
  );
}

/** What says the key to a screen reader, on that button. */
export const useCardKeyName = (): string | undefined =>
  useContext(CardKeyed) ? 'Meta+Enter Control+Enter' : undefined;

/**
 * A card that goes with the focus in it hands it to its chat's message box, never to the page.
 * `off`: where the phone's sheet looks after it, and the box would bring the keyboard up.
 */
export function useFocusAfter(off: boolean) {
  /** The chat the focused card is in; null while the focus is elsewhere. */
  const held = useRef<Element | null>(null);
  useEffect(
    () => () => {
      const at = document.activeElement;
      if (off || (at !== null && at !== document.body)) return;
      held.current?.querySelector<HTMLElement>('[data-chat-input]')?.focus({ preventScroll: true });
    },
    [off],
  );
  return {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      held.current = event.currentTarget.closest('[data-chat-view]');
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      // Gone to another control: the next focus event says whether that one is the card's. Gone to
      // nothing: a button switched off or taken away as its answer goes, or a press beside the card.
      const from = event.target;
      const switchedOff = from instanceof HTMLButtonElement && from.disabled;
      if (event.relatedTarget || (from.isConnected && !switchedOff)) held.current = null;
    },
  };
}
