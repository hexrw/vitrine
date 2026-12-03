import { useEffect, useRef } from 'react';
import { type BoardEntry, byStatus, type Grouping, STATUSES } from '@/lib/board';
import {
  type Box,
  type Direction,
  firstInView,
  type Lane,
  locate,
  move,
  type Place,
  revealDelta,
} from '@/lib/spatial';
import { useShortcuts } from '../shortcuts/registry';
import type { Reveal } from './board-columns';
import { takeVisit } from './last-search';

interface LaneDef {
  /** A status column, or "list". */
  id: string;
  keys: string[];
}

/** A session to focus once the board shows it (after regrouping, an undo, or coming back). */
interface Pending {
  session: string;
  grouping: Grouping;
  until: number;
}

const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

const cardOf = (key: string) =>
  document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(key)}"]`);

/** What a card occupies: the card itself, or its whole row in the list. */
const frameOf = (el: HTMLElement) => el.closest<HTMLElement>('tr') ?? el;

/** The part of the window not under the top bar. */
function viewBounds() {
  const bar = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
  return { top: bar + 8, bottom: window.innerHeight - 8 };
}

function readLanes(defs: readonly LaneDef[]): Lane[] {
  return defs.map((def) => {
    const lane = document.querySelector<HTMLElement>(`[data-lane="${def.id}"]`);
    const boxes = new Map<string, Box>();
    for (const el of lane?.querySelectorAll<HTMLElement>('[data-entry]') ?? []) {
      const key = el.dataset.entry;
      if (key) boxes.set(key, toBox(frameOf(el).getBoundingClientRect()));
    }
    const box = lane
      ? toBox(lane.getBoundingClientRect())
      : { left: 0, top: 0, right: 0, bottom: 0 };
    return { box, keys: def.keys, boxes };
  });
}

/** Focuses a card and scrolls just enough to show it, clear of the top bar. */
function focusCard(el: HTMLElement) {
  el.focus({ preventScroll: true });
  const delta = revealDelta(frameOf(el).getBoundingClientRect(), viewBounds());
  if (delta !== 0) window.scrollBy(0, delta);
}

const sessionsOf = (entry: BoardEntry) =>
  entry.kind === 'ticket' ? entry.sessions.map((s) => s.id) : [entry.session.id];

/** Arrows move between cards only from a card or the page itself, never out of a control. */
function arrowsFree(): boolean {
  const el = document.activeElement;
  return (
    !el ||
    el === document.body ||
    el.id === 'main' ||
    (el instanceof HTMLElement && el.closest('[data-entry]') !== null)
  );
}

/**
 * The board's keys: j/k and the arrows move between cards (down a column, on
 * into the next, across to the card at the same height), h hides, g t regroups.
 * Virtual lists render only what is near the view, so a card off screen is
 * scrolled to first and focused once it renders.
 */
export function useBoardKeys({
  entries,
  layout,
  grouping,
  reveal,
  hidesFromView,
  onToggleGroup,
  onHide,
}: {
  entries: readonly BoardEntry[];
  layout: 'board' | 'list';
  grouping: Grouping;
  reveal: Reveal;
  /** Hidden sessions leave the board (the "Hidden too" switch is off). */
  hidesFromView: boolean;
  onToggleGroup: () => void;
  onHide: (entry: BoardEntry) => void;
}): { focusLater: (session: string) => void } {
  const last = useRef<string | null>(null);
  const pending = useRef<Pending | null>(null);

  const columns = byStatus(entries);
  const defs: LaneDef[] =
    layout === 'list'
      ? [{ id: 'list', keys: entries.map((e) => e.key) }]
      : STATUSES.map((status) => ({ id: status, keys: columns[status].map((e) => e.key) }));

  const current = (): string | null => {
    const active = document.activeElement;
    const card = active instanceof HTMLElement ? active.closest<HTMLElement>('[data-entry]') : null;
    const key = card?.dataset.entry ?? last.current;
    return key && defs.some((d) => d.keys.includes(key)) ? key : null;
  };

  const focusPlace = (place: Place) => {
    const def = defs[place.lane];
    const key = def?.keys[place.index];
    if (!def || !key) return;
    last.current = key;
    const el = cardOf(key);
    if (el) {
      focusCard(el);
      return;
    }
    reveal.get(def.id)?.(place.index);
    let tries = 0;
    const retry = () => {
      const found = cardOf(key);
      if (found) focusCard(found);
      else if (++tries < 20) requestAnimationFrame(retry);
    };
    requestAnimationFrame(retry);
  };

  const firstPlace = (): Place | null => {
    const lane = defs.findIndex((d) => d.keys.length > 0);
    return lane >= 0 ? { lane, index: 0 } : null;
  };

  const go = (direction: Direction) => {
    const lanes = readLanes(defs);
    const key = current();
    const from = key ? locate(lanes, key) : null;
    if (!from) {
      const view = viewBounds();
      const start = firstInView(lanes, view.top, view.bottom) ?? firstPlace();
      if (start) focusPlace(start);
      return;
    }
    const el = key ? cardOf(key) : null;
    const to = move(lanes, from, direction, el ? toBox(frameOf(el).getBoundingClientRect()) : null);
    if (to) focusPlace(to);
    else if (el) focusCard(el);
  };

  const arrow = (direction: Direction) => (event: KeyboardEvent) => {
    if (event.key.startsWith('Arrow') && !arrowsFree()) return false;
    go(direction);
  };

  const focusSession = (session: string): boolean => {
    const entry = entries.find((e) => sessionsOf(e).includes(session));
    const place = entry ? locate(readLanes(defs), entry.key) : null;
    if (place) focusPlace(place);
    return place !== null;
  };

  useShortcuts('board', {
    'board.down': arrow('down'),
    'board.up': arrow('up'),
    'board.left': arrow('left'),
    'board.right': arrow('right'),
    'board.group': () => {
      const key = current();
      const entry = entries.find((e) => e.key === key);
      const session = entry ? sessionsOf(entry)[0] : undefined;
      const next: Grouping = grouping === 'tickets' ? 'sessions' : 'tickets';
      pending.current = session ? { session, grouping: next, until: Date.now() + 3000 } : null;
      onToggleGroup();
    },
    'board.hide': (event) => {
      if (event.repeat) return;
      const key = current();
      const entry = entries.find((e) => e.key === key);
      if (!entry || !key) return false;
      // The card is about to leave: hand the focus to its neighbour first.
      if (hidesFromView && !entry.archived) {
        const lanes = readLanes(defs);
        const from = locate(lanes, key);
        const next = from && (move(lanes, from, 'down', null) ?? move(lanes, from, 'up', null));
        if (next) focusPlace(next);
      }
      onHide(entry);
    },
    goBoard: () => {
      window.scrollTo(0, 0);
      const first = firstPlace();
      if (first) focusPlace(first);
    },
  });

  // Coming back from a session: focus its card (without a ring unless the keyboard brought you).
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on arrival
  useEffect(() => {
    const session = takeVisit();
    if (session) pending.current = { session, grouping, until: Date.now() + 3000 };
  }, []);

  useEffect(() => {
    const want = pending.current;
    if (!want || want.grouping !== grouping) return;
    if (Date.now() > want.until) {
      pending.current = null;
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (focusSession(want.session)) pending.current = null;
    });
    return () => cancelAnimationFrame(frame);
  });

  return {
    focusLater: (session) => {
      pending.current = { session, grouping, until: Date.now() + 3000 };
    },
  };
}
