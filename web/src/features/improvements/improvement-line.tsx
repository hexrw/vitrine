// A row of the Improvements page's lists (components/group-list.tsx): the mark of the session a
// suggestion or a proposed change came from, its words, its state's mark and when it came, and under
// the words where it goes and that session's name. The line that has the focus is the current one,
// whose detail stands beside the list; in a narrow frame a press opens the detail under it, or in
// the list's place (components/list-detail.tsx).

import type { SuggestionState } from '@shared/types';
import { ChevronLeft, Lightbulb } from 'lucide-react';
import type { ReactNode } from 'react';
import { KindSign, ROW_MORE, rowTint } from '@/components/group-list';
import type { LineTone } from '@/components/line';
import { MoreButton } from '@/components/row-menu';
import { type Shape, StateShape } from '@/components/state-shape';
import { Button } from '@/components/ui/button';
import { CardFace, cardLink } from '@/features/terminal/session-card';
import { formatDateTime } from '@/lib/format';
import type { MarkOf } from '@/lib/icons';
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
  owner,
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
  /** Whose it is (`suggestionOwner`); null: nobody's, and a lamp stands there. */
  owner: MarkOf | null;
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
        data-active={open}
        style={rowTint(owner)}
        className="group/row tinted-row flex items-center"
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
          className={cn(cardLink(true), 'flex-1 pointer-coarse:pr-12')}
        >
          <CardFace
            mark={owner}
            picked={owner === null && <KindSign icon={Lightbulb} />}
            state={<StateShape shape={SHAPE[state] ?? 'asleep'} label={stateWord(state)} />}
            age={
              <time
                dateTime={new Date(when).toISOString()}
                title={formatDateTime(when, { weekday: true })}
              >
                {shortAgo(when, now)}
              </time>
            }
            second={second}
            tone={tone}
          >
            {words}
          </CardFace>
        </button>
        <MoreButton name={words} expanded={menuOpen} onOpen={onMenu} className={ROW_MORE} />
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
