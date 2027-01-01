// A swipe down puts a phone's sheet away (features/chat/card-sheet.tsx, features/map/map-sheet.tsx):
// anywhere on it that is no scroll and no field the sheet follows the finger, and let go far enough
// down, or flicked, it goes. How far that is is lib/card-sheet.ts's. Listened to here and not through
// React, whose touch listeners are passive and could not keep the browser from scrolling.
import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { dragEnd, dragMove, dragStart, type SheetDrag } from '@/lib/card-sheet';
import { FIELD } from './use-field-in-view';

/** Whether something between a touched element and the sheet is scrolled down. */
function scrolledUnder(target: Element, sheet: Element): boolean {
  for (let el: Element | null = target; el && el !== sheet; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
  }
  return false;
}

/** `leaves`: put away it is taken from the page, so it goes on from where the finger let go of it. */
export function useSheetSwipe(
  sheet: HTMLElement | null,
  open: boolean,
  onAway: () => void,
  leaves = false,
): void {
  const away = useRef(onAway);
  useEffect(() => {
    away.current = onAway;
  });
  useEffect(() => {
    if (!sheet || !open) return;
    let drag: SheetDrag | null = null;
    const rest = () => {
      sheet.style.removeProperty('translate');
      sheet.style.removeProperty('transition');
    };
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      const target = event.target;
      drag = null;
      rest();
      if (!touch || event.touches.length > 1 || !(target instanceof Element)) return;
      if (target.closest(FIELD)) return;
      const point = { x: touch.clientX, y: touch.clientY, at: event.timeStamp };
      drag = dragStart(point, !scrolledUnder(target, sheet));
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!drag || !touch) return;
      const from = drag.start;
      drag = dragMove(drag, { x: touch.clientX, y: touch.clientY, at: event.timeStamp });
      if (drag.step === 'off') return;
      // Told before the direction is settled: a scroll the browser has begun cannot be taken back.
      if (touch.clientY - from.y > Math.abs(touch.clientX - from.x) && event.cancelable) {
        event.preventDefault();
      }
      if (drag.step !== 'moving') return;
      sheet.style.transition = 'none';
      sheet.style.translate = `0 ${drag.shift}px`;
    };
    const end = (event: TouchEvent) => {
      const goes = drag !== null && dragEnd(drag, event.timeStamp, sheet.offsetHeight) === 'away';
      drag = null;
      // Drawn as put away first, so it goes on from where the finger left it.
      if (goes) flushSync(() => away.current());
      if (!goes || !leaves) rest();
    };
    const cancel = () => {
      drag = null;
      rest();
    };
    sheet.addEventListener('touchstart', start, { passive: true });
    sheet.addEventListener('touchmove', move, { passive: false });
    sheet.addEventListener('touchend', end);
    sheet.addEventListener('touchcancel', cancel);
    return () => {
      sheet.removeEventListener('touchstart', start);
      sheet.removeEventListener('touchmove', move);
      sheet.removeEventListener('touchend', end);
      sheet.removeEventListener('touchcancel', cancel);
      // Closed by something else while the finger held it: the next time it opens in its place.
      if (drag) rest();
    };
  }, [open, sheet, leaves]);
}
