// A card in the chat and the keyboard (docs/chat.md): the key that presses its main button, shown
// on it, and where the focus goes once the card is answered.
import {
  createContext,
  type FocusEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Kbd } from '@/components/ui/kbd';
import { onMac } from '@/features/shortcuts/keys-view';
import { dialogOpen } from '@/features/shortcuts/registry';
import { CARD_KEY_AFTER_MS, type CardFocus, pressesCard } from '@/lib/card-key';
import type { CardKeySays } from '@/lib/chat-cards';
import { isTyping } from '@/lib/keys';
import { keyHint } from '@/lib/row-menu';
import { cn } from '@/lib/utils';

/**
 * Given where the card shown answers the key: the chat of the Sessions page, while it is in view,
 * and the needs-you panel.
 * Told what the key does now, or null.
 */
export const CardKeyed = createContext<((says: CardKeySays | null) => void) | null>(null);

/** The key as a keyboard prints it. */
export const cardKeyShown = (): string => keyHint({ shortcut: 'terminals.answer' }, onMac()) ?? '';

/** Where the focus is, and whether the chat's message box holds anything when it has it. */
function focusNow(): { focus: CardFocus; written: boolean } {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return { focus: 'page', written: false };
  const chat = el.matches('[data-chat-input]') ? el.closest('[data-chat-view]') : null;
  if (el instanceof HTMLTextAreaElement && chat?.querySelector('[data-request-card]')) {
    const beside =
      el.hasAttribute('data-box-files') || document.querySelector('[data-voice-panel]') !== null;
    return { focus: 'message', written: beside || el.value.trim() !== '' };
  }
  const typing = isTyping({
    tagName: el.tagName,
    isContentEditable: el.isContentEditable,
    type: el instanceof HTMLInputElement ? el.type : null,
  });
  return { focus: typing ? 'field' : 'page', written: false };
}

/**
 * ⌘Enter runs `run` while the card has a main button to press (`ready`), named `action`. `click`:
 * it runs nothing, and that only a click presses the button is said in its place.
 */
export function useCardKey(run: () => void, ready: boolean, action: string, click = false): void {
  const say = useContext(CardKeyed);
  const latest = useRef(run);
  // Both before the next key can come: what the key does, and the half second it waits for that. An
  // ordinary effect runs later, and a key between the two would allow a command the moment its end
  // was read.
  useLayoutEffect(() => {
    latest.current = run;
  });
  useLayoutEffect(() => {
    if (!say || !ready) return;
    let since = Date.now();
    const said = window.setTimeout(() => say({ action, click }), CARD_KEY_AFTER_MS);
    if (click) {
      return () => {
        window.clearTimeout(said);
        say(null);
      };
    }
    const press = (event: KeyboardEvent, message: boolean) => {
      const { focus, written } = focusNow();
      if ((focus === 'message') !== message) return;
      // The second press of a key that just sent what was written is not meant for the card.
      if (written) since = Date.now();
      // The whole plan's dialog is the card's own.
      const covered =
        dialogOpen() && !document.querySelector('[data-plan-dialog][data-state="open"]');
      if (!pressesCard(event, { focus, written, covered, since, now: Date.now() })) return;
      event.preventDefault();
      if (message) event.stopPropagation();
      latest.current();
    };
    // The message box answers Enter itself: from there the key is taken before it.
    const before = (event: KeyboardEvent) => press(event, true);
    const after = (event: KeyboardEvent) => {
      if (!event.defaultPrevented) press(event, false);
    };
    // The window has just been taken up: a key meant for the program left is not the card's.
    const came = () => {
      since = Date.now();
    };
    window.addEventListener('keydown', before, true);
    window.addEventListener('keydown', after);
    window.addEventListener('focus', came);
    return () => {
      window.clearTimeout(said);
      say(null);
      window.removeEventListener('keydown', before, true);
      window.removeEventListener('keydown', after);
      window.removeEventListener('focus', came);
    };
  }, [say, ready, action, click]);
}

/**
 * 1 to 9 choose an option of the question in view, where the card answers its key. Never from a
 * field, nor in the first half second of a card, as that key. A permission and a plan never call
 * this: no single key answers them.
 */
export function useOptionKeys(pick: (n: number) => boolean, ready: boolean): void {
  const keyed = useContext(CardKeyed) !== null;
  const latest = useRef(pick);
  latest.current = pick;
  useEffect(() => {
    if (!keyed || !ready) return;
    let since = Date.now();
    const press = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (!/^[1-9]$/.test(event.key) || focusNow().focus !== 'page' || dialogOpen()) return;
      if (Date.now() - since < CARD_KEY_AFTER_MS) return;
      if (latest.current(Number(event.key))) event.preventDefault();
    };
    const came = () => {
      since = Date.now();
    };
    window.addEventListener('keydown', press);
    window.addEventListener('focus', came);
    return () => {
      window.removeEventListener('keydown', press);
      window.removeEventListener('focus', came);
    };
  }, [keyed, ready]);
}

/**
 * Whether 1 to 9 choose an option now: the focus is in no field. In the message box, where it is
 * when a question comes, a figure is written, so no option shows its key.
 */
export function useKeysAnswer(): boolean {
  const keyed = useContext(CardKeyed) !== null;
  const [free, setFree] = useState(() => focusNow().focus === 'page');
  useEffect(() => {
    if (!keyed) return;
    let frame = 0;
    // Looked at once the focus has arrived: between two places it is nowhere.
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setFree(focusNow().focus === 'page'));
    };
    look();
    document.addEventListener('focusin', look);
    document.addEventListener('focusout', look);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', look);
      document.removeEventListener('focusout', look);
    };
  }, [keyed]);
  return keyed && free;
}

/** An option's key; nothing where the keys do not answer (a phone, To do). */
export function OptionKeyHint({ n }: { n: number }) {
  if (!useContext(CardKeyed) || n > 9) return null;
  return (
    // The fill of a control: on the waiting card the tile's own ground is hardly one, in dark above all.
    <Kbd aria-hidden="true" className="shrink-0 bg-fill phone:hidden">
      {n}
    </Kbd>
  );
}

/** The key, on the button it presses (`plain`: not a filled one); nothing where it does not answer. */
export function CardKeyHint({ plain = false }: { plain?: boolean }) {
  if (!useContext(CardKeyed)) return null;
  return (
    <Kbd
      aria-hidden="true"
      className={cn('phone:hidden', !plain && '-mr-1 bg-black/20 text-current')}
    >
      {cardKeyShown()}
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
