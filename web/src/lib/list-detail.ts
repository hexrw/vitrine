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
