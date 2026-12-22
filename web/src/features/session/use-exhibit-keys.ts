import { useNavigate } from '@tanstack/react-router';
import { scrollPageBy } from '@/hooks/page-scroll';
import { revealDelta } from '@/lib/spatial';
import { lastBoardSearch } from '../board/last-search';
import { useShortcuts } from '../shortcuts/registry';

const main = () => document.getElementById('main');

/** Exhibits in reading order (tiles in open strips, figures in open grids), leaving out hidden ones. */
function exhibits(): HTMLElement[] {
  const root = main();
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>('figure[data-item]')].filter(
    (el) => !el.closest('[hidden]'),
  );
}

/** Where the window's free area starts: under the sticky top bar. */
function chromeBottom(): number {
  let bottom = 0;
  for (const el of document.querySelectorAll<HTMLElement>('header')) {
    const position = getComputedStyle(el).position;
    const rect = el.getBoundingClientRect();
    if ((position === 'sticky' || position === 'fixed') && rect.width > window.innerWidth / 2) {
      bottom = Math.max(bottom, rect.bottom);
    }
  }
  return bottom;
}

const view = () => ({ top: chromeBottom() + 12, bottom: window.innerHeight - 12 });

const focusedExhibit = (): HTMLElement | null => {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active.closest<HTMLElement>('figure[data-item]') : null;
};

/** Focuses an exhibit (its picture's button when it has one) and shows all of it that fits. */
function focusExhibit(figure: HTMLElement) {
  const target =
    figure.querySelector<HTMLElement>('button[data-shot], [data-tile] > a, [data-tile] > button') ??
    figure;
  target.focus({ preventScroll: true });
  figure.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const delta = revealDelta(figure.getBoundingClientRect(), view());
  if (delta !== 0) scrollPageBy(delta);
}

function stepExhibit(by: 1 | -1) {
  const list = exhibits();
  if (list.length === 0) return;
  const current = focusedExhibit();
  const at = current ? list.indexOf(current) : -1;
  if (at >= 0) {
    const next = list[at + by];
    if (next) focusExhibit(next);
    return;
  }
  const active = document.activeElement;
  const root = main();
  if (active && root && active !== root && root.contains(active)) {
    // From a row's header or a control: the next exhibit after it, or the last before it.
    const after = (el: HTMLElement) =>
      Boolean(active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const next = by > 0 ? list.find(after) : list.findLast((el) => !after(el));
    if (next) focusExhibit(next);
    return;
  }
  // Nothing focused yet: start at the exhibit at the top of the window.
  const top = chromeBottom();
  const start = list.find((el) => el.getBoundingClientRect().bottom > top) ?? list[0];
  if (start) focusExhibit(start);
}

const triggers = () => [...(main()?.querySelectorAll<HTMLElement>('[data-row-trigger]') ?? [])];

/** The row the focus is in, or null. */
function currentRow(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active.closest<HTMLElement>('[data-row]') : null;
}

function focusTrigger(trigger: HTMLElement) {
  trigger.focus({ preventScroll: true });
  const row = trigger.closest<HTMLElement>('[data-row]') ?? trigger;
  // Show the header, and as much of an open row as fits.
  const box = row.getBoundingClientRect();
  const header = trigger.getBoundingClientRect();
  const delta = revealDelta(
    {
      top: box.top,
      bottom: Math.max(header.bottom, Math.min(box.bottom, box.top + window.innerHeight * 0.6)),
    },
    view(),
  );
  if (delta !== 0) scrollPageBy(delta);
}

function stepRow(by: 1 | -1) {
  const list = triggers();
  // A page without rows (a ticket's page) steps through its exhibits instead.
  if (list.length === 0) {
    stepExhibit(by);
    return;
  }
  const row = currentRow();
  const at = row ? list.findIndex((t) => row.contains(t)) : -1;
  if (at >= 0) {
    const next = list[at + by];
    if (next) focusTrigger(next);
    return;
  }
  // From the overview or nothing: the first row below the top of the window, or the last above it.
  const top = chromeBottom();
  const start =
    by > 0
      ? (list.find((t) => t.getBoundingClientRect().top >= top) ?? list[list.length - 1])
      : (list.findLast((t) => t.getBoundingClientRect().bottom <= window.innerHeight) ?? list[0]);
  if (start) focusTrigger(start);
}

/**
 * Runs an action that may take away the element with focus (a strip becoming a grid, a row
 * closing) and keeps the focus where the reader was: on the same exhibit in its new place,
 * else on the control that had it, else on the header of the row it was in.
 */
function keepingFocus(action: () => void): void {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const row = active?.closest<HTMLElement>('[data-row]') ?? null;
  const item = active?.closest<HTMLElement>('figure[data-item]')?.dataset.item ?? null;
  action();
  requestAnimationFrame(() => {
    const now = document.activeElement;
    if (active?.isConnected && !active.closest('[hidden]') && now === active) return;
    if (now && now !== document.body && now !== main() && active?.isConnected) return;
    const same = item && row ? row.querySelector<HTMLElement>(`figure[data-item="${item}"]`) : null;
    if (same && !same.closest('[hidden]') && same.offsetParent !== null) {
      focusExhibit(same);
      return;
    }
    if (active?.isConnected && active.offsetParent !== null) {
      active.focus({ preventScroll: true });
      return;
    }
    row?.querySelector<HTMLElement>('[data-row-trigger]')?.focus({ preventScroll: true });
  });
}

/** Clicks a control of the row the focus is in, keeping the focus where it was. */
function inRow(selector: string): boolean {
  const control = currentRow()?.querySelector<HTMLElement>(selector);
  if (!control) return false;
  keepingFocus(() => control.click());
  return true;
}

/** Enter on a focused video in the grid plays it and hands the keys to its player. */
function openFocused(): boolean {
  const figure = focusedExhibit();
  if (!figure || document.activeElement !== figure) return false;
  if (figure.dataset.kind !== 'video') return false;
  const player = figure.querySelector<HTMLElement>('[data-player]');
  if (!player) return false;
  player.focus();
  figure
    .querySelector('video')
    ?.play()
    .catch(() => {
      // Playback can be refused; the player shows the poster and its play button.
    });
  return true;
}

function editFocused(): boolean {
  const trigger = focusedExhibit()?.querySelector<HTMLElement>('[data-edit-trigger]');
  trigger?.click();
  return trigger !== undefined && trigger !== null;
}

function click(selector: string): boolean {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return false;
  keepingFocus(() => el.click());
  return true;
}

/**
 * The session page's keys: j/k (or ] and [) between rows, o opens or closes
 * one, x opens or closes them all, v switches a row between strip and grid,
 * h/l step through the exhibits of the open rows, Enter, e, p, r and u.
 */
export function useExhibitKeys(): void {
  const navigate = useNavigate();
  useShortcuts('session', {
    'session.nextRow': () => stepRow(1),
    'session.prevRow': () => stepRow(-1),
    'session.toggleRow': () => {
      // From inside an open row the focus goes to its header first, which stays when it closes.
      const trigger = currentRow()?.querySelector<HTMLElement>('[data-row-trigger]');
      if (!trigger) return false;
      trigger.focus({ preventScroll: true });
      trigger.click();
    },
    'session.expandAll': () => click('[data-expand-all]'),
    'session.view': () => inRow('[data-view-toggle]'),
    'session.nextItem': () => stepExhibit(1),
    'session.prevItem': () => stepExhibit(-1),
    'session.open': openFocused,
    'session.edit': editFocused,
    'session.pin': () => click('[data-pin-session]'),
    'session.rename': () => click('[data-rename-session]'),
    // The bar's Chat or Terminal, whichever names T (the one this browser showed last).
    'session.chat': () => click('[data-pane-switch] [aria-keyshortcuts="t"]'),
    'session.back': () => void navigate({ to: '/everything', search: lastBoardSearch() }),
  });
}
