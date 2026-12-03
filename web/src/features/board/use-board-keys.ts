import { useEffect, useRef } from 'react';
import type { BoardEntry, Grouping } from '@/lib/board';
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

/** A group of cards on screen: the pinned ones, a status column, or the list. */
export interface LaneGroup {
  /** Its data-lane: "pinned", a status, or "list". */
  id: string;
  keys: string[];
}

/**
 * One column of cards for the keyboard. A group shown as a grid of several
 * columns is cut into that many lanes, so up and down go to the card above or
 * below and left and right to the card beside.
 */
interface LaneDef {
  group: string;
  /** Which of the group's grid columns, and how many it has. */
  slot: number;
  slots: number;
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

function laneDefs(groups: readonly LaneGroup[], reveal: Reveal): LaneDef[] {
  return groups.flatMap((group) => {
    const slots = Math.max(1, reveal.get(group.id)?.cols ?? 1);
    return Array.from({ length: slots }, (_, slot) => ({
      group: group.id,
      slot,
      slots,
      keys: group.keys.filter((_, i) => i % slots === slot),
    }));
  });
}

function readLanes(defs: readonly LaneDef[]): Lane[] {
  return defs.map((def) => {
    const el = document.querySelector<HTMLElement>(`[data-lane="${def.group}"]`);
    const boxes = new Map<string, Box>();
    for (const key of def.keys) {
      const card = cardOf(key);
      if (card && el?.contains(card)) boxes.set(key, toBox(frameOf(card).getBoundingClientRect()));
    }
    const whole = el ? toBox(el.getBoundingClientRect()) : { left: 0, top: 0, right: 0, bottom: 0 };
    const width = (whole.right - whole.left) / def.slots;
    const left = whole.left + width * def.slot;
    return { box: { ...whole, left, right: left + width }, keys: def.keys, boxes };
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
 * into the next, across to the card beside), h hides, p pins, g t regroups.
 * Virtual grids render only what is near the view, so a card off screen is
 * scrolled to first and focused once it renders.
 */
export interface BoardKeysOptions {
  entries: readonly BoardEntry[];
  /** The groups of cards on screen, in reading order. */
  groups: readonly LaneGroup[];
  grouping: Grouping;
  reveal: Reveal;
  /** Hidden sessions leave the board (the "Hidden too" switch is off). */
  hidesFromView: boolean;
  onToggleGroup: () => void;
  onHide: (entry: BoardEntry) => void;
  onPin: (entry: BoardEntry) => void;
}

export interface BoardKeysApi {
  /** Focuses the session's card once the board shows it. */
  focusLater: (session: string) => void;
}

export function useBoardKeys({
  entries,
  groups,
  grouping,
  reveal,
  hidesFromView,
  onToggleGroup,
  onHide,
  onPin,
}: BoardKeysOptions): BoardKeysApi {
  const last = useRef<string | null>(null);
  const pending = useRef<Pending | null>(null);

  const defs = () => laneDefs(groups, reveal);

  const current = (): string | null => {
    const active = document.activeElement;
    const card = active instanceof HTMLElement ? active.closest<HTMLElement>('[data-entry]') : null;
    const key = card?.dataset.entry ?? last.current;
    return key && groups.some((g) => g.keys.includes(key)) ? key : null;
  };

  const focusPlace = (lanes: readonly LaneDef[], place: Place) => {
    const def = lanes[place.lane];
    const key = def?.keys[place.index];
    if (!def || !key) return;
    last.current = key;
    const el = cardOf(key);
    if (el) {
      focusCard(el);
      return;
    }
    reveal.get(def.group)?.scrollTo(def.slot + place.index * def.slots);
    let tries = 0;
    const retry = () => {
      const found = cardOf(key);
      if (found) focusCard(found);
      else if (++tries < 20) requestAnimationFrame(retry);
    };
    requestAnimationFrame(retry);
  };

  const firstPlace = (lanes: readonly LaneDef[]): Place | null => {
    const lane = lanes.findIndex((d) => d.keys.length > 0);
    return lane >= 0 ? { lane, index: 0 } : null;
  };

  const go = (direction: Direction) => {
    const lanesNow = defs();
    const lanes = readLanes(lanesNow);
    const key = current();
    const from = key ? locate(lanes, key) : null;
    if (!from) {
      const view = viewBounds();
      const start = firstInView(lanes, view.top, view.bottom) ?? firstPlace(lanesNow);
      if (start) focusPlace(lanesNow, start);
      return;
    }
    const el = key ? cardOf(key) : null;
    const to = move(lanes, from, direction, el ? toBox(frameOf(el).getBoundingClientRect()) : null);
    if (to) focusPlace(lanesNow, to);
    else if (el) focusCard(el);
  };

  const arrow = (direction: Direction) => (event: KeyboardEvent) => {
    if (event.key.startsWith('Arrow') && !arrowsFree()) return false;
    go(direction);
  };

  const focusSession = (session: string): boolean => {
    const entry = entries.find((e) => sessionsOf(e).includes(session));
    const lanesNow = defs();
    const place = entry ? locate(readLanes(lanesNow), entry.key) : null;
    if (place) focusPlace(lanesNow, place);
    return place !== null;
  };

  const focused = () => {
    const key = current();
    return { key, entry: entries.find((e) => e.key === key) };
  };

  useShortcuts('board', {
    'board.down': arrow('down'),
    'board.up': arrow('up'),
    'board.left': arrow('left'),
    'board.right': arrow('right'),
    'board.group': () => {
      const { entry } = focused();
      const session = entry ? sessionsOf(entry)[0] : undefined;
      const next: Grouping = grouping === 'tickets' ? 'sessions' : 'tickets';
      pending.current = session ? { session, grouping: next, until: Date.now() + 3000 } : null;
      onToggleGroup();
    },
    'board.hide': (event) => {
      if (event.repeat) return;
      const { key, entry } = focused();
      if (!entry || !key) return false;
      // The card is about to leave: hand the focus to its neighbour first.
      if (hidesFromView && !entry.archived) {
        const lanesNow = defs();
        const lanes = readLanes(lanesNow);
        const from = locate(lanes, key);
        const next = from && (move(lanes, from, 'down', null) ?? move(lanes, from, 'up', null));
        if (next) focusPlace(lanesNow, next);
      }
      onHide(entry);
    },
    'board.pin': (event) => {
      if (event.repeat) return;
      const { entry } = focused();
      if (!entry) return false;
      // The card moves to (or out of) the pinned group: keep the focus on it there.
      const session = sessionsOf(entry)[0];
      if (session) pending.current = { session, grouping, until: Date.now() + 3000 };
      onPin(entry);
    },
    goBoard: () => {
      window.scrollTo(0, 0);
      const lanesNow = defs();
      const first = firstPlace(lanesNow);
      if (first) focusPlace(lanesNow, first);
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
