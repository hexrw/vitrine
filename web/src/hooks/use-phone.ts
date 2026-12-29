// Whether this page has the phone layout (lib/phone.ts isPhoneLayout), read from the browser: a
// touch screen narrower than 640 px or of a phone's size. Read again as the window's width crosses 640 px or the pointer changes; whether it is on its side, as the window
// resizes. The shell marks <html> with `data-phone` while it holds, so CSS hangs on it too (the
// `phone:` variant in app.css).
import { useSyncExternalStore } from 'react';
import { isPhoneLandscape, isPhoneLayout, PHONE_WIDTH } from '@/lib/phone';

const COARSE = '(pointer: coarse)';
const NARROW = `(max-width: ${PHONE_WIDTH - 0.02}px)`;

const matches = (query: string): boolean => window.matchMedia?.(query).matches ?? false;

/** The phone layout now, for code outside components. */
export function phoneNow(): boolean {
  return isPhoneLayout({
    coarse: matches(COARSE),
    width: window.innerWidth,
    short: Math.min(window.screen.width, window.screen.height),
  });
}

/**
 * Where a toast with Undo stands: at a desk in the window's lower right corner, clear of the list
 * and of the detail one goes on with; on a phone where every toast does, its foot being the bar's.
 */
export const undoToastAt = (): { position?: 'bottom-right' } =>
  phoneNow() ? {} : { position: 'bottom-right' };

function subscribe(listener: () => void): () => void {
  const queries = [COARSE, NARROW]
    .map((q) => window.matchMedia?.(q))
    .filter((q): q is MediaQueryList => Boolean(q));
  for (const q of queries) q.addEventListener('change', listener);
  return () => {
    for (const q of queries) q.removeEventListener('change', listener);
  };
}

export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, phoneNow);
}

const landscapeNow = (): boolean =>
  isPhoneLandscape({ phone: phoneNow(), width: window.innerWidth, height: window.innerHeight });

function onResize(listener: () => void): () => void {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

/** Whether the phone layout is on its side now (lib/phone.ts isPhoneLandscape). */
export function usePhoneLandscape(): boolean {
  return useSyncExternalStore(onResize, landscapeNow);
}
