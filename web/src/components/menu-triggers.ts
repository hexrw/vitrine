// Every way a row's menu is asked for (docs/web.md, "Where an action lives"): a right-click (at
// the pointer), the menu key or Shift+F10 (under the row), a long press on a touch screen (at the
// finger), all three as the stock context menu, and the row's "more" button (under it), as the
// stock dropdown menu. Light on purpose: the board's cards carry it
// on their first paint, while the menu itself (row-menu.tsx) loads when first opened.
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  TouchEvent as ReactTouchEvent,
} from 'react';
import { opensMenu } from '@/lib/menu-keys';

/** Where the menu opens: a box (a row, a button) or a point (the pointer, a finger). */
export interface Anchor {
  left: number;
  top: number;
  width: number;
  height: number;
  align: 'start' | 'end';
}

/** At a point (the pointer, a finger), or under an element: a row (its start), a button (its end). */
export type MenuPlace = { x: number; y: number } | 'row' | 'button';

export interface MenuOpening {
  /**
   * context: the stock context menu, at a point (the pointer, a finger, under a row for a key);
   * button: the stock dropdown menu, under the row's "more" button.
   */
  kind: 'context' | 'button';
  anchor: Anchor;
  /** What had the focus, or was pressed: the focus goes back there when the menu closes. */
  from: HTMLElement | null;
}

export interface RowMenuTriggers {
  onContextMenu(event: ReactMouseEvent<HTMLElement>): void;
  onKeyDown(event: ReactKeyboardEvent<HTMLElement>): void;
  onPointerDown(event: ReactPointerEvent<HTMLElement>): void;
  onPointerMove(event: ReactPointerEvent<HTMLElement>): void;
  onPointerUp(): void;
  onPointerCancel(): void;
  onTouchEnd(event: ReactTouchEvent<HTMLElement>): void;
  onClickCapture(event: ReactMouseEvent<HTMLElement>): void;
}

/**
 * Where the focus goes back to when the menu closes: what has it inside the row now, else the
 * row's own link or control (`data-row-focus`), else its first link or button.
 */
function focusOf(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null;
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && el.contains(active)) {
    return active;
  }
  if (el.matches('a[href], button, [tabindex]')) return el;
  return (
    el.querySelector<HTMLElement>('[data-row-focus]') ??
    el.querySelector<HTMLElement>(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )
  );
}

/** Where a menu opened on `el` at `place` stands, and where the focus goes back. */
export function openingOf(el: HTMLElement | null, place: MenuPlace): MenuOpening {
  const box = el?.getBoundingClientRect();
  const from = focusOf(el);
  if (place === 'button' && box) {
    return {
      kind: 'button',
      anchor: { left: box.left, top: box.top, width: box.width, height: box.height, align: 'end' },
      from,
    };
  }
  // A key opens it under the row's start, as a desktop's menu key does.
  const point =
    typeof place === 'object'
      ? place
      : box
        ? { x: box.left + 12, y: box.bottom - 2 }
        : { x: window.innerWidth / 2, y: window.innerHeight / 3 };
  return {
    kind: 'context',
    anchor: { left: point.x, top: point.y, width: 0, height: 0, align: 'start' },
    from,
  };
}

/** How long a finger rests before the menu opens, and how far it may wander meanwhile. */
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 10;

// One finger at a time: the press under way, whether the click its lift makes is to be swallowed,
// and until when a contextmenu that is not a mouse's right button is the echo of a long press or
// of a key that already opened the menu (browsers may fire one for either).
let press: { timer: number; x: number; y: number } | null = null;
let swallow = false;
let echoUntil = 0;

function cancelPress() {
  if (press) window.clearTimeout(press.timer);
  press = null;
}

/** The handlers a row takes so every way of asking calls `open`. */
export function menuTriggers(open: (el: HTMLElement, place: MenuPlace) => void): RowMenuTriggers {
  return {
    onContextMenu: (event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      cancelPress();
      if (event.button !== 2 && Date.now() < echoUntil) return;
      // The menu key and Shift+F10 fire contextmenu with no pointer: open under the row.
      const keyboard = event.clientX === 0 && event.clientY === 0;
      open(event.currentTarget, keyboard ? 'row' : { x: event.clientX, y: event.clientY });
    },
    onKeyDown: (event) => {
      if (event.defaultPrevented || !opensMenu(event)) return;
      event.preventDefault();
      event.stopPropagation();
      echoUntil = Date.now() + 300;
      open(event.currentTarget, 'row');
    },
    onPointerDown: (event) => {
      // A new press: whatever the last long press left to swallow is gone.
      swallow = false;
      if (event.pointerType !== 'touch') return;
      cancelPress();
      const el = event.currentTarget;
      const { clientX: x, clientY: y } = event;
      press = {
        x,
        y,
        timer: window.setTimeout(() => {
          press = null;
          swallow = true;
          echoUntil = Date.now() + 800;
          open(el, { x, y });
        }, LONG_PRESS_MS),
      };
    },
    onPointerMove: (event) => {
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_SLOP) {
        cancelPress();
      }
    },
    onPointerUp: cancelPress,
    onPointerCancel: cancelPress,
    onTouchEnd: (event) => {
      // The finger that opened the menu lifts: no mouse events and no click follow, so the row
      // neither opens nor takes the focus from the menu.
      if (!swallow) return;
      swallow = false;
      event.preventDefault();
    },
    onClickCapture: (event) => {
      if (!swallow) return;
      swallow = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
