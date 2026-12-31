// The score of a long-living session (docs/long-living.md, "The score"): its eight numbers in the
// words the page, the digest and the look back share, what counts as better, and the one line that
// says which way they go. What they are counted from is src/core/long/score.ts.
import type { LongDirection, LongNumber, LongScore, LongScoreNumber } from './types.ts';

/** Less than this work in one of the two weeks says nothing. */
export const ENOUGH_MS = 5 * 3_600_000;
/** A change smaller than this share is none. */
export const CHANGE_FROM = 0.2;

export const NUMBERS: readonly LongNumber[] = [
  'corrections',
  'passed-wrong',
  'idle',
  'again',
  'cost',
  'wasted',
  'helpers',
  'questions',
];

/** Each number's name, and what it is made from. */
export const NUMBER_WORDS: Readonly<Record<LongNumber, { name: string; from: string }>> = {
  corrections: {
    name: 'Corrections',
    from: 'Your prompts that read as a correction, what you refused or stopped, and “Not right”. The words are matched by a rule that errs both ways: read the trend.',
  },
  'passed-wrong': {
    name: 'Passed, then wrong',
    from: 'Checks and criteria that had passed and then failed or were opened again.',
  },
  idle: {
    name: 'Idle with work left',
    from: 'Time with a step left and nothing done, as a share of the time it could have worked. Waiting for you, a limit, quiet hours or the budget is not counted; a stop because nothing came of its turns is.',
  },
  again: {
    name: 'Same mistake again',
    from: 'Lessons whose problem came again, and commands that failed three times.',
  },
  cost: {
    name: 'Cost per finished thing',
    from: 'What it spent at list price, by the pull requests seen merged; without any, by the steps it closed with a proof. It depends on how large the things are.',
  },
  wasted: {
    name: 'Wasted calls',
    from: 'Calls that failed or were refused, of all its calls.',
  },
  helpers: {
    name: 'Helpers lost',
    from: 'Helpers that ended without finishing, of all it started.',
  },
  questions: {
    name: 'Needless questions',
    from: 'Questions Vitrine had the answer to, and those it took back.',
  },
};

export const DIRECTION_WORDS: Readonly<Record<LongDirection, string>> = {
  better: 'better',
  worse: 'worse',
  same: 'about the same',
};

export const TOO_LITTLE = 'Too little to tell yet: both weeks need five hours of work.';

/** Fewer is better in all eight. null: one of the two is not known. */
export function directionOf(now: number | null, before: number | null): LongDirection | null {
  if (now === null || before === null) return null;
  if (before === 0) return now === 0 ? 'same' : 'worse';
  // To a thousandth: 0.8 of 1 is a fifth less, whatever the last digit of the division says.
  const change = Math.round((1000 * (now - before)) / before) / 1000;
  return change <= -CHANGE_FROM ? 'better' : change >= CHANGE_FROM ? 'worse' : 'same';
}

/** "0.8", "17 %", "$3.20"; a dash for nothing to count. */
export function numberText(value: number | null, unit: LongScoreNumber['unit']): string {
  if (value === null) return '–';
  if (unit === 'share') return `${Math.round(value * 100)} %`;
  if (unit === 'usd') return `$${value.toFixed(value < 10 ? 2 : 0)}`;
  return value.toFixed(1);
}

/** "Corrections 0.8 (2.1 before)". */
const change = (n: LongScoreNumber): string =>
  `${NUMBER_WORDS[n.key].name.toLowerCase()} ${numberText(n.now, n.unit)} (${numberText(n.before, n.unit)} before)`;

/** Which way it goes, in one line; what has nothing to count is left out. */
export function scoreLine(score: LongScore): string {
  if (!score.enough) return TOO_LITTLE;
  const of = (direction: LongDirection) => score.numbers.filter((n) => n.direction === direction);
  const [better, worse, same] = [of('better'), of('worse'), of('same')];
  const parts = [
    better.length > 0 ? `Better: ${better.map(change).join(', ')}` : null,
    worse.length > 0 ? `Worse: ${worse.map(change).join(', ')}` : null,
    same.length > 0
      ? better.length + worse.length === 0
        ? 'About the same as the week before'
        : `${same.length} about the same`
      : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? `${parts.join('. ')}.` : 'Nothing was counted in both weeks.';
}
