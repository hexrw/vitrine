import { useSyncExternalStore } from 'react';

/** The root font size against the usual 16 px, measured once and again on each Text size change. */
let scale: number | null = null;

const measure = (): number => {
  const px = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  scale = px > 0 ? px / 16 : 1;
  return scale;
};

function subscribe(listener: () => void) {
  // Text size is an attribute on <html> (use-appearance.ts); measure again as it changes.
  const observer = new MutationObserver(() => {
    measure();
    listener();
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-text-size'],
  });
  return () => observer.disconnect();
}

/**
 * How many px a rem is worth over 16, kept current: sizes the board computes in px (card
 * heights, the narrowest card) are multiplied by it so they grow with the text.
 */
export function useRootScale(): number {
  return useSyncExternalStore(subscribe, () => scale ?? measure());
}
