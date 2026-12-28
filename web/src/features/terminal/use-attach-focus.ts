// What has the focus while a terminal attaches, for lib/attach-focus.ts to decide on: what had it
// as the view opened on the session (or as the terminal was asked for), and whether a key or a
// click has moved it since.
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

export interface AttachFocus {
  /** What has the focus now. */
  held: () => FocusHolder;
  /** The person asks for the terminal now: what they do counts from here. */
  anew: () => void;
}

/** `box`: the terminal's own. */
export function useAttachFocus(sessionId: string, box: RefObject<HTMLElement | null>): AttachFocus {
  const seen = useRef<Since>({ opener: null, acted: false, moved: false });
  const anew = () => {
    seen.current = { opener: document.activeElement, acted: false, moved: false };
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: anew for each session shown
  useEffect(() => {
    anew();
    // The key that opened it, still held, is no new one.
    const onKey = (event: KeyboardEvent) => {
      if (!event.repeat) seen.current.acted = true;
    };
    const onPointer = () => {
      seen.current.acted = true;
    };
    const onFocus = () => {
      seen.current.moved = seen.current.acted;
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
  const held = (): FocusHolder => {
    const el = document.activeElement;
    if (!el || el === document.body || el.id === 'main' || el.tagName === 'H1') {
      return { kind: 'page' };
    }
    if (box.current?.contains(el)) return { kind: 'terminal' };
    return { kind: 'control', opener: el === seen.current.opener, moved: seen.current.moved };
  };
  return { held, anew };
}
