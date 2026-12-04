import { type RefObject, useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';

/**
 * A size read in an observer or a resize event lands in the same frame: drawn before the
 * browser paints, so nothing shows at the old size first.
 */
const now = (update: () => void) => () => flushSync(update);

/**
 * How far below the top of the document an element starts, kept current as the
 * page above it changes. Window virtualizers need it as their scroll margin.
 */
export function useScrollMargin(ref: RefObject<HTMLElement | null>): number {
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const top = Math.round(el.getBoundingClientRect().top + window.scrollY);
      setMargin((old) => (old === top ? old : top));
    };
    update();
    const later = now(update);
    const observer = new ResizeObserver(later);
    observer.observe(document.body);
    window.addEventListener('resize', later);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', later);
    };
  }, [ref]);
  return margin;
}

/** An element's content width, kept current. */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const next = Math.round(el.clientWidth);
      setWidth((old) => (old === next ? old : next));
    };
    update();
    const observer = new ResizeObserver(now(update));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
