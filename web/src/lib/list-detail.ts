// The frame of a list and its detail (components/list-detail.tsx): its measures, and where the
// detail stands. Pure, so the web tests run it without a DOM.

/** In px at the usual text size. */
export const LIST_DETAIL = {
  /** The list's own width, and the bounds of a drag. */
  width: 440,
  min: 280,
  max: 560,
  /** The least the detail keeps. */
  detail: 320,
  /** The frame's width from which both show. */
  from: 860,
} as const;

/** Beside the list; under its own line in the list; or in the list's place, with a way back. */
export type DetailPlace = 'beside' | 'under' | 'page';

export function detailPlace(frame: {
  width: number;
  from: number;
  under: boolean;
  phone: boolean;
}): DetailPlace {
  if (!frame.phone && frame.width >= frame.from) return 'beside';
  return frame.under && !frame.phone ? 'under' : 'page';
}

/** The list's width as it was dragged to (stored), kept in bounds; else its own. */
export function listDetailWidth(stored: string | null): number {
  const n = Number(stored);
  if (!stored || !Number.isFinite(n) || n <= 0) return LIST_DETAIL.width;
  return Math.round(Math.min(LIST_DETAIL.max, Math.max(LIST_DETAIL.min, n)));
}

/** Where a drag to `px` leaves the list in a frame `frame` px wide: the detail keeps its least. */
export function listDragged(px: number, frame: number): number {
  const most = Math.min(LIST_DETAIL.max, frame - LIST_DETAIL.detail - 1);
  return Math.round(Math.max(LIST_DETAIL.min, Math.min(most, px)));
}

/** The list's width after a key on the line beside it, as the column's own line takes them. */
export function listDetailKey(
  key: string,
  shift: boolean,
  width: number,
  frame: number,
): number | null {
  const step = shift ? 64 : 16;
  if (key === 'ArrowLeft') return listDragged(width - step, frame);
  if (key === 'ArrowRight') return listDragged(width + step, frame);
  if (key === 'Home') return listDragged(LIST_DETAIL.min, frame);
  if (key === 'End') return listDragged(LIST_DETAIL.max, frame);
  return null;
}
