// The part of the page the on-screen keyboard leaves visible, as the visual viewport says: what a
// bar or a sheet at the bottom of a phone stands above (the terminal's key row, the chat's card
// sheet). The rule is keyboardInset's (lib/phone-keys.ts).
import { useEffect, useState } from 'react';
import { keyboardInset } from '@/lib/phone-keys';

function useViewport(read: (view: VisualViewport) => number, first: () => number): number {
  const [value, setValue] = useState(first);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `read` is the module's own function
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const check = () => setValue(read(view));
    check();
    view.addEventListener('resize', check);
    view.addEventListener('scroll', check);
    return () => {
      view.removeEventListener('resize', check);
      view.removeEventListener('scroll', check);
    };
  }, []);
  return value;
}

const layoutHeight = (): number => document.documentElement.clientHeight;
const covered = (view: VisualViewport): number =>
  keyboardInset(layoutHeight(), view.height * view.scale, view.offsetTop);
/** Zoomed in, the page is as tall as it was: only a keyboard makes it lower. */
const height = (view: VisualViewport): number => Math.round(view.height * view.scale);
const none = (): number => 0;

/** How far the on-screen keyboard covers the page from below, in px; 0 while it is down. */
export const useKeyboardInset = (): number => useViewport(covered, none);

/** How tall the visible part of the page is, in px. */
export const useVisibleHeight = (): number => useViewport(height, layoutHeight);
