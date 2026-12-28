// The heavy-use mark's words (src/core/heavy.ts): small, since every card and row may wear it.
import type { HeavyMark } from '@shared/types';
import { HEAVY } from './glossary';

/** "4x usual": one decimal under ten times, whole numbers above. */
export const heavyText = (mark: Pick<HeavyMark, 'factor'>): string =>
  HEAVY.factor(rounded(mark.factor));

/** The number alone: "4.2x". */
export const heavyTimes = (mark: Pick<HeavyMark, 'factor'>): string =>
  HEAVY.times(rounded(mark.factor));

const rounded = (f: number): string =>
  f >= 10 ? String(Math.round(f)) : String(Math.round(f * 10) / 10);

/** What the mark says on hover and to a screen reader. */
export function heavyLabel(mark: HeavyMark): string {
  return mark.agentId ? HEAVY.agentLabel(heavyText(mark)) : HEAVY.label(heavyText(mark));
}

/** Its tone: a notice at the first step, a warning at the higher ones. */
export const heavyTone = (mark: Pick<HeavyMark, 'step'>): 'notice' | 'warning' =>
  mark.step >= 2 ? 'warning' : 'notice';

/** Of several sessions' marks (a ticket's card), the highest step, then the highest factor. */
export function topHeavy(marks: readonly (HeavyMark | null | undefined)[]): HeavyMark | null {
  let top: HeavyMark | null = null;
  for (const m of marks) {
    if (!m) continue;
    if (!top || m.step > top.step || (m.step === top.step && m.factor > top.factor)) top = m;
  }
  return top;
}
