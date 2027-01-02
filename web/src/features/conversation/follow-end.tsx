// Following the end of a conversation (docs/chat.md): at the end, the end stays in view while the
// conversation grows; scrolled up, the row being read stays where it is, whatever changes above it
// (rows drawn above, a row drawn at its real height, a status line), and "Jump to the end" shows.
// The browser's own scroll anchoring is off in a session's chat (`overflow-anchor: none`) and off
// at the very top anyway, so the page does this itself. The box that scrolls is an element (a
// session's chat) or the page itself (the Master page).
import { ArrowDown } from 'lucide-react';
import {
  type MouseEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import { pageRegion } from '@/hooks/page-scroll';
import { CHAT } from '@/lib/glossary-chat';
import { cn } from '@/lib/utils';

export interface Reading {
  row: Element;
  /** How far below the view's top the row starts. */
  top: number;
  /** The view's scroll position then. */
  scrollTop: number;
}

/** Closer to the end than this is at the end. */
const AT_END_PX = 48;
/** What takes a click in a conversation. */
const PRESSABLE = 'button, a[href], summary, [role="button"]';
/** How long after the press ended its click may still come (a finger's is a task of its own). */
const CLICK_MS = 80;

// The page: the document, or on a phone the page's region (hooks/page-scroll.ts), which is a box.
const areaOf = (box: HTMLElement | null, page: boolean): HTMLElement | null =>
  page ? (pageRegion() ?? (document.scrollingElement as HTMLElement | null)) : box;

const viewOf = (area: HTMLElement, page: boolean): { top: number; bottom: number } =>
  page && area === document.scrollingElement
    ? { top: 0, bottom: window.innerHeight }
    : area.getBoundingClientRect();

/** Where an element stands in the view now. */
const placeOf = (row: Element, area: HTMLElement, page: boolean): Reading => ({
  row,
  top: row.getBoundingClientRect().top - viewOf(area, page).top,
  scrollTop: area.scrollTop,
});

/**
 * The row being read: the first that starts inside the view, or the one cut by its top when that
 * one fills the view. Not a row cut by the top that ends inside it: such a row may never have been
 * drawn (rows just drawn above), and drawing it changes its height.
 */
function rowAtTop(area: HTMLElement, page: boolean, list: HTMLElement | null): Reading | null {
  const rows = list?.children;
  if (!rows || rows.length === 0) return null;
  const view = viewOf(area, page);
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((rows[mid]?.getBoundingClientRect().bottom ?? 0) > view.top) high = mid;
    else low = mid + 1;
  }
  const cut = rows[low];
  const next = rows[low + 1];
  const row =
    cut && cut.getBoundingClientRect().top < view.top && next
      ? next.getBoundingClientRect().top < view.bottom
        ? next
        : cut
      : cut;
  return row ? placeOf(row, area, page) : null;
}

export function useFollowEnd({
  box,
  list,
  page = false,
  onJump,
}: {
  /** The element that scrolls; left out with `page`. */
  box?: RefObject<HTMLElement | null>;
  /** The list of rows; its parent is the content watched for growing. */
  list: RefObject<HTMLElement | null>;
  /** The page itself scrolls. */
  page?: boolean;
  /** Also done on Jump to the end (a window of rows starts again at the end). */
  onJump?: () => void;
}) {
  const atEnd = useRef(true);
  // The row being read while the view does not follow the end, and how far below the top it is.
  const reading = useRef<Reading | null>(null);
  // Where the view last put itself to show the end, and how tall it was.
  const followed = useRef<{ top: number; tall: number } | null>(null);
  // The button or link held down now. It stays under the pointer whatever comes below it: moved
  // between the press and the release, the click would go to neither of the two places.
  const pressed = useRef<Reading | null>(null);
  const [showJump, setShowJump] = useState(false);
  const jumpShown = useRef(false);
  const jumpable = (on: boolean) => {
    if (jumpShown.current === on) return;
    jumpShown.current = on;
    setShowJump(on);
  };
  const area = () => areaOf(box?.current ?? null, page);
  const toEnd = (at: HTMLElement) => {
    at.scrollTop = at.scrollHeight;
    followed.current = { top: at.scrollTop, tall: at.clientHeight };
  };

  const hold = () => {
    const at = area();
    if (!at) return;
    const held = pressed.current;
    if (held?.row.isConnected && Math.abs(at.scrollTop - held.scrollTop) < 1) {
      const moved = held.row.getBoundingClientRect().top - viewOf(at, page).top - held.top;
      if (Math.abs(moved) < 1) return;
      at.scrollTop += moved;
      pressed.current = { ...held, scrollTop: at.scrollTop };
      if (atEnd.current) followed.current = { top: at.scrollTop, tall: at.clientHeight };
      return;
    }
    if (atEnd.current) {
      toEnd(at);
      return;
    }
    const was = reading.current;
    // Scrolled since (its event not handled yet): what is read now is another row.
    if (!was?.row.isConnected || Math.abs(at.scrollTop - was.scrollTop) >= 1) {
      reading.current = rowAtTop(at, page, list.current);
      return;
    }
    const moved = was.row.getBoundingClientRect().top - viewOf(at, page).top - was.top;
    if (Math.abs(moved) >= 1) {
      at.scrollTop += moved;
      reading.current = { ...was, scrollTop: at.scrollTop };
    }
    // What came below (a block opened, a new row) leaves the end out of view.
    jumpable(at.scrollHeight - at.scrollTop - at.clientHeight >= AT_END_PX);
  };
  const holdRef = useRef(hold);
  holdRef.current = hold;
  useLayoutEffect(() => hold());

  const onScroll = () => {
    const at = area();
    if (!at) return;
    // The view's own move to the end, told of after more came below it: the end is still followed.
    if (atEnd.current && Math.abs(at.scrollTop - (followed.current?.top ?? -1)) < 1) return;
    // The view became taller or lower and the browser moved the end with it, as on a phone where the
    // page's bar goes while one writes: nothing the person did.
    if (atEnd.current && followed.current && followed.current.tall !== at.clientHeight) {
      hold();
      return;
    }
    // The view's own move to hold the row being read (above): nothing the person did.
    const was = reading.current;
    if (was?.row.isConnected && Math.abs(at.scrollTop - was.scrollTop) < 1) return;
    const end = at.scrollHeight - at.scrollTop - at.clientHeight < AT_END_PX;
    atEnd.current = end;
    jumpable(!end);
    reading.current = end ? null : rowAtTop(at, page, list.current);
  };
  const scrollRef = useRef(onScroll);
  scrollRef.current = onScroll;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the box and the list are refs, read once drawn
  useEffect(() => {
    // Content that grows or shrinks after drawing (Markdown, images, a diff, rows drawn at last).
    const content = list.current?.parentElement;
    const resized = new ResizeObserver(() => holdRef.current());
    if (content) resized.observe(content);
    // The view itself, which gets lower as the message box under it grows with what is written.
    if (!page && box?.current) resized.observe(box.current);
    const target: HTMLElement | Window | null = page
      ? (pageRegion() ?? window)
      : (box?.current ?? null);
    const scrolled = () => scrollRef.current();
    target?.addEventListener('scroll', scrolled, { passive: true });
    // A text in the message box replaced whole (pasted over, undone) leaves the box empty for an
    // instant, and the browser moves the end of the view with it. Put back before that move is told
    // of, which would read as the person's own.
    const writing = page ? null : (box?.current?.parentElement ?? null);
    const written = () => {
      if (atEnd.current) holdRef.current();
    };
    writing?.addEventListener('input', written);
    let ending: number | undefined;
    const press = (event: PointerEvent) => {
      const on = event.target instanceof Element ? event.target.closest(PRESSABLE) : null;
      const at = areaOf(box?.current ?? null, page);
      if (!on || !at || !list.current?.contains(on)) return;
      window.clearTimeout(ending);
      pressed.current = placeOf(on, at, page);
    };
    // Its click, if it is one, comes after this and is handled first (onClickCapture).
    const release = () => {
      if (!pressed.current) return;
      window.clearTimeout(ending);
      ending = window.setTimeout(() => {
        pressed.current = null;
        holdRef.current();
      }, CLICK_MS);
    };
    content?.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      resized.disconnect();
      target?.removeEventListener('scroll', scrolled);
      writing?.removeEventListener('input', written);
      window.clearTimeout(ending);
      content?.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, [page]);

  /** The row clicked stays where it is, also at the end (where following would push it up). */
  const holdRow = (row: Element) => {
    const at = area();
    if (!at) return;
    atEnd.current = false;
    pressed.current = null;
    reading.current = placeOf(row, at, page);
  };

  // A step opened or closed, or an output shown whole (anything that says it expands).
  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest('button[aria-expanded]');
    if (button && list.current?.contains(button)) holdRow(button);
  };

  const jump = () => {
    atEnd.current = true;
    jumpable(false);
    onJump?.();
    const at = area();
    if (at) toEnd(at);
  };

  return { atEnd, reading, showJump, jump, onClickCapture };
}

export function JumpToEnd({ onJump, className }: { onJump: () => void; className?: string }) {
  return (
    <Button
      variant="secondary"
      size="icon"
      aria-label={CHAT.jumpToEnd}
      title={CHAT.jumpToEnd}
      onClick={onJump}
      className={cn('size-9 bg-popover shadow-md', className)}
    >
      <ArrowDown aria-hidden="true" />
    </Button>
  );
}
