// Where the keys are when a chat is arrived at, at a desk: in its message box, once it is drawn.
// The page opened or reloaded on a session, one just started, or the views' switch from its
// Overview: the focus was on the page's hidden heading or on nothing. Whatever the person has put
// the focus on meanwhile keeps it (a row of the list, a field, a dialog). A phone's keyboard would
// come up over the chat, so nothing takes the focus there. The Master page arrives the same way.
import { type RefObject, useCallback, useEffect, useState } from 'react';
import { dialogOpen } from '@/features/shortcuts/registry';

/** How often the box is looked for, and how long: the chat loads, a dialog closes. */
const EVERY_MS = 50;
const WITHIN_MS = 5000;

/** Nobody's: the page itself, its heading (where a navigation puts it) or its content's frame. */
export function focusIsFree(): boolean {
  const el = document.activeElement;
  return !el || el === document.body || el.id === 'main' || el.tagName === 'H1';
}

/** Returns what says that a session is arrived at (just started). */
export function useArrivalFocus({
  id,
  onPage,
  chat,
  box,
}: {
  /** The session open on the page. */
  id: string | null;
  /** The page shows, not only its list in the column. */
  onPage: boolean;
  /** The chat shows; null while that is not known yet, false for the terminal and on a phone. */
  chat: boolean | null;
  box: RefObject<HTMLTextAreaElement | null>;
}): (id: string) => void {
  const [arrived, setArrived] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the session it opens on, not each one opened after
  useEffect(() => {
    if (onPage) setArrived(id);
  }, [onPage]);
  useEffect(() => {
    if (arrived === null || arrived !== id || chat === null) return;
    // The terminal takes the keys itself; the chat opened later is not an arrival.
    if (!chat) {
      setArrived(null);
      return;
    }
    const until = Date.now() + WITHIN_MS;
    const timer = window.setInterval(() => {
      const el = box.current;
      const drawn = el?.isConnected && !el.disabled;
      // The dialog that started it is open, or still closing with its button focused.
      const dialog = dialogOpen() || document.activeElement?.closest('[role="dialog"]') != null;
      if ((!drawn || dialog) && Date.now() < until) return;
      window.clearInterval(timer);
      setArrived(null);
      if (drawn && !dialog && focusIsFree()) el.focus({ preventScroll: true });
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [arrived, id, chat, box]);
  return useCallback((started: string) => setArrived(started), []);
}
