// What waits on the owner in a session's chat, on a phone (docs/web.md, "On a phone"): a sheet over
// the conversation with the card that waits, and one line above the message box while it is put
// away. It takes any card as it is (`cards`) and knows nothing of what a card asks; a card's
// title stands in the sheet's head beside Later, its CardActions in the footer
// (features/conversation/card-frame.tsx). When it opens by
// itself, what is remembered and the words are lib/card-sheet.ts's. Not modal: the conversation
// above it still scrolls. Putting it away never answers anything.
import { ChevronLeft, ChevronRight, ChevronUp, MessageCircleQuestion } from 'lucide-react';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { CardFooter, CardHead } from '@/features/conversation/card-frame';
import { useKeyboardInset, useVisibleHeight } from '@/hooks/use-visible-page';
import {
  dragEnd,
  dragMove,
  dragStart,
  fieldShift,
  lineWhat,
  NO_SHEET,
  SETTLE_MS,
  SHEET_TIGHT,
  type SheetDrag,
  type SheetState,
  sheetAfter,
  sheetMax,
  sheetOpen,
  sheetRoom,
  type Waits,
  whenWords,
} from '@/lib/card-sheet';
import { CARD_SHEET } from '@/lib/glossary-chat';
import { cn } from '@/lib/utils';

export interface WaitingCard extends Waits {
  card: ReactNode;
}

/** How the owner left each session's requests, for as long as the page lives. */
const MEMORY = new Map<string, SheetState>();

const FIELD = 'textarea, input, [contenteditable="true"]';

/** The owner is at something a sheet rising by itself would cover: a field, a menu, a dialog. */
function busyNow(): boolean {
  const active = document.activeElement;
  if (active?.matches(FIELD) && !active.closest('[data-card-sheet]')) return true;
  return (
    document.querySelector(
      ':is([role="dialog"], [role="alertdialog"], [role="menu"])[data-state="open"]:not([data-card-sheet])',
    ) !== null
  );
}

/** Whether something between a touched element and the sheet is scrolled down. */
function scrolledUnder(target: Element, sheet: Element): boolean {
  for (let el: Element | null = target; el && el !== sheet; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
  }
  return false;
}

/** The time, again and again: twice a second while a countdown runs, else often enough for the age. */
function useClock(fast: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), fast ? 500 : 15_000);
    return () => window.clearInterval(timer);
  }, [fast]);
  return now;
}

/** One card: its material scrolls, its actions stay under it. Kept while another shows, with what was written. */
function CardPane({
  card,
  shown,
  head,
}: {
  card: WaitingCard;
  shown: boolean;
  /** Where the sheet's head takes the title of the card it shows. */
  head: HTMLElement | null;
}) {
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  return (
    <div data-card-pane="" hidden={!shown} className="flex min-h-0 flex-initial flex-col">
      <div
        data-card-scroll=""
        className="min-h-0 flex-initial overflow-y-auto overflow-x-hidden overscroll-contain px-4 pt-1 pb-3"
      >
        {footer && (
          <CardHead value={shown ? head : null}>
            <CardFooter value={footer}>{card.card}</CardFooter>
          </CardHead>
        )}
      </div>
      <div
        ref={setFooter}
        data-card-scroll=""
        data-card-footer=""
        className="grid shrink-0 gap-2 overflow-y-auto overscroll-contain border-t px-4 pt-3 empty:hidden"
      />
    </div>
  );
}

export function CardSheet({
  sessionId,
  cards,
  active,
}: {
  /** Whose requests they are: how each was left is remembered by it. */
  sessionId: string;
  /** What waits, in order. */
  cards: readonly WaitingCard[];
  /** The chat is the view shown. */
  active: boolean;
}) {
  const [state, setState] = useState<SheetState>(() => MEMORY.get(sessionId) ?? NO_SHEET);
  useEffect(() => {
    MEMORY.set(sessionId, state);
  }, [sessionId, state]);
  const waiting = cards.map((c) => c.id).join('\n');
  useLayoutEffect(() => {
    if (!active) return;
    const ids = waiting === '' ? [] : waiting.split('\n');
    setState((now) => sheetAfter(now, { t: 'cards', ids, busy: busyNow() }));
  }, [waiting, active]);

  const open = active && cards.length > 0 && sheetOpen(state);
  // The last card stays drawn while the sheet slides away.
  const last = useRef(cards);
  if (cards.length > 0) last.current = cards;
  const drawn = last.current;
  const at = Math.max(
    0,
    drawn.findIndex((c) => c.id === state.shown),
  );
  const current = drawn[at];
  const now = useClock(cards.some((c) => Boolean(c.ends)));
  const [head, setHead] = useState<HTMLElement | null>(null);
  const when = current ? whenWords(current, now) : null;

  // Which card has stood long enough to take a press (SETTLE_MS); none while the sheet is away.
  const standing = open ? state.shown : null;
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    if (standing === null) {
      setSettled(null);
      return;
    }
    const timer = window.setTimeout(() => setSettled(standing), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [standing]);

  // Told of while this page watched, not before it opened.
  const toldBefore = useRef(state.told);
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  const line = useRef<HTMLButtonElement>(null);
  const covered = useKeyboardInset();
  const visible = useVisibleHeight();
  const max = sheetMax(visible);

  const putAway = () => setState((s) => sheetAfter(s, { t: 'away' }));
  const go = (to: number) => {
    const id = drawn[to]?.id;
    if (id) setState((s) => sheetAfter(s, { t: 'go', id }));
  };

  // The bottom bar gives way and the conversation is dimmed (app.css) while the sheet is up.
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-card-open', open);
    return () => document.documentElement.removeAttribute('data-card-open');
  }, [open]);

  // The focus follows: into the sheet as it opens (on no field, so no keyboard comes up), and out
  // of it onto the line as it goes, which takes the keyboard down.
  useEffect(() => {
    if (!sheet) return;
    const inside = sheet.contains(document.activeElement);
    if (open && !inside) sheet.focus({ preventScroll: true });
    if (!open && inside) line.current?.focus({ preventScroll: true });
  }, [open, sheet]);

  // Room at the conversation's end for what the sheet covers of it: its last lines, which the
  // question is mostly about, are read above the sheet.
  useLayoutEffect(() => {
    const view = line.current?.closest<HTMLElement>('[data-chat-view]');
    if (!open || !sheet || !view) return;
    const measure = () => {
      const box = view.querySelector('[data-code-root]')?.getBoundingClientRect();
      const top = document.documentElement.clientHeight - covered - sheet.offsetHeight;
      if (box) view.style.setProperty('--card-room', `${sheetRoom(top, box.bottom)}px`);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(sheet);
    measure();
    return () => {
      watch.disconnect();
      view.style.removeProperty('--card-room');
    };
  }, [open, sheet, covered]);

  // A tap on the conversation puts the sheet away, and does nothing else.
  useEffect(() => {
    if (!open) return;
    const tap = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-chat-view]')) return;
      event.preventDefault();
      event.stopPropagation();
      setState((s) => sheetAfter(s, { t: 'away' }));
    };
    document.addEventListener('click', tap, true);
    return () => document.removeEventListener('click', tap, true);
  }, [open]);

  // A swipe down anywhere on the sheet that is not a scroll. Listened to here and not through
  // React, whose touch listeners are passive and could not keep the browser from scrolling.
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
      const away = drag !== null && dragEnd(drag, event.timeStamp, sheet.offsetHeight) === 'away';
      drag = null;
      // Drawn as put away first, so it goes on from where the finger left it.
      if (away) flushSync(() => setState((s) => sheetAfter(s, { t: 'away' })));
      rest();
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
    };
  }, [open, sheet]);

  // The field being written in stays in view: as it takes the focus, and as the keyboard comes up.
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
  }, [open, sheet, max, covered]);

  const many = drawn.length > 1;
  return (
    <>
      {cards.length > 0 && (
        <div className={cn('relative grid', open && 'invisible')}>
          {/* Said once as it comes, without the countdown, which would be read out every second. */}
          <span role="status" className="sr-only">
            {lineWhat(cards, state.shown)}
          </span>
          <Button
            // Drawn anew for each request only the line told of, so it pulses once.
            key={state.told}
            ref={line}
            variant="ghost"
            data-card-line=""
            data-told={state.told > toldBefore.current ? '' : undefined}
            title={CARD_SHEET.open}
            className="h-11 w-full justify-start gap-2 rounded-xl bg-waiting-wash px-3.5 text-sm text-waiting-ink hover:bg-waiting-wash hover:text-waiting-ink"
            // The message box keeps the focus until the click: losing it brings the bar back, which
            // moves the line from under the finger, and the tap would open nothing.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setState((s) => sheetAfter(s, { t: 'open' }))}
          >
            <MessageCircleQuestion aria-hidden="true" className="size-4" />
            <span className="min-w-0 truncate">{lineWhat(cards, state.shown)}</span>
            {when && <span className="shrink-0 font-normal tabular-nums">· {when}</span>}
            <ChevronUp aria-hidden="true" className="ml-auto size-4" />
          </Button>
        </div>
      )}
      {/* Open for as long as something waits: put away it is only moved out of view, so what was
          chosen and written in a card is still there. */}
      <Sheet
        modal={false}
        open={cards.length > 0}
        onOpenChange={(next) => {
          if (!next && open) putAway();
        }}
      >
        <SheetContent
          ref={setSheet}
          side="bottom"
          showCloseButton={false}
          data-card-sheet={open ? 'open' : 'away'}
          data-tight={visible < SHEET_TIGHT ? '' : undefined}
          data-settling={standing !== null && settled !== standing ? '' : undefined}
          aria-describedby={undefined}
          style={
            {
              '--card-sheet-max': `${max}px`,
              '--card-sheet-bottom': `${covered}px`,
            } as CSSProperties
          }
          className="gap-0 rounded-t-2xl outline-none"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          // A tap on the conversation is the page's (above); anything else outside leaves it.
          onInteractOutside={(event) => event.preventDefault()}
        >
          <div data-card-head="" className="shrink-0 touch-none select-none pt-2 pr-2 pl-4">
            <div aria-hidden="true" className="mx-auto h-1 w-9 rounded-full bg-foreground/25" />
            <div className="flex min-h-11 items-center gap-1">
              <SheetTitle className="sr-only">{current?.what}</SheetTitle>
              {many && (
                <div className="-ml-2 flex shrink-0 items-center">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={CARD_SHEET.previous}
                    disabled={at === 0}
                    onClick={() => go(at - 1)}
                  >
                    <ChevronLeft aria-hidden="true" />
                  </Button>
                  <span data-card-nth="" className="px-1 text-sm tabular-nums">
                    {CARD_SHEET.nth(at + 1, drawn.length)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={CARD_SHEET.next}
                    disabled={at === drawn.length - 1}
                    onClick={() => go(at + 1)}
                  >
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div
                  ref={setHead}
                  data-card-title=""
                  className="text-[0.875rem] leading-5 [overflow-wrap:anywhere] empty:hidden"
                />
                <p data-card-when="" className="text-muted-foreground text-xs tabular-nums">
                  {when}
                </p>
              </div>
              <Button variant="ghost" title={CARD_SHEET.laterHint} onClick={putAway}>
                {CARD_SHEET.later}
              </Button>
            </div>
          </div>
          {drawn.map((card, i) => (
            <CardPane key={card.id} card={card} shown={i === at} head={head} />
          ))}
        </SheetContent>
      </Sheet>
    </>
  );
}
