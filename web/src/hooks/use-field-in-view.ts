// On a phone, the field one writes in stays in view inside a sheet with a card in it
// (features/chat/card-sheet.tsx, features/map/map-sheet.tsx): as it takes the focus, and as the
// keyboard comes up and the sheet gets lower. How far to scroll is lib/card-sheet.ts's.
import { useEffect } from 'react';
import { fieldShift } from '@/lib/card-sheet';

export const FIELD = 'textarea, input, [contenteditable="true"]';

/** `height`: whatever the sheet's height hangs on; looked at again when it changes. */
export function useFieldInView(sheet: HTMLElement | null, open: boolean, height: string): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: again as the sheet's height changes
  useEffect(() => {
    if (!sheet || !open) return;
    let frame = 0;
    const show = () => {
      const field = document.activeElement;
      if (!field?.matches(FIELD) || !sheet.contains(field)) return;
      const box = field.closest('[data-card-scroll]');
      if (!box) return;
      const by = fieldShift(field.getBoundingClientRect(), box.getBoundingClientRect());
      if (by !== 0) box.scrollTop += by;
    };
    const soon = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(show);
    };
    soon();
    sheet.addEventListener('focusin', soon);
    return () => {
      window.cancelAnimationFrame(frame);
      sheet.removeEventListener('focusin', soon);
    };
  }, [open, sheet, height]);
}
