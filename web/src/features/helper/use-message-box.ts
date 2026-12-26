// Where the helper's panel stands at a desk: over the message box of the page beside it (a session's
// chat, the Master's), so Send and the end of the box stay free, else at the window's corner. The
// box comes and goes with the page's view and grows with what is written, so it is followed while
// the panel is open.
import { useEffect, useState } from 'react';
import { HELPER_CORNER, helperBottom } from '@/lib/helper';

const box = (): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>('[data-chat-input]')].find(
    (el) => el.getClientRects().length > 0,
  ) ?? null;

/** The panel's distance from the window's bottom, in px; the corner's while `follow` is false. */
export function useAboveMessageBox(follow: boolean): number {
  const [bottom, setBottom] = useState(HELPER_CORNER);
  useEffect(() => {
    if (!follow) {
      setBottom(HELPER_CORNER);
      return;
    }
    let found: HTMLElement | null = null;
    const place = () => {
      if (found && (!found.isConnected || found.getClientRects().length === 0)) {
        sizes.unobserve(found);
        found = null;
      }
      if (!found) {
        found = box();
        // None yet (the chat loads, the terminal shows): looked for as the page changes.
        if (found) {
          arrives.disconnect();
          sizes.observe(found);
        } else arrives.observe(document.body, { childList: true, subtree: true });
      }
      setBottom(helperBottom(window.innerHeight, found?.getBoundingClientRect() ?? null));
    };
    // Its size, and its leaving the page.
    const sizes = new ResizeObserver(place);
    const arrives = new MutationObserver(() => {
      if (box()) place();
    });
    place();
    window.addEventListener('resize', place);
    return () => {
      sizes.disconnect();
      arrives.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [follow]);
  return bottom;
}
