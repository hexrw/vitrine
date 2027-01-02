// The score of a long-living session as its page draws it (docs/long-living.md, "The score"): the
// columns of a number's last days, their words, and whether a lesson helped. What the numbers are and
// what counts as better is src/shared/long-score.ts.
import { numberText } from '@shared/long-score';
import type { LongHelped, LongScore, LongScoreNumber } from '@shared/types';
import { formatDate } from './format';
import { LONG_SCORE } from './glossary-long';

export interface ScoreColumn {
  day: string;
  /** Its share of the row's highest day, 0 to 1; null: nothing to count that day, a gap. */
  height: number | null;
  /** The last one is today and still grows. */
  today: boolean;
  /** "18 Jun: 2, in 6.0 h of work". */
  title: string;
  /** The same in two short parts, for the list under an opened name: "18 Jun", "2" or a dash. */
  name: string;
  figure: string;
}

/** Midday of a day written 2026-06-18, so that no time zone moves it. */
const midday = (day: string): number => new Date(`${day}T12:00:00`).getTime();

/** A day's own figure: a count as it is, a share or a sum with its unit. */
const dayText = (value: number, unit: LongScoreNumber['unit']): string =>
  unit === 'per-10h' ? String(value) : numberText(value, unit);

export function scoreColumns(
  score: Pick<LongScore, 'days'>,
  number: Pick<LongScoreNumber, 'days' | 'unit'>,
  locale?: string,
): ScoreColumn[] {
  const highest = Math.max(0, ...number.days.map((value) => value ?? 0));
  return score.days.map(({ day, workMs }, i) => {
    const value = number.days[i] ?? null;
    const name = formatDate(midday(day), { ...(locale ? { locale } : {}) });
    return {
      day,
      height: value === null ? null : highest > 0 ? value / highest : 0,
      today: i === score.days.length - 1,
      name,
      figure: value === null ? '–' : dayText(value, number.unit),
      title:
        value === null
          ? LONG_SCORE.noWork(name)
          : LONG_SCORE.dayOf(name, dayText(value, number.unit), hours(workMs)),
    };
  });
}

export const hours = (ms: number): string => (ms / 3_600_000).toFixed(1);

/** What this week held, beside the score. */
export const weekLine = ({ week }: Pick<LongScore, 'week'>): string =>
  [
    LONG_SCORE.worked(hours(week.workMs)),
    LONG_SCORE.checks(week.checks),
    LONG_SCORE.nudges(week.nudges),
    LONG_SCORE.wakes(week.wakes),
    LONG_SCORE.compactions(week.compactions),
    numberText(week.usd, 'usd'),
  ].join(' · ');

/** "helped: 5 before, 0 since"; null while nothing is known. */
export const helpedWords = (helped: LongHelped | undefined): string | null =>
  !helped || helped.verdict === 'early'
    ? null
    : LONG_SCORE.helped(helped.verdict === 'helped', helped.before, helped.since);
