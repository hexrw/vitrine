// What has the focus while a terminal attaches, for lib/attach-focus.ts to decide on: what had it
// as the view opened on the session, and whether a key or a click has moved it since.
import type { RefObject } from 'react';
import { useEffect, useRef } from 'react';
import type { FocusHolder } from '@/lib/attach-focus';

interface Since {
  opener: Element | null;
  /** A key or a pointer went down. */
  acted: boolean;
  /** The focus last moved after that. */
  moved: boolean;
}

/** Returns what reads the focus now. `box`: the terminal's own. */
export function useAttachFocus(
  sessionId: string,
  box: RefObject<HTMLElement | null>,
): () => FocusHolder {
  const seen = useRef<Since>({ opener: null, acted: false, moved: false });
  // biome-ignore lint/correctness/useExhaustiveDependencies: anew for each session shown
  useEffect(() => {
    const since: Since = { opener: document.activeElement, acted: false, moved: false };
    seen.current = since;
    // The key that opened it, still held, is no new one.
    const onKey = (event: KeyboardEvent) => {
      if (!event.repeat) since.acted = true;
    };
    const onPointer = () => {
      since.acted = true;
    };
    const onFocus = () => {
      since.moved = since.acted;
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('focusin', onFocus, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('focusin', onFocus, true);
    };
  }, [sessionId]);
  return () => {
    const el = document.activeElement;
    if (!el || el === document.body || el.id === 'main' || el.tagName === 'H1') {
      return { kind: 'page' };
    }
    if (box.current?.contains(el)) return { kind: 'terminal' };
    return { kind: 'control', opener: el === seen.current.opener, moved: seen.current.moved };
  };
}
