// A click in the needs-you panel counts only on a button that has stood where it stands for half a
// second, as a card's key does (lib/card-key.ts): the next card comes under the pointer as the last
// one is answered, and a click meant for the one must not answer the other, or save a lasting rule.
import { type MouseEvent, type RefObject, useEffect, useRef } from 'react';
import { type Spot, spotOf, takesClick } from '@/lib/card-key';

const PRESSABLE = 'button, a[href], [role="button"]';

/** What the element `root` takes as its `onClickCapture`. */
export function useSettledClicks(root: RefObject<HTMLElement | null>) {
  const spots = useRef(new WeakMap<Element, Spot>());
  const see = (el: Element, now: number, scrolled = false): Spot => {
    const { left, top } = el.getBoundingClientRect();
    const spot = spotOf(spots.current.get(el), { x: left, y: top }, now, scrolled);
    spots.current.set(el, spot);
    return spot;
  };
  const seen = useRef(see);
  seen.current = see;

  useEffect(() => {
    const at = root.current;
    if (!at) return;
    const look = (scrolled = false) => {
      const now = performance.now();
      for (const el of at.querySelectorAll(PRESSABLE)) seen.current(el, now, scrolled);
    };
    look();
    const changed = new MutationObserver(() => look());
    changed.observe(at, { childList: true, subtree: true, characterData: true });
    const sized = new ResizeObserver(() => look());
    sized.observe(at);
    const scrolled = () => look(true);
    at.addEventListener('scroll', scrolled, { capture: true, passive: true });
    return () => {
      changed.disconnect();
      sized.disconnect();
      at.removeEventListener('scroll', scrolled, { capture: true });
    };
  }, [root]);

  return (event: MouseEvent<HTMLElement>) => {
    // A key on the button that has the focus, or the page's own key, names its button itself.
    if (event.detail === 0 || !(event.target instanceof Element)) return;
    const el = event.target.closest(PRESSABLE);
    // The whole plan's dialog is not in the panel: the person has just opened it.
    if (!el || !root.current?.contains(el)) return;
    const now = performance.now();
    if (takesClick(see(el, now), now)) return;
    event.preventDefault();
    event.stopPropagation();
  };
}
