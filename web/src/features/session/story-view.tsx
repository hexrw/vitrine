// The story on a session's Overview (docs/web.md, "The story"): what the session did in time order,
// one line per step with its pictures inline, each day under a small heading. The steps come from lib/story.ts; a picture opens as
// it does on its row (the exhibits' context of session-rows.tsx).
import type { Item } from '@shared/types';
import type { ReactNode } from 'react';
import { EmptyLine } from '@/components/empty-state';
import { type Shape, StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { useNow } from '@/hooks/use-now';
import { clockTime, stamp } from '@/lib/format';
import { STORY } from '@/lib/glossary-story';
import { openQuestionId, type StoryStep, type StoryTone, stepLine, storyDays } from '@/lib/story';
import { cn } from '@/lib/utils';
import { ItemChip, isChip, Tile } from './evidence-strip';
import type { SessionTodo } from './session-todo';

/** The lines of a folded step shown beneath its first; the rest are counted. */
const REST_SHOWN = 4;
/** Pictures shown inline with one step; the rest are on the Evidence entry. */
const PICTURES_SHOWN = 6;

/** A step that ended somewhere has its state's mark; the rest have a point on the line of time. */
const NODE: Partial<Record<StoryTone, Shape>> = { ok: 'done', fail: 'failed', wait: 'waiting' };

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
  const shown = step.itemIds
    .map((id) => items.get(id))
    .filter((i): i is Item => i !== undefined)
    .slice(0, PICTURES_SHOWN);
  // An item shown has its name under it (one without a title, its kind): not in the lines too.
  const node = NODE[step.tone];
  const line = stepLine(step, new Set(shown.map((i) => i.id)));
  const tiles = shown.filter((i) => !isChip(i));
  const chips = shown.filter(isChip);
  const rest = line.rest.slice(0, REST_SHOWN);
  const more = line.rest.length - rest.length;
  return (
    <li
      data-story-step={step.kind}
      data-tone={step.tone}
      className="grid grid-cols-[3.75rem_0.75rem_minmax(0,1fr)] gap-x-3 pb-3.5 last:pb-0 phone:gap-x-2"
    >
      <time
        dateTime={new Date(step.at).toISOString()}
        title={stamp(step.at, now)}
        className="self-start whitespace-nowrap pt-[3px] fact text-right"
      >
        {clockTime(step.at)}
      </time>
      <span aria-hidden="true" className="flex justify-center pt-[5px]">
        {node ? (
          <StateShape shape={node} />
        ) : (
          <span
            className={cn(
              'mt-1 size-1 rounded-full',
              step.tone === 'you' ? 'bg-foreground' : 'bg-mark-quiet',
            )}
          />
        )}
      </span>
      {/* One column no wider than the step: the pictures' auto-fill row would otherwise make it
          as wide as four tiles, and the page would scroll sideways on a phone. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
        <p className="min-w-0 break-words text-base">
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
 * Moves focus to an open question's answer box, the one in the answer block at the top: its
 * field, else its first option. The story's steps hold no box, so the page has one per question.
 */
function focusAnswerBox(recordId: string) {
  const box = document.querySelector(`li[data-todo="${CSS.escape(recordId)}"] [data-answer-box]`);
  const target =
    box?.querySelector<HTMLElement>('textarea:not(:disabled)') ??
    box?.querySelector<HTMLElement>('button:not(:disabled)');
  if (!target) return;
  target.scrollIntoView({ block: 'center' });
  target.focus({ preventScroll: true });
}

/**
 * An open question's step, while the question is on To do's list: a button to its answer box in
 * the answer block. Once answered, the step's line says the answer.
 */
export function StoryQuestion({ step, todo }: { step: StoryStep; todo: SessionTodo | null }) {
  const id = openQuestionId(step);
  if (id === null || !todo?.items.some((i) => i.record.kind === 'question' && i.record.id === id))
    return null;
  return (
    <Button variant="outline" size="sm" className="w-fit" onClick={() => focusAnswerBox(id)}>
      {STORY.answerAbove}
    </Button>
  );
}

export function StoryView({
  steps,
  items,
  control,
}: {
  steps: readonly StoryStep[];
  items: ReadonlyMap<number, Item>;
  /** What a step shows beneath its line to act on it: an open question's way to its answer box. */
  control?: (step: StoryStep) => ReactNode;
}) {
  const now = useNow();
  if (steps.length === 0) return <EmptyLine>{STORY.empty}</EmptyLine>;
  return (
    <div data-story="" className="grid gap-5">
      {storyDays(steps, now).map(({ day, title, steps: ofDay }) => (
        <div key={day} data-story-day={day} className="min-w-0">
          <h2 className="grouped-head pb-1.5 font-semibold text-muted-foreground text-xs">
            {title}
          </h2>
          <div className="grouped grouped-rows min-w-0 px-(--group-pad) py-3.5">
            <ol aria-label={`${STORY.title}, ${title}`} className="grid">
              {ofDay.map((step) => (
                <Step
                  key={step.key}
                  step={step}
                  items={items}
                  now={now}
                  control={control?.(step)}
                />
              ))}
            </ol>
          </div>
        </div>
      ))}
    </div>
  );
}
