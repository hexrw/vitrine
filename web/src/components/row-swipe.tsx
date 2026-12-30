// A row's swipe to the left on a phone (docs/web.md, "On a phone"; the rules in lib/swipe.ts): its
// one main action as a coloured strip that follows the row's edge, done by the same function its
// menu's entry calls. Around the menu's own handlers (menu-triggers.ts), so the long press, the
// right-click and the "more" button work as before. At a desk it is those handlers and nothing else.
import type { LucideIcon } from 'lucide-react';
import { type ReactNode, type RefCallback, useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { usePhoneLayout } from '@/hooks/use-phone';
import { SWIPE_OPEN, type Swipe, swipeEnd, swipeMove, swipePast, swipeStart } from '@/lib/swipe';
import type { RowMenuTriggers } from './menu-triggers';

export interface RowSwipe {
  /** The action, by its menu's name. */
  label: string;
  icon: LucideIcon;
  /** It has an undo, so the release does it; false: the swipe shows its button, a tap does it. */
  acts: boolean;
  /** A change to the row is on its way: a swipe springs back. */
  busy?: boolean;
  run: () => void;
}

/** rest, under the finger (past: letting go does it), open on its button, going back, or done. */
type Phase = 'rest' | 'moving' | 'past' | 'open' | 'back' | 'gone';

/** The way back, as `[data-swipe]`'s transition in app.css has it, with a little over. */
const BACK_MS = 220;
/** A row still listed this long after its action comes back: the change failed. */
const GONE_MS = 2500;
/** Where a finger means something else: a field's text, the strip's own button. */
const KEEPS = 'input, textarea, select, [contenteditable="true"], [data-swipe-strip]';

function moveTo(el: HTMLElement | null, shift: number) {
  if (el) el.style.transform = shift === 0 ? '' : `translateX(${shift}px)`;
}

/** `row` goes on the row's element, `strip` inside it. */
export function useRowSwipe(
  swipe: RowSwipe | null,
  triggers: RowMenuTriggers,
): {
  row: RowMenuTriggers & { 'data-swipe'?: Phase; ref?: RefCallback<HTMLElement> };
  strip: ReactNode;
} {
  const on = usePhoneLayout() && swipe !== null;
  const [phase, setPhase] = useState<Phase>('rest');
  const el = useRef<HTMLElement | null>(null);
  const live = useRef<{ swipe: Swipe; width: number } | null>(null);

  // While the row follows the finger, its moves are the row's alone. Chromium else takes them for a
  // scroll, though `touch-action` lets nothing scroll that way, and a quick one runs on unseen once
  // the finger has lifted: the next tap, on the toast's Undo, then only ends it and clicks nothing.
  // Not React's onTouchMove, whose listener is passive and can prevent nothing.
  const ref = useCallback((node: HTMLElement | null) => {
    const keep = (event: TouchEvent) => {
      if (live.current?.swipe.step === 'moving' && event.cancelable) event.preventDefault();
    };
    node?.addEventListener('touchmove', keep, { passive: false });
    return () => node?.removeEventListener('touchmove', keep);
  }, []);

  useEffect(() => {
    if (on) return;
    live.current = null;
    moveTo(el.current, 0);
    setPhase('rest');
  }, [on]);

  useEffect(() => {
    if (phase !== 'back' && phase !== 'gone') return;
    const timer = window.setTimeout(
      () => {
        moveTo(el.current, 0);
        setPhase(phase === 'gone' ? 'back' : 'rest');
      },
      phase === 'gone' ? GONE_MS : BACK_MS,
    );
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Open on its button, a touch anywhere else closes it; one on the row itself is its own.
  useEffect(() => {
    if (phase !== 'open') return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && el.current?.contains(event.target)) return;
      moveTo(el.current, 0);
      setPhase('back');
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [phase]);

  if (!on || !swipe) return { row: triggers, strip: null };

  /** The finger lifted, or (`dropped`) the browser took the touch for its scroll. */
  const release = (dropped: boolean) => {
    const held = live.current;
    live.current = null;
    if (!held) return;
    const end = dropped || swipe.busy ? 'back' : swipeEnd(held.swipe, swipe.acts);
    if (end === 'act') {
      moveTo(el.current, -held.width);
      setPhase('gone');
      swipe.run();
    } else if (end === 'open') {
      moveTo(el.current, -SWIPE_OPEN);
      setPhase('open');
    } else if (held.swipe.shift !== 0) {
      moveTo(el.current, 0);
      setPhase('back');
    }
  };

  const Icon = swipe.icon;
  const open = phase === 'open';
  return {
    row: {
      ...triggers,
      ref,
      'data-swipe': phase,
      onPointerDown: (event) => {
        triggers.onPointerDown(event);
        // A second finger is a pinch: the row goes back.
        if (live.current) return release(true);
        if (event.pointerType !== 'touch' || !event.isPrimary || phase === 'gone') return;
        if (event.target instanceof Element && event.target.closest(KEEPS)) return;
        el.current = event.currentTarget;
        live.current = {
          swipe: swipeStart(
            { x: event.clientX, y: event.clientY, at: event.timeStamp },
            open ? -SWIPE_OPEN : 0,
          ),
          width: event.currentTarget.offsetWidth,
        };
      },
      onPointerMove: (event) => {
        triggers.onPointerMove(event);
        const held = live.current;
        if (!held) return;
        held.swipe = swipeMove(
          held.swipe,
          { x: event.clientX, y: event.clientY, at: event.timeStamp },
          { acts: swipe.acts, width: held.width },
        );
        if (held.swipe.step !== 'moving') return;
        moveTo(el.current, held.swipe.shift);
        setPhase(swipePast(held.swipe, swipe.acts) ? 'past' : 'moving');
      },
      onPointerUp: () => {
        triggers.onPointerUp();
        release(false);
      },
      onPointerCancel: () => {
        triggers.onPointerCancel();
        release(true);
      },
    },
    strip: phase !== 'rest' && (
      <div data-swipe-strip="" aria-hidden={open ? undefined : true}>
        {open ? (
          <Button
            size="sm"
            onClick={() => {
              moveTo(el.current, 0);
              setPhase('back');
              swipe.run();
            }}
          >
            <Icon aria-hidden="true" />
            {swipe.label}
          </Button>
        ) : (
          <span>
            <Icon aria-hidden="true" className="size-4" />
            {swipe.label}
          </span>
        )}
      </div>
    ),
  };
}
