// A line of the Improvements page's lists: a suggestion's or a proposed change's state in the
// gutter, its words, when it came, and under them where it goes and which session it came from. The
// line that has the focus is the current one, whose detail stands beside the list; in a narrow
// frame a press opens the detail under it, or in the list's place (components/list-detail.tsx).

import type { SuggestionState } from '@shared/types';
import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { LINE_GRID, Line, type LineTone } from '@/components/line';
import { MoreButton } from '@/components/row-menu';
import { type Shape, StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format';
import { stateWord } from '@/lib/improvements';
import { shortAgo } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';

/** Whether the detail stands beside the list now: then the line with the focus is the one shown. */
export const detailBeside = (): boolean =>
  document.querySelector('[data-list-detail]')?.getAttribute('data-list-detail') === 'beside';

/** Only a proposed one waits on the owner; a new one waits for the reviewer. */
const SHAPE: Partial<Record<SuggestionState, Shape>> = {
  new: 'idle',
  parked: 'idle',
  'in review': 'working',
  proposed: 'waiting',
  approved: 'done',
  applied: 'done',
};

export function ImprovementLine({
  state,
  words,
  second,
  tone,
  when,
  now,
  open,
  inline,
  onPick,
  menuOpen,
  onMenu,
  children,
  button,
}: {
  state: SuggestionState;
  words: string;
  second: string;
  tone?: LineTone;
  when: number;
  now: number;
  /** Its detail is shown. */
  open: boolean;
  /** The list draws the detail itself, under the line (`children`). */
  inline: boolean;
  /** `press`: a click or Enter; else the focus came to it. */
  onPick: (press: boolean) => void;
  menuOpen: boolean;
  onMenu: (button: HTMLElement) => void;
  children?: ReactNode;
  /** The list's own marks on the line's button, by which its keys find it. */
  button: Record<`data-${string}`, string>;
}): ReactNode {
  return (
    <>
      <div
        className={cn(
          'group/row relative flex items-center rounded-sm',
          open ? 'bg-fill-strong phone:bg-transparent' : 'hover:bg-fill',
        )}
      >
        <button
          type="button"
          {...button}
          data-row-focus=""
          aria-current={open ? 'true' : undefined}
          aria-expanded={inline ? open : undefined}
          title={words}
          onFocus={() => onPick(false)}
          onClick={() => onPick(true)}
          className={cn(
            LINE_GRID,
            'min-h-(--row-two-h) flex-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:pr-12',
          )}
        >
          <Line
            mark={<StateShape shape={SHAPE[state] ?? 'asleep'} label={stateWord(state)} />}
            facts={
              <time
                dateTime={new Date(when).toISOString()}
                title={formatDateTime(when, { weekday: true })}
                className="pointer-fine:group-focus-within/row:opacity-0 pointer-fine:group-hover/row:opacity-0 group-has-[[data-row-more][data-state=open]]/row:opacity-0"
              >
                {shortAgo(when, now)}
              </time>
            }
            second={second}
            tone={tone}
          >
            {words}
          </Line>
        </button>
        <MoreButton
          name={words}
          expanded={menuOpen}
          onOpen={onMenu}
          className="absolute top-0.5 right-1 size-7 opacity-0 focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:size-11 pointer-coarse:opacity-100"
        />
      </div>
      {children}
    </>
  );
}

/** The detail's pane; Back leads to the list where the detail stands in its place. */
export function DetailPane({
  back,
  onBack,
  children,
}: {
  back: string;
  onBack: () => void;
  children: ReactNode;
}): ReactNode {
  return (
    <div className="min-w-0 flex-1 overflow-y-auto px-6 py-4 phone:px-4">
      <Button
        variant="ghost"
        size="sm"
        className="mb-3 -ml-2 in-data-[list-detail=beside]:hidden pointer-coarse:h-11"
        onClick={onBack}
      >
        <ChevronLeft aria-hidden="true" />
        {back}
      </Button>
      {children}
    </div>
  );
}
