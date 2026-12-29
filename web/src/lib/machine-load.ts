// What the page says of this machine's load (docs/machine.md, "Its load"), as plain functions: when
// the mark shows, and the last hour in a line.
import { loadNumber } from '@shared/load-words';
import type { LoadLevel, LoadPoint, MachineLoad } from '@shared/types';
import { LOAD } from './glossary-load';

/** The level the mark shows: strained or critical; null while the machine is fine or not known. */
export const markLevel = (load: MachineLoad | undefined): 'strained' | 'critical' | null =>
  load?.level === 'strained' || load?.level === 'critical' ? load.level : null;

/** How long the readings stood at a level, in minutes: each counts until the one after it. */
function minutesAt(history: readonly LoadPoint[], level: LoadLevel): number {
  let ms = 0;
  history.forEach((p, i) => {
    const next = history[i + 1];
    // Never across a gap, while the machine slept.
    if (p.level === level && next) ms += Math.min(next.at - p.at, 60_000);
  });
  return Math.round(ms / 60_000);
}

/**
 * "critical for 4 min, strained for 12 min, highest load 31 at 14:02"; "fine; highest load 3.1 at
 * 14:02" while nothing happened. `clock` says a time as the page does.
 */
export function hourWords(history: readonly LoadPoint[], clock: (at: number) => string): string {
  let peak: { at: number; load1: number } | null = null;
  for (const { at, load1 } of history) {
    if (load1 !== null && load1 > (peak?.load1 ?? -1)) peak = { at, load1 };
  }
  const spent = (['critical', 'strained'] as const).flatMap((level) => {
    const some = history.some((p) => p.level === level);
    return some ? [LOAD.hourSpent(level, Math.max(1, minutesAt(history, level)))] : [];
  });
  if (!peak) return spent.length > 0 ? spent.join(', ') : LOAD.hourEmpty;
  const high = loadNumber(peak.load1);
  if (spent.length === 0) return LOAD.hourFine(high, clock(peak.at));
  return [...spent, LOAD.hourPeak(high, clock(peak.at))].join(', ');
}
