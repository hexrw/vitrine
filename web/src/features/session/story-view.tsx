// The story on a session's Overview (docs/web.md, "The story"): what the session did in time order,
// one line per step with its pictures inline. The steps come from lib/story.ts; a picture opens as
// it does on its row (the exhibits' context of session-rows.tsx).
import type { Item } from '@shared/types';
import type { ReactNode } from 'react';
import { QuestionAnswerBox } from '@/features/answers/answer-box';
import { useNow } from '@/hooks/use-now';
import { stamp } from '@/lib/format';
import { STORY } from '@/lib/glossary-story';
import { type StoryStep, type StoryTone, stepLine } from '@/lib/story';
import { cn } from '@/lib/utils';
import { ItemChip, isChip, Tile } from './evidence-strip';
import type { SessionTodo } from './session-todo';

/** The lines of a folded step shown beneath its first; the rest are counted. */
const REST_SHOWN = 4;
/** Pictures shown inline with one step; the rest are on the Evidence entry. */
const PICTURES_SHOWN = 6;

const NODE: Record<StoryTone, string> = {
  plain: 'bg-muted-foreground/40',
  ok: 'bg-busy',
  fail: 'bg-destructive',
  wait: 'bg-waiting',
  you: 'bg-primary',
};

function Step({
  step,
  items,
  now,
  control,
}: {
  step: StoryStep;
  items: ReadonlyMap<number, Item>;
  now: number;
  control: ReactNode;
}) {
  const line = stepLine(step);
  const shown = step.itemIds
    .map((id) => items.get(id))
    .filter((i): i is Item => i !== undefined)
    .slice(0, PICTURES_SHOWN);
  const tiles = shown.filter((i) => !isChip(i));
  const chips = shown.filter(isChip);
  const rest = line.rest.slice(0, REST_SHOWN);
  const more = line.rest.length - rest.length;
  return (
    <li
      data-story-step={step.kind}
      data-tone={step.tone}
      className="grid grid-cols-[3.75rem_0.75rem_minmax(0,1fr)] gap-x-3 pb-5 last:pb-0"
    >
      <time
        dateTime={new Date(step.at).toISOString()}
        className="pt-0.5 text-right text-muted-foreground text-xs tabular-nums"
      >
        {stamp(step.at, now)}
      </time>
      <span aria-hidden="true" className="flex justify-center pt-1.5">
        <span className={cn('size-2.5 rounded-full', NODE[step.tone])} />
      </span>
      <div className="grid min-w-0 gap-2">
        <p className="min-w-0 break-words text-sm leading-6">
          <span className="font-semibold">{line.text ? `${line.lead}:` : line.lead}</span>
          {line.text && ` ${line.text}`}
          {line.answer && (
            <span className="text-muted-foreground">
              {' '}
              · {STORY.answered}: “{line.answer}”
            </span>
          )}
        </p>
        {rest.length > 0 && (
          <ul className="grid gap-0.5 text-muted-foreground text-sm">
            {rest.map((text, i) => (
              // The same line may come twice (two commits with one subject): the place keys it.
              // biome-ignore lint/suspicious/noArrayIndexKey: lines of one step, never reordered
              <li key={i} className="truncate">
                {text}
              </li>
            ))}
            {more > 0 && <li>{STORY.more(more)}</li>}
          </ul>
        )}
        {tiles.length > 0 && (
          <ul
            aria-label={line.lead}
            className="grid max-w-[40rem] grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-3"
          >
            {tiles.map((item) => (
              <li key={item.id} className="min-w-0">
                <Tile item={item} />
              </li>
            ))}
          </ul>
        )}
        {chips.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {chips.map((item) => (
              <li key={item.id} className="min-w-0 max-w-full">
                <ItemChip item={item} />
              </li>
            ))}
          </ul>
        )}
        {control}
      </div>
    </li>
  );
}

/**
 * An open question's step: its answer box, To do's own, while the question is open and on To
 * do's list; once answered, the step's line says the answer.
 */
export function StoryQuestion({ step, todo }: { step: StoryStep; todo: SessionTodo | null }) {
  const first = step.events[0];
  if (step.kind !== 'question' || first?.state !== 'open' || !todo) return null;
  const item = todo.items.find((i) => `record-${i.record.id}` === first.key);
  const record = item?.record;
  if (!item || record?.kind !== 'question') return null;
  return (
    <QuestionAnswerBox
      question={record}
      target={item.session}
      className="max-w-[40rem] rounded-xl border border-black/[0.06] bg-card px-3 py-2.5 dark:border-white/[0.08]"
    />
  );
}

export function StoryView({
  steps,
  items,
  control,
}: {
  steps: readonly StoryStep[];
  items: ReadonlyMap<number, Item>;
  /** What a step shows beneath its line to act on it: an open question's answer box. */
  control?: (step: StoryStep) => ReactNode;
}) {
  const now = useNow();
  if (steps.length === 0) return <p className="text-muted-foreground text-sm">{STORY.empty}</p>;
  return (
    <ol aria-label={STORY.title} data-story="" className="grid">
      {steps.map((step) => (
        <Step key={step.key} step={step} items={items} now={now} control={control?.(step)} />
      ))}
    </ol>
  );
}
