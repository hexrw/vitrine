import { type RefObject, useEffect, useRef } from 'react';
import {
  DRAGGING,
  DROPPED,
  type Dropped,
  droppedFiles,
  placeIn,
  takesDrops,
} from '@/lib/desktop-app';

/**
 * Files dropped on `target` in the desktop app, which takes them itself (docs/desktop.md, "Dropped
 * files"): the browser's own drop events never come there. `take` hears what was dropped, null
 * while the target takes nothing; `over` whether files are dragged over it now. Nothing under a
 * dialog. In a browser and an older app this does nothing.
 */
export function useAppDrop(
  target: RefObject<HTMLElement | null>,
  take: ((dropped: Dropped) => void) | null,
  over?: (on: boolean) => void,
): void {
  const now = useRef({ take, over });
  useEffect(() => {
    now.current = { take, over };
  });
  useEffect(() => {
    if (!takesDrops(window)) return;
    const here = (event: Event): boolean => {
      const at = placeIn(event);
      const under = at && document.elementFromPoint(at.x, at.y);
      return now.current.take !== null && !!under && target.current?.contains(under) === true;
    };
    const dragging = (event: Event) => now.current.over?.(here(event));
    const dropped = (event: Event) => {
      if (!here(event)) return;
      void droppedFiles(window).then((files) => {
        if (files) now.current.take?.(files);
      });
    };
    window.addEventListener(DRAGGING, dragging);
    window.addEventListener(DROPPED, dropped);
    return () => {
      window.removeEventListener(DRAGGING, dragging);
      window.removeEventListener(DROPPED, dropped);
    };
  }, [target]);
}
