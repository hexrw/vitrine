// "Getting better?" on a long-living session's page, under its memory (docs/long-living.md, "The
// score"): each number's last days as small columns, this week beside the one before, and which way it
// goes in a word. One hue, as the Usage page's chart: grey for the days gone, the accent for today.
// A name opens what its number is made from, for a finger as well as for a pointer. No total stands
// here: one number would hide the part that got worse.
import { NUMBER_WORDS, numberText, scoreLine } from '@shared/long-score';
import type { LongScore, LongScoreNumber } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ChevronRight, Equal } from 'lucide-react';
import { useId, useState } from 'react';
import { longScoreQuery } from '@/api/long';
import { GROUP, GROUP_HEADING, GROUP_NOTE } from '@/components/page-group';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/features/errors/error-box';
import { LONG_SCORE as WORDS } from '@/lib/glossary-long';
import { scoreColumns, weekLine } from '@/lib/long-score';
import { cn } from '@/lib/utils';

/** The rows shown before "5 more numbers". */
const FIRST = 3;
/** A column's most, in pixels; a day with none of it keeps a line of two. */
const HIGH = 24;

export function LongScoreBlock({ sessionId }: { sessionId: string }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const { data, error, refetch, isFetching } = useQuery(longScoreQuery(sessionId));
  const score = data?.score;
  if (data && !score) return null;
  return (
    <section aria-labelledby={id} data-long-score="" className="mt-4 min-w-0">
      <h2 id={id} className={GROUP_HEADING} title={WORDS.about}>
        {WORDS.title}
      </h2>
      {error && !score ? (
        <InlineError
          error={error}
          title={WORDS.notRead}
          retrying={isFetching}
          onTryAgain={() => void refetch()}
        />
      ) : score ? (
        <>
          <p data-long-direction="" className={cn(GROUP_NOTE, 'pb-2')}>
            {scoreLine(score)}
          </p>
          <div className={GROUP}>
            <table className="w-full table-fixed border-collapse text-sm">
              <thead>
                <tr className="text-muted-foreground text-xs">
                  <th scope="col" className="py-2 pl-3 text-left font-normal">
                    <span className="sr-only">{WORDS.number}</span>
                  </th>
                  <th scope="col" className="w-28 py-2 text-left font-normal phone:w-24">
                    {WORDS.days(score.days.length)}
                  </th>
                  <th scope="col" className="w-17 py-2 text-right font-normal phone:w-15">
                    {WORDS.week}
                  </th>
                  <th scope="col" className="w-17 py-2 pr-3 text-right font-normal phone:w-15">
                    {WORDS.before}
                  </th>
                </tr>
              </thead>
              <tbody>
                {(all ? score.numbers : score.numbers.slice(0, FIRST)).map((number) => (
                  <NumberRow key={number.key} score={score} number={number} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pt-2">
            {score.numbers.length > FIRST && (
              <Button
                size="sm"
                variant="outline"
                aria-expanded={all}
                className="pointer-coarse:min-h-11"
                onClick={() => setAll(!all)}
              >
                {all ? WORDS.fewer : WORDS.more(score.numbers.length - FIRST)}
              </Button>
            )}
            <p className="min-w-0 text-muted-foreground text-xs">
              {WORDS.thisWeek} {weekLine(score)}
            </p>
          </div>
        </>
      ) : (
        <Skeleton role="status" aria-label={WORDS.reading} className="h-32 rounded-lg" />
      )}
    </section>
  );
}

const ARROWS = { better: ArrowDown, worse: ArrowUp, same: Equal } as const;

function NumberRow({ score, number }: { score: LongScore; number: LongScoreNumber }) {
  const [open, setOpen] = useState(false);
  const about = useId();
  const words = NUMBER_WORDS[number.key];
  const columns = scoreColumns(score, number);
  const { direction } = number;
  const Arrow = direction && ARROWS[direction];
  return (
    <>
      <tr data-long-number={number.key} className="border-t align-top">
        <th scope="row" className="py-1.5 pl-1 text-left font-normal">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? about : undefined}
            onClick={() => setOpen(!open)}
            className="flex min-h-8 w-full min-w-0 items-start gap-1 rounded-sm px-1 py-1 text-left outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"
          >
            <ChevronRight
              aria-hidden="true"
              className={cn('mt-0.5 size-3.5 shrink-0 text-muted-foreground', open && 'rotate-90')}
            />
            <span className="min-w-0">
              <span className="block break-words">{words.name}</span>
              {direction && Arrow && (
                <span
                  data-direction={direction}
                  className={cn(
                    'flex items-center gap-1 text-xs',
                    direction === 'same' ? 'text-muted-foreground' : 'font-medium',
                  )}
                >
                  <Arrow aria-hidden="true" className="size-3" />
                  {WORDS.directions[direction]}
                </span>
              )}
            </span>
          </button>
        </th>
        <td className="py-2.5">
          <span
            role="img"
            aria-label={columns.map((c) => c.title).join('; ')}
            className="flex items-end gap-0.5"
            style={{ height: HIGH }}
          >
            {columns.map((c) => (
              <span
                key={c.day}
                title={c.title}
                data-gap={c.height === null ? '' : undefined}
                className={cn(
                  'w-1.5 rounded-[1px] phone:w-1',
                  c.height !== null && (c.today ? 'bg-ring' : 'bg-mark-quiet'),
                )}
                style={{ height: c.height === null ? HIGH : 2 + c.height * (HIGH - 2) }}
              />
            ))}
          </span>
        </td>
        <td className="py-2.5 text-right tabular-nums">{numberText(number.now, number.unit)}</td>
        <td className="py-2.5 pr-3 text-right text-muted-foreground tabular-nums">
          {numberText(number.before, number.unit)}
        </td>
      </tr>
      {open && (
        <tr id={about}>
          <td colSpan={4} className="px-3 pb-3 pl-6 text-muted-foreground text-xs">
            <p className="max-w-[70ch]">
              {words.from}
              {number.unit === 'per-10h' && ` ${WORDS.per10h}`}
            </p>
            <ul
              aria-label={WORDS.byDay}
              className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-x-5 pt-2 tabular-nums"
            >
              {columns.map((c) => (
                <li key={c.day} title={c.title} className="flex justify-between gap-2">
                  <span>{c.name}</span>
                  <span className="text-foreground">{c.figure}</span>
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}
