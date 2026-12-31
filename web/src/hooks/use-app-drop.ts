import { type RefObject, useEffect, useRef } from 'react';
import { type DroppedFile, droppedFiles, knowsDrops } from '@/lib/desktop-app';

/**
 * Files dropped on `target` in the desktop app, with their paths (docs/desktop.md, "Dropped files").
 * `take` hears those the app knows, none when it saw nothing. For a place that can do something with
 * a path alone: in a browser, which tells no page one, this does nothing.
 */
export function useAppDrop(
  target: RefObject<HTMLElement | null>,
  take: (files: DroppedFile[]) => void,
): void {
  const now = useRef(take);
  useEffect(() => {
    now.current = take;
  });
  useEffect(() => {
    if (!knowsDrops(window)) return;
    const here = (event: DragEvent): event is DragEvent & { dataTransfer: DataTransfer } =>
      event.target instanceof Node &&
      target.current?.contains(event.target) === true &&
      event.dataTransfer?.types.includes('Files') === true;
    const over = (event: DragEvent) => {
      if (!here(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    };
    const drop = (event: DragEvent) => {
      if (!here(event)) return;
      event.preventDefault();
      // Before anything is waited for: the event forgets them once it is over.
      void droppedFiles(window, [...event.dataTransfer.files]).then((files) => now.current(files));
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [target]);
}
