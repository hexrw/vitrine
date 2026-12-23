// A list or a bar that is one Tab stop (docs/web.md, "Where an action lives"): Tab enters it at
// its current item (the open session's row, the page in view) and the next Tab leaves it, rather
// than walking every row; the arrows, Home and End move between its items; → and ← reach what a
// row holds beside its item (its "more" button, its drag handle) and come back. Keys a page binds
// itself (j, k, the menu key) are left alone, as is anything that takes text.
import type { FocusEvent, KeyboardEvent } from 'react';
import { listStep } from '@/lib/roving';

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface OneTabStop {
  /** The items the arrows move between (a row's link, a group's heading). */
  items: string;
  /**
   * Where Tab enters, the first of these found: the open row, the page in view, else the first
   * row (not a group's heading).
   */
  current?: string | readonly string[];
  /** Within a row (`row`), what → and ← reach from its item: the "more" button, the handle. */
  across?: { row: string; right?: string; left?: string };
  /** Up and down are the page's own (the board's grid): only Tab is handled. */
  arrows?: boolean;
  /** A bar of buttons: ← and → move between them instead of ↑ and ↓. */
  axis?: 'vertical' | 'horizontal';
  /**
   * A row whose own controls Tab walks before it leaves the list (an Inbox notification opened,
   * a To do item's buttons): Tab moves inside it, and out of the list from its last one.
   */
  keepTab?: string;
  /** A toolbar: Tab comes back to the item that had the focus last, while it still shows. */
  remember?: boolean;
  /** Items take the focus themselves (a chat's messages, tabindex -1), not their first control. */
  itemsTakeFocus?: boolean;
}

const ACROSS: Record<string, string> = { ArrowRight: 'ArrowDown', ArrowLeft: 'ArrowUp' };

const shown = (el: Element): el is HTMLElement =>
  el instanceof HTMLElement && el.getClientRects().length > 0 && !el.closest('[inert]');

/** Tab stops only: not a radio of a group that moves its own focus (tabindex -1). */
const inTabOrder = (el: HTMLElement) => el.tabIndex >= 0;

const typing = (el: HTMLElement) =>
  el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);

// Only a focus that a Tab brought in is moved to the current item: a click, a key of the page
// (j, k) and the focus a closing menu or dialog hands back are left where they land.
let tabAt = 0;
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Tab') tabAt = Date.now();
    },
    true,
  );
}

/** An item takes the focus itself, or gives it to its first control (a To do item's row). */
function focusItem(el: HTMLElement | null | undefined, itself = false): void {
  if (!el) return;
  if (itself || el.matches(TABBABLE)) el.focus();
  else [...el.querySelectorAll(TABBABLE)].find(shown)?.focus();
}

/** The first tabbable after the box, or the last before it (Shift+Tab), outside it. */
function outside(box: HTMLElement, back: boolean): HTMLElement | null {
  const all = [...document.querySelectorAll(TABBABLE)].filter(shown).filter(inTabOrder);
  const after = (el: HTMLElement) =>
    (box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const out = all.filter((el) => !box.contains(el));
  return back ? (out.filter((el) => !after(el)).at(-1) ?? null) : (out.find(after) ?? null);
}

/** Handlers for the box that holds the items; spread them on it. */
export function oneTabStop(options: OneTabStop) {
  const items = (box: HTMLElement) => [...box.querySelectorAll(options.items)].filter(shown);
  const last = new WeakMap<HTMLElement, HTMLElement>();
  return {
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const box = event.currentTarget;
      const target = event.target as HTMLElement;
      // A menu or a dialog opened from the box is drawn elsewhere: its keys are its own.
      if (!box.contains(target)) return;
      if (typing(target)) return;
      // A row being dragged with the keys: its arrows are the drag's.
      if (
        target.getAttribute('aria-pressed') === 'true' &&
        target.closest('[aria-roledescription]')
      )
        return;
      if (event.key === 'Tab') {
        const region = options.keepTab ? target.closest(options.keepTab) : null;
        if (region && box.contains(region)) {
          const inside = [...region.querySelectorAll(TABBABLE)].filter(shown).filter(inTabOrder);
          const at = inside.indexOf(target);
          if (at >= 0 && inside[event.shiftKey ? at - 1 : at + 1]) return;
        }
        const to = outside(box, event.shiftKey);
        if (!to) return;
        event.preventDefault();
        to.focus();
        return;
      }
      const row = options.across ? target.closest<HTMLElement>(options.across.row) : null;
      const list = items(box);
      const itemOf = (el: HTMLElement) =>
        list.find((i) => i === el || i.contains(el)) ??
        (row ? list.find((i) => row.contains(i)) : undefined);
      if (options.across && row && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
        const { right, left } = options.across;
        const onItem = list.some((i) => i === target);
        const toward = event.key === 'ArrowRight' ? right : left;
        const back = event.key === 'ArrowRight' ? left : right;
        const to = onItem
          ? toward
            ? row.querySelector<HTMLElement>(toward)
            : null
          : back && target.matches(back)
            ? (itemOf(target) ?? null)
            : null;
        if (!to || !shown(to)) return;
        event.preventDefault();
        focusItem(to, options.itemsTakeFocus);
        return;
      }
      if (options.arrows === false) return;
      const key =
        options.axis === 'horizontal'
          ? (ACROSS[event.key] ?? (event.key.startsWith('Arrow') ? '' : event.key))
          : event.key;
      const at = list.indexOf(itemOf(target) as HTMLElement);
      const next = listStep(list.length, at, key);
      if (next === null) return;
      event.preventDefault();
      focusItem(list[next], options.itemsTakeFocus);
    },
    // Tab into the box lands on its current item, not on whatever comes first in it.
    onFocusCapture: (event: FocusEvent<HTMLElement>) => {
      const box = event.currentTarget;
      const target = event.target as HTMLElement;
      if (!box.contains(target)) return;
      const from = event.relatedTarget;
      const before = last.get(box);
      if (options.remember) last.set(box, target);
      if (from instanceof Node && box.contains(from)) return;
      if (Date.now() - tabAt > 300 || !(options.current || options.remember)) return;
      const wanted =
        typeof options.current === 'string' ? [options.current] : (options.current ?? []);
      const list = items(box);
      const to =
        (before && list.includes(before) ? before : undefined) ??
        wanted
          .map((selector) => [...box.querySelectorAll(selector)].find(shown))
          .find((el) => el !== undefined) ??
        list[0];
      if (!to || to === target || to.contains(target) || typing(target)) return;
      // Entering backwards from below with Shift+Tab still lands on the current item.
      queueMicrotask(() => focusItem(to, options.itemsTakeFocus));
    },
  };
}
