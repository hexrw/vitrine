// The page's scroller (docs/web.md, "On a phone"). At a desk the document scrolls; on a phone the
// document never does and the page frame's region does (components/page-frame.tsx,
// `data-page-scroll="page"`; app.css, "Scrolling on a phone"). Code that reads, follows or moves
// the page's scroll asks here rather than the window.
import {
  observeWindowOffset,
  observeWindowRect,
  type VirtualizerOptions,
  windowScroll,
} from '@tanstack/react-virtual';

/** The page frame's region while it scrolls the page (a phone); null while the document does. */
export function pageRegion(): HTMLElement | null {
  if (!document.documentElement.hasAttribute('data-phone-frame')) return null;
  return document.querySelector<HTMLElement>('[data-page-scroll="page"]');
}

/** How far the page is scrolled, how tall its view is and how tall what it holds is (px). */
export function pageScroll(): { top: number; view: number; height: number } {
  const region = pageRegion();
  if (region) {
    return { top: region.scrollTop, view: region.clientHeight, height: region.scrollHeight };
  }
  return {
    top: window.scrollY,
    view: window.innerHeight,
    height: document.documentElement.scrollHeight,
  };
}

/** Whether the page is scrolled down and at its end (within `slack` px). */
export function pageAtEnd(slack = 4): boolean {
  const { top, view, height } = pageScroll();
  return top > 0 && top + view >= height - slack;
}

/**
 * Calls `fn` whenever the page scrolls, the document or the phone's region. A region's scroll
 * does not bubble; the capture phase on the document sees it, and the document's own. Another
 * box scrolling calls it too, so `fn` stays cheap (a frame's measure).
 */
export function onPageScroll(fn: () => void): () => void {
  const options = { capture: true, passive: true } as const;
  document.addEventListener('scroll', fn, options);
  return () => document.removeEventListener('scroll', fn, options);
}

/** Scrolls the page by `dy` px. */
export function scrollPageBy(dy: number): void {
  (pageRegion() ?? window).scrollBy(0, dy);
}

/** Scrolls the page to `top` px. */
export function scrollPageTo(top: number): void {
  (pageRegion() ?? window).scrollTo(0, top);
}

/** How far below the top of what the page scrolls an element starts (px). */
export function pageOffsetOf(el: Element): number {
  const top = el.getBoundingClientRect().top;
  const region = pageRegion();
  return region
    ? top - region.getBoundingClientRect().top + region.scrollTop
    : top + window.scrollY;
}

/** The box whose size changes as the page's content does: the region's page, or the body. */
export function pageContent(): Element {
  return pageRegion()?.querySelector('#main') ?? document.body;
}

/** What a reader does by which the page's place is theirs again. */
const READERS_ACTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Keeps what a link led to in its place while the page around it still loads: `place` scrolls it
 * there, now and each time the page's content changes height (a block above it that came late
 * pushes it out of view), until the reader does anything, a scroll included. Returns what ends it.
 */
export function holdPlace(place: () => void): () => void {
  place();
  let at = pageScroll();
  const observer = new ResizeObserver(() => {
    if (pageScroll().height === at.height) return;
    place();
    at = pageScroll();
  });
  // A scroll while the height stayed is the reader's (the scroll bar), not the content's.
  const unwatch = onPageScroll(() => {
    const now = pageScroll();
    if (now.height === at.height && Math.abs(now.top - at.top) > 1) end();
  });
  const options = { capture: true, passive: true } as const;
  function end() {
    observer.disconnect();
    unwatch();
    for (const act of READERS_ACTS) window.removeEventListener(act, end, options);
  }
  for (const act of READERS_ACTS) window.addEventListener(act, end, options);
  observer.observe(pageContent());
  return end;
}

/** How long after the last scroll event the page counts as still (ms), as TanStack Virtual's. */
const STILL_MS = 150;

/**
 * What a window virtualizer (TanStack Virtual's `useWindowVirtualizer`) adds so that on a phone it
 * follows the page's region rather than the window, which never scrolls there. Read once, when the
 * virtualizer mounts.
 */
export function pageVirtualizer<T extends Element>(): Pick<
  VirtualizerOptions<Window, T>,
  'initialOffset' | 'observeElementRect' | 'observeElementOffset' | 'scrollToFn'
> {
  return {
    initialOffset: () => pageScroll().top,
    observeElementRect: (instance, cb) => {
      const region = pageRegion();
      if (!region) return observeWindowRect(instance, cb);
      const read = () => cb({ width: region.clientWidth, height: region.clientHeight });
      read();
      const observer = new ResizeObserver(read);
      observer.observe(region);
      return () => observer.disconnect();
    },
    observeElementOffset: (instance, cb) => {
      const region = pageRegion();
      if (!region) return observeWindowOffset(instance, cb);
      let still = 0;
      const scrolled = () => {
        cb(region.scrollTop, true);
        window.clearTimeout(still);
        still = window.setTimeout(() => cb(region.scrollTop, false), STILL_MS);
      };
      cb(region.scrollTop, false);
      region.addEventListener('scroll', scrolled, { passive: true });
      return () => {
        window.clearTimeout(still);
        region.removeEventListener('scroll', scrolled);
      };
    },
    scrollToFn: (offset, options, instance) => {
      const region = pageRegion();
      if (!region) return windowScroll(offset, options, instance);
      region.scrollTo({ top: offset + (options.adjustments ?? 0), behavior: options.behavior });
    },
  };
}
