// The Remove for good dialog's logic (docs/sessions.md, "Removing for good"), apart from the
// page so it is tested without a browser: when the count must be typed, whether the button may
// go, the refused ones in words, and what goes in a few lines.
import type { RemoveRefused, SessionRemovalResponse } from '@shared/types';
import { bytes, stamp } from './format';
import { REMOVE_FOR_GOOD as W } from './glossary';

/** More sessions than this, and the count is typed to confirm. */
export const TYPE_COUNT_ABOVE = 10;

export const needsTypedCount = (n: number): boolean => n > TYPE_COUNT_ABOVE;

/** Whether the removal may go: something to remove, and the count typed when it is asked for. */
export function canRemove(n: number, typed: string): boolean {
  if (n <= 0) return false;
  return !needsTypedCount(n) || typed.trim() === String(n);
}

/** The refused ones, one line each: the title (else the id) and why. */
export function refusedLines(refused: readonly RemoveRefused[]): string[] {
  return refused.map((r) => `${r.title?.trim() || r.id}: ${W.why[r.reason]}`);
}

/** What goes besides the sessions themselves, in a few lines; none for what is nothing. */
export function previewLines(p: SessionRemovalResponse): string[] {
  const rows = Object.values(p.rows).reduce((sum, n) => sum + n, 0);
  return [
    rows > 0 ? W.rows(rows) : null,
    p.files > 0 ? W.files(p.files, bytes(p.bytes)) : null,
    p.workItems > 0 ? W.workItems(p.workItems) : null,
  ].filter((line): line is string => line !== null);
}

/** The conversations before a rewind that go too, one line each: the title (else the id) and when. */
export function beforeLines(
  before: SessionRemovalResponse['before'],
  now: number,
): { id: string; line: string }[] {
  return (before ?? []).map((b) => ({
    id: b.id,
    line: W.beforeLine(b.title?.trim() || b.id, stamp(b.at, now)),
  }));
}

/** How many of the named sessions go (one id per row named): those not refused. */
export const removalCount = (
  named: readonly string[],
  p: Pick<SessionRemovalResponse, 'refused'>,
): number => new Set(named).size - p.refused.length;

/**
 * The ids a list offers for removal: the rows chosen when there are any, else every archived one
 * shown under the current filter.
 */
export function removalTargets<T extends { id: string }>(
  chosen: readonly string[],
  shown: readonly T[],
  archived: (row: T) => boolean,
): string[] {
  const picked = shown.filter((s) => chosen.includes(s.id) && archived(s));
  return (picked.length > 0 ? picked : shown.filter(archived)).map((s) => s.id);
}
