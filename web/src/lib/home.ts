// The Sessions page's home pane (features/terminal/home-pane.tsx), as plain logic: its one
// sentence, what needs the owner in To do's order, the since-mark kept in this browser and the
// wall of pictures and videos made after it (docs/web.md, "The home pane").
import type { Day, MilestoneThumb, TodoDialog, TodoItem, TodoResponse } from '@shared/types';
import { isoDay } from './days';
import { HOME } from './glossary-home';
import { filterTodo } from './todo';

const DAY = 86_400_000;

/** Where this browser keeps the since-mark: the moment the owner last looked, in ms. */
export const SEEN_KEY = 'vitrine.home.seen';
/** How far back the wall looks at most, whatever the mark says. */
export const WALL_DAYS = 7;
/** Tiles the wall shows before Show more, and how many more each press adds. */
export const WALL_CAP = 12;

// ---------------------------------------------------------------- the sentence

export interface HomeCounts {
  /** Needs you cards: dialogs and open items. */
  needs: number;
  /** Sessions working now. */
  working: number;
  images: number;
  videos: number;
}

/**
 * "2 need you. 3 working. 9 new pictures since you last looked, at 08:40.": each part left out
 * when its count is zero, a quiet line when every one is. `at` is the mark as a clock time, null
 * when this browser never marked it (the wall then holds the last day).
 */
export function homeSentence(counts: HomeCounts, at: string | null): string {
  const parts = [
    counts.needs > 0 ? HOME.needs(counts.needs) : null,
    counts.working > 0 ? HOME.working(counts.working) : null,
    counts.images + counts.videos > 0 ? HOME.fresh(counts.images, counts.videos, at) : null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(' ') : HOME.quiet;
}

// ---------------------------------------------------------------- needs you

export type NeedsCard =
  | { kind: 'dialog'; key: string; dialog: TodoDialog }
  | { kind: 'item'; key: string; item: TodoItem };

/**
 * What needs the owner, in To do's order: Claude Code's own dialogs (a question, a held
 * permission), then the open action items and questions as To do lists them (`filterTodo`).
 */
export function needsCards(todo: Pick<TodoResponse, 'items' | 'dialogs'> | undefined): NeedsCard[] {
  if (!todo) return [];
  return [
    ...(todo.dialogs ?? []).map(
      (dialog): NeedsCard => ({ kind: 'dialog', key: `dialog-${dialog.session.id}`, dialog }),
    ),
    ...filterTodo(todo.items, 'all').map(
      (item): NeedsCard => ({ kind: 'item', key: item.record.id, item }),
    ),
  ];
}

/**
 * Whether the Sessions page with no session open shows the home pane rather than its intro:
 * whenever something needs the owner (`needs`: needsCards' count, whoever runs the session,
 * Vitrine or a terminal of the owner's own), and while Vitrine runs a session or its list is still
 * loading (`hosted`: how many, null until known). No session run by Vitrine and nothing needing
 * the owner: the intro, which says how to start one.
 */
export const homeShows = (hosted: number | null, needs: number): boolean =>
  needs > 0 || hosted !== 0;

// ---------------------------------------------------------------- the since-mark

/** The stored mark, read: a moment no later than now; null when never set or unreadable. */
export function parseSeen(raw: string | null, now: number): number | null {
  if (!raw) return null;
  const at = Number(raw);
  return Number.isFinite(at) && at > 0 ? Math.min(at, now) : null;
}

/**
 * What moves the mark. Showing the pane (a first load, a reload, coming back) leaves it; leaving
 * the pane (a session opened, another page) and Mark all seen move it to now. It never goes back.
 */
export type SeenEvent = 'show' | 'leave' | 'markAll';

export function nextSeen(seen: number | null, event: SeenEvent, now: number): number | null {
  if (event === 'show') return seen;
  return Math.max(seen ?? 0, now);
}

/** Since when the wall shows what is new: the mark, else the last day; a week back at most. */
export function sinceOf(seen: number | null, now: number): number {
  return Math.max(seen ?? now - DAY, now - WALL_DAYS * DAY);
}

/** The days the wall asks the day view for (GET /api/days), from the mark's day to today. */
export function wallRange(since: number, now: number): { from: string; to: string } {
  return { from: isoDay(since), to: isoDay(now) };
}

// ---------------------------------------------------------------- the wall

export interface WallItem {
  itemId: number;
  sessionId: string;
  kind: 'image' | 'video';
  /** The item's title; null when it has none. */
  title: string | null;
  at: number;
  /** An image's thumbnail or a video's poster; null for a video without one. */
  thumb: MilestoneThumb | null;
}

/**
 * The pictures and videos added after `since`, across sessions, from the day view's item
 * milestones: newest first, each once. An image always has a picture; a video may lack a poster.
 */
export function newItems(days: readonly Pick<Day, 'milestones'>[], since: number): WallItem[] {
  const seen = new Set<number>();
  const out: WallItem[] = [];
  for (const day of days) {
    for (const m of day.milestones) {
      if (m.kind !== 'item' || m.at <= since) continue;
      const kind = m.itemKind;
      if (kind !== 'image' && kind !== 'video') continue;
      const thumb = m.thumb ?? null;
      if (kind === 'image' && !thumb) continue;
      const itemId = Number(m.ref);
      if (!Number.isInteger(itemId) || seen.has(itemId)) continue;
      seen.add(itemId);
      out.push({ itemId, sessionId: m.sessionId, kind, title: m.text, at: m.at, thumb });
    }
  }
  return out.sort((a, b) => b.at - a.at || b.itemId - a.itemId);
}

export interface WallTile extends WallItem {
  /** The newest video: twice the size of the others. */
  wide: boolean;
}

export interface WallLayout {
  tiles: WallTile[];
  /** How many Show more would bring. */
  more: number;
  images: number;
  videos: number;
  /** How many sessions made them. */
  sessions: number;
}

/**
 * The wall: the newest video first and twice the size, then the rest newest first, `shown` of
 * them (WALL_CAP, then more with each Show more). `items` come newest first (newItems).
 */
export function wallLayout(items: readonly WallItem[], shown: number = WALL_CAP): WallLayout {
  const video = items.find((i) => i.kind === 'video');
  const ordered = video ? [video, ...items.filter((i) => i !== video)] : [...items];
  const tiles = ordered.slice(0, Math.max(0, shown)).map((i) => ({ ...i, wide: i === video }));
  const videos = items.filter((i) => i.kind === 'video').length;
  return {
    tiles,
    more: ordered.length - tiles.length,
    images: items.length - videos,
    videos,
    sessions: new Set(items.map((i) => i.sessionId)).size,
  };
}
