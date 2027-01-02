// A session as a card of the Sessions list, for this computer's sessions (session-list.tsx) and a
// linked one's (computer-group.tsx), of the home pane, the needs-you panel, the palette, the switcher
// and a project's page; the rows of To do and its like (components/group-list.tsx) hold the same parts.
// At its left who it is: its mark, in the middle of the card's height, and its title on one line. At
// its right how it is: the state's mark and its age, in one column down the list. A second line only
// when it has something to say. The card's colour is its mark's (lib/session-tint.ts), laid on thinly
// by the `session-card` utility in styles/app.css.
import type { CSSProperties, ReactNode } from 'react';
import { IconMark } from '@/components/icon-mark';
import type { LineTone } from '@/components/line';
import type { MarkOf } from '@/lib/icons';
import { tintOf } from '@/lib/session-tint';
import { cn } from '@/lib/utils';

/** What folds a group: its name over its cards, quiet, as a sidebar's headings. */
export const HEADING =
  'flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-(--list-radius) pr-2 pl-(--session-pad) text-left text-muted-foreground text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset phone:text-sm pointer-coarse:h-11';

/** The columns of what a card's link holds: the mark, the words, how it is. */
const CARD_GRID =
  'grid min-w-0 grid-cols-[var(--session-icon)_minmax(0,1fr)_auto] content-center items-center gap-x-2 px-(--session-pad) text-left text-foreground no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset rounded-(--list-radius)';

/** The classes of a card's link: its height is its lines'. */
export const cardLink = (two: boolean): string =>
  cn(CARD_GRID, two ? 'min-h-(--session-two-h)' : 'min-h-(--list-row-h)');

/** The card's own colour, for the element with `session-card`. */
export const cardTint = (mark: MarkOf): CSSProperties =>
  ({ '--session-tint': tintOf(mark) }) as CSSProperties;

const TONE: Record<LineTone, string> = {
  plain: 'text-muted-foreground',
  waiting: 'text-waiting-ink',
  failed: 'text-destructive',
  blocked: 'text-foreground',
};

/** The card's menu button takes the age's place on hover and focus; a finger has both. */
const UNDER_MENU =
  'pointer-fine:group-focus-within/row:opacity-0 pointer-fine:group-hover/row:opacity-0 group-has-[[data-row-more][data-state=open]]/row:opacity-0';

/** A card's parts, in an element with `cardLink`. */
export function CardFace({
  mark,
  picked,
  state,
  children,
  about,
  part,
  warning,
  age,
  second,
  tone = 'plain',
  quiet,
  unread = false,
}: {
  /** Whose it is; null for a row that belongs to no session and no project. */
  mark: MarkOf | null;
  /** In the mark's place: the tick of a card chosen for an action on several, or such a row's sign. */
  picked?: ReactNode;
  /** The state's shape, beside the age: "waits" and "since 34 minutes" are one fact. */
  state: ReactNode;
  /** The title. */
  children: ReactNode;
  /** Everything known, on hover over the facts. */
  about?: string;
  /** The session's part in its team, first at the right: beside the title it reads as its last word. */
  part?: ReactNode;
  /** One warning at most, before the state. */
  warning?: ReactNode;
  /** How long since it last did something: a `time`, or what stands in its place. */
  age: ReactNode;
  second?: ReactNode;
  tone?: LineTone;
  /**
   * For a card with no second line: what it leaves unsaid, for a screen reader; on screen only
   * where the list is set Comfortable, which gives every card two.
   */
  quiet?: ReactNode;
  /** Unread is weight: the title is bold. */
  unread?: boolean;
}): ReactNode {
  return (
    <>
      <span
        data-session-icon=""
        className={cn(
          'grid place-items-center self-center text-(--session-tint)',
          second ? 'row-span-2' : 'in-data-[list-density=comfortable]:row-span-2',
        )}
      >
        {picked || (mark && <IconMark {...mark} size="line" className="size-(--session-icon)" />)}
      </span>
      <span
        data-line-words=""
        className={cn(
          'min-w-0 truncate text-base leading-5 phone:leading-[1.375rem]',
          unread ? 'font-bold' : 'font-[500]',
        )}
      >
        {children}
      </span>
      <span
        data-line-facts=""
        data-row-facts=""
        title={about}
        className="flex min-h-5 items-center gap-1.5 text-muted-foreground text-xs tabular-nums"
      >
        {part}
        {warning && (
          <span data-row-warning="" className={UNDER_MENU}>
            {warning}
          </span>
        )}
        <span data-line-mark="" className="grid place-items-center">
          {state}
        </span>
        <span className={cn('min-w-6 text-right phone:min-w-7', UNDER_MENU)}>{age}</span>
      </span>
      {(second ?? quiet) && (
        <span
          data-line-second=""
          className={cn(
            'text-xs',
            second
              ? cn('col-start-2 col-end-4 truncate', TONE[tone])
              : 'sr-only text-muted-foreground in-data-[list-density=comfortable]:not-sr-only in-data-[list-density=comfortable]:col-start-2 in-data-[list-density=comfortable]:col-end-4 in-data-[list-density=comfortable]:truncate',
          )}
        >
          {second ?? quiet}
        </span>
      )}
    </>
  );
}
