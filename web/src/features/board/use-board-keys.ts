import type { SessionStatus } from '@shared/types';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { scrollPageBy, scrollPageTo } from '@/hooks/page-scroll';
import {
  type BoardEntry,
  type Grouping,
  type SectionId,
  type SectionView,
  STATUSES,
  splitPinned,
} from '@/lib/board';
import type { BoardLayout } from '@/lib/search';
import {
  type Box,
  type Direction,
  firstInView,
  firstStop,
  type GridMove,
  type GridPlace,
  type GridSection,
  gridLocate,
  gridStep,
  HEADER,
  type Lane,
  locate,
  move,
  type Place,
  revealDelta,
  sectionStep,
} from '@/lib/spatial';
import { useShortcuts } from '../shortcuts/registry';
import type { Reveal } from './card-grid';
import { takeVisit } from './last-search';

/** A group of cards on screen in the columns or the list: the pinned ones, a status column, or the list. */
interface LaneGroup {
  /** Its data-lane: "pinned", a status, or "list". */
  id: string;
  keys: string[];
}

const keysOf = (entries: readonly BoardEntry[]) => entries.map((e) => e.key);

/** The columns' (or the list's) groups of cards, in reading order. */
function laneGroups(entries: readonly BoardEntry[], layout: BoardLayout): LaneGroup[] {
  if (layout === 'list') return [{ id: 'list', keys: keysOf(entries) }];
  const { pinned, rest } = splitPinned(entries);
  return [
    { id: 'pinned', keys: keysOf(pinned) },
    ...STATUSES.map((status) => ({
      id: status,
      keys: keysOf(rest.filter((e) => e.status === status)),
    })),
  ];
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

/** A session to focus once the board shows it (after regrouping, pinning, an undo, or coming back). */
interface Pending {
  session: string;
  grouping: Grouping;
  until: number;
  /** After p: wait until its card is (or is no longer) pinned, so it has moved. */
  pinned?: boolean;
}

const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

const cardOf = (key: string) =>
  document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(key)}"]`);

const headOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-section-head="${CSS.escape(id)}"]`);

/** What a card occupies: the card itself, or its whole row in the list. */
const frameOf = (el: HTMLElement) => el.closest<HTMLElement>('tr') ?? el;

/** The part of the window not under the top bar (and on the board, a section's sticky heading). */
function viewBounds(layout: BoardLayout) {
  const bar = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
  const heading = layout === 'board' ? 40 : 0;
  return { top: bar + heading + 8, bottom: window.innerHeight - 8 };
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

/** Focuses a card or a heading and scrolls just enough to show it, clear of the bars. */
function focusEl(el: HTMLElement, layout: BoardLayout) {
  el.focus({ preventScroll: true });
  const delta = revealDelta(frameOf(el).getBoundingClientRect(), viewBounds(layout));
  if (delta !== 0) scrollPageBy(delta);
}

const sessionsOf = (entry: BoardEntry) =>
  entry.kind === 'ticket' ? entry.sessions.map((s) => s.id) : [entry.session.id];

/** Arrows move between cards only from a card, a section heading or the page, never out of a control. */
function arrowsFree(): boolean {
  const el = document.activeElement;
  return (
    !el ||
    el === document.body ||
    el.id === 'main' ||
    (el instanceof HTMLElement && el.closest('[data-entry], [data-section-head]') !== null)
  );
}

/**
 * The board's keys. On the board: j and k read the cards in order, the arrows move through
 * the grid and on into the section above or below, [ and ] go from section to section and o
 * opens or closes one. In the columns and the list: j, k and the arrows move down a column,
 * on into the next, and across to the card beside; [ and ] go from column to column and o
 * folds or unfolds a quiet one. Everywhere h hides, p pins and g t regroups. Long grids render
 * only what is near the view, so a card off screen is scrolled to first and focused once it
 * renders.
 */
export interface BoardKeysOptions {
  entries: readonly BoardEntry[];
  layout: BoardLayout;
  /** The board's sections in reading order. */
  sections: readonly SectionView[];
  grouping: Grouping;
  reveal: Reveal;
  onToggleGroup: () => void;
  onToggleSection: (id: SectionId) => void;
  onToggleColumn: (status: SessionStatus) => void;
  onHide: (entry: BoardEntry) => void;
  onPin: (entry: BoardEntry) => void;
}

export interface BoardKeysApi {
  /** Focuses the session's card once the board shows it. */
  focusLater: (session: string) => void;
  /** h, and Archive or Bring back in a card's menu: the focus goes to its neighbour first. */
  hide: (entry: BoardEntry) => void;
  /** p, and Pin to the top or Unpin in a card's menu: the focus follows the card. */
  pin: (entry: BoardEntry) => void;
}

export function useBoardKeys({
  entries,
  layout,
  sections,
  grouping,
  reveal,
  onToggleGroup,
  onToggleSection,
  onToggleColumn,
  onHide,
  onPin,
}: BoardKeysOptions): BoardKeysApi {
  const navigate = useNavigate();
  const last = useRef<string | null>(null);
  const pending = useRef<Pending | null>(null);
  /** A section heading to focus once the board has redrawn it (after o). */
  const pendingHead = useRef<string | null>(null);
  const board = layout === 'board';
  const groups = laneGroups(entries, layout);

  // ---------------------------------------------------------------- the board's sections

  const grid = (): GridSection[] =>
    sections.map((s) => ({
      id: s.id,
      open: s.view !== 'closed',
      keys: s.view !== 'closed' ? keysOf(s.shown) : [],
      cols: Math.max(1, reveal.get(s.id)?.cols ?? 1),
    }));

  /** Where the focus is on the board: a card, or a section's heading. */
  const gridCurrent = (map: readonly GridSection[]): GridPlace | null => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      const head = active.closest<HTMLElement>('[data-section-head]')?.dataset.sectionHead;
      const section = head ? map.findIndex((s) => s.id === head) : -1;
      if (section >= 0) return { section, index: HEADER };
    }
    const card = active instanceof HTMLElement ? active.closest<HTMLElement>('[data-entry]') : null;
    const key = card?.dataset.entry ?? last.current;
    return key ? gridLocate(map, key) : null;
  };

  const focusGrid = (map: readonly GridSection[], place: GridPlace) => {
    const section = map[place.section];
    if (!section) return;
    if (place.index === HEADER) {
      const head = headOf(section.id);
      last.current = null;
      if (head) focusEl(head, layout);
      return;
    }
    const key = section.keys[place.index];
    if (!key) return;
    last.current = key;
    const el = cardOf(key);
    if (el) {
      focusEl(el, layout);
      return;
    }
    reveal.get(section.id)?.scrollTo(place.index);
    let tries = 0;
    const retry = () => {
      const found = cardOf(key);
      if (found) focusEl(found, layout);
      else if (++tries < 20) requestAnimationFrame(retry);
    };
    requestAnimationFrame(retry);
  };

  /** Where movement starts with nothing focused: the topmost card or closed heading in view. */
  const gridStart = (map: readonly GridSection[]): GridPlace | null => {
    const lanes: Lane[] = map.map((s) => {
      const keys = s.open ? s.keys : [`head:${s.id}`];
      const boxes = new Map<string, Box>();
      for (const key of keys) {
        const el = s.open ? cardOf(key) : headOf(s.id);
        if (el) boxes.set(key, toBox(el.getBoundingClientRect()));
      }
      return { box: { left: 0, top: 0, right: 0, bottom: 0 }, keys, boxes };
    });
    const view = viewBounds(layout);
    const found = firstInView(lanes, view.top, view.bottom);
    if (!found) return firstStop(map);
    return { section: found.lane, index: map[found.lane]?.open ? found.index : HEADER };
  };

  const gridGo = (step: GridMove) => {
    const map = grid();
    const from = gridCurrent(map);
    const to = from ? gridStep(map, from, step) : gridStart(map);
    if (to) focusGrid(map, to);
    else if (from) focusGrid(map, from);
  };

  // ---------------------------------------------------------------- the columns and the list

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
      focusEl(el, layout);
      return;
    }
    reveal.get(def.group)?.scrollTo(def.slot + place.index * def.slots);
    let tries = 0;
    const retry = () => {
      const found = cardOf(key);
      if (found) focusEl(found, layout);
      else if (++tries < 20) requestAnimationFrame(retry);
    };
    requestAnimationFrame(retry);
  };

  const firstPlace = (lanes: readonly LaneDef[]): Place | null => {
    const lane = lanes.findIndex((d) => d.keys.length > 0);
    return lane >= 0 ? { lane, index: 0 } : null;
  };

  const laneGo = (direction: Direction) => {
    const lanesNow = defs();
    const lanes = readLanes(lanesNow);
    const key = current();
    const from = key ? locate(lanes, key) : null;
    if (!from) {
      const view = viewBounds(layout);
      const start = firstInView(lanes, view.top, view.bottom) ?? firstPlace(lanesNow);
      if (start) focusPlace(lanesNow, start);
      return;
    }
    const el = key ? cardOf(key) : null;
    const to = move(lanes, from, direction, el ? toBox(frameOf(el).getBoundingClientRect()) : null);
    if (to) focusPlace(lanesNow, to);
    else if (el) focusEl(el, layout);
  };

  /** The group (column) the focus is in, or the rail of a folded one. */
  const currentGroup = (): string | null => {
    const active = document.activeElement;
    const head =
      active instanceof HTMLElement
        ? active.closest<HTMLElement>('[data-section-head]')?.dataset.sectionHead
        : undefined;
    if (head) return head;
    const key = current();
    return key ? (groups.find((g) => g.keys.includes(key))?.id ?? null) : null;
  };

  /** [ and ] in the columns: the first card of the next (or previous) column that has any. */
  const columnJump = (direction: 'next' | 'prev') => {
    const lanesNow = defs();
    const order = groups.filter((g) => g.keys.length > 0).map((g) => g.id);
    const at = currentGroup();
    const index = at ? order.indexOf(at) : -1;
    const target = order[index < 0 ? 0 : index + (direction === 'next' ? 1 : -1)];
    const lane = target ? lanesNow.findIndex((d) => d.group === target) : -1;
    if (lane >= 0) focusPlace(lanesNow, { lane, index: 0 });
  };

  // ---------------------------------------------------------------- both

  const go = (step: GridMove) => {
    if (board) {
      gridGo(step);
      return;
    }
    laneGo(step === 'next' ? 'down' : step === 'prev' ? 'up' : step);
  };

  const arrow = (direction: Direction) => (event: KeyboardEvent) => {
    if (event.key.startsWith('Arrow') && !arrowsFree()) return false;
    go(direction);
  };

  const focusSession = (session: string): boolean => {
    const entry = entries.find((e) => sessionsOf(e).includes(session));
    if (!entry) return false;
    if (board) {
      const map = grid();
      const place = gridLocate(map, entry.key);
      if (place) focusGrid(map, place);
      return place !== null;
    }
    const lanesNow = defs();
    const place = locate(readLanes(lanesNow), entry.key);
    if (place) focusPlace(lanesNow, place);
    return place !== null;
  };

  const focused = () => {
    const active = document.activeElement;
    const card = active instanceof HTMLElement ? active.closest<HTMLElement>('[data-entry]') : null;
    const key = card?.dataset.entry ?? last.current;
    return { key, entry: entries.find((e) => e.key === key) };
  };

  /** Archives the entry, or brings it back; the card is about to leave, so its neighbour takes the focus. */
  const hide = (entry: BoardEntry) => {
    const key = entry.key;
    if (board) {
      const map = grid();
      const from = gridLocate(map, key);
      const next = from && (gridStep(map, from, 'next') ?? gridStep(map, from, 'prev'));
      if (next) focusGrid(map, next);
    } else {
      const lanesNow = defs();
      const lanes = readLanes(lanesNow);
      const from = locate(lanes, key);
      const next = from && (move(lanes, from, 'down', null) ?? move(lanes, from, 'up', null));
      if (next) focusPlace(lanesNow, next);
    }
    onHide(entry);
  };

  /** Pins the entry, or unpins it; it moves to (or out of) the pinned group, the focus with it. */
  const pin = (entry: BoardEntry) => {
    const session = sessionsOf(entry)[0];
    if (session) {
      pending.current = { session, grouping, until: Date.now() + 5000, pinned: !entry.pinned };
    }
    onPin(entry);
  };

  useShortcuts('board', {
    'board.next': () => go('next'),
    'board.prev': () => go('prev'),
    'board.down': arrow('down'),
    'board.up': arrow('up'),
    'board.left': arrow('left'),
    'board.right': arrow('right'),
    'board.nextSection': () => {
      if (layout === 'list') return false;
      if (!board) return columnJump('next');
      const map = grid();
      const from = gridCurrent(map);
      const to = from ? sectionStep(map, from, 'next') : firstStop(map);
      if (to) focusGrid(map, to);
    },
    'board.prevSection': () => {
      if (layout === 'list') return false;
      if (!board) return columnJump('prev');
      const map = grid();
      const from = gridCurrent(map);
      const to = from ? sectionStep(map, from, 'prev') : firstStop(map);
      if (to) focusGrid(map, to);
    },
    'board.toggleSection': () => {
      if (layout === 'list') return false;
      if (!board) {
        const at = currentGroup();
        if (at !== 'idle' && at !== 'ended') return false;
        pendingHead.current = at;
        onToggleColumn(at);
        return;
      }
      const from = gridCurrent(grid());
      // The grid's sections are the board's, in the same order.
      const section = from ? sections[from.section] : undefined;
      if (!section?.collapsible) return false;
      // The focus stays on (or moves to) the heading, which stays where it was.
      pendingHead.current = section.id;
      onToggleSection(section.id);
    },
    'board.group': () => {
      const { entry } = focused();
      const session = entry ? sessionsOf(entry)[0] : undefined;
      const next: Grouping = grouping === 'tickets' ? 'sessions' : 'tickets';
      pending.current = session ? { session, grouping: next, until: Date.now() + 3000 } : null;
      onToggleGroup();
    },
    'board.hide': (event) => {
      if (event.repeat) return;
      const { entry } = focused();
      if (!entry) return false;
      hide(entry);
    },
    'board.pin': (event) => {
      if (event.repeat) return;
      const { entry } = focused();
      if (!entry) return false;
      pin(entry);
    },

    goBoard: () => {
      // With filters or a view in the URL, g b leads to plain Everything, as everywhere else.
      if (window.location.search) {
        void navigate({ to: '/everything', search: {} });
        return;
      }
      scrollPageTo(0);
      if (board) {
        const map = grid();
        const first = firstStop(map);
        if (first) focusGrid(map, first);
        return;
      }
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
    const head = pendingHead.current;
    if (head) {
      pendingHead.current = null;
      const el = headOf(head);
      if (el && document.activeElement !== el) focusEl(el, layout);
    }
    const want = pending.current;
    if (!want || want.grouping !== grouping) return;
    if (Date.now() > want.until) {
      pending.current = null;
      return;
    }
    if (want.pinned !== undefined) {
      const entry = entries.find((e) => sessionsOf(e).includes(want.session));
      if (entry?.pinned !== want.pinned) return;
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
    hide,
    pin,
  };
}
