// A grouped list whose rows belong to a session or a project, as To do, the Inbox, Routines and
// Improvements draw theirs: on the frame's grey, a heading over each group and the group one sheet of
// rows with a hairline between them (components/page-group.tsx). A row holds what a session's card in
// the Sessions list holds, in the same places (`CardFace`, `cardLink`): at its left whose it is, at its
// right how it is and since when. Its look is `tinted-row` in styles/app.css. docs/web.md, "Grouped
// lists".
import type { LucideIcon } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { GROUP, GROUP_HEADING } from '@/components/page-group';
import { cardTint } from '@/features/terminal/session-card';
import type { MarkOf } from '@/lib/icons';
import { cn } from '@/lib/utils';

/** The list's own padding: its groups end 8 px from the list's edges, 12 from a phone's. */
export const GROUP_PAD = 'px-2 pb-3 phone:px-3';
export const GROUP_SECTION = 'pt-2';
/** A group's name over its rows' marks, as a heading of the Sessions list. */
export const LIST_HEADING = cn(
  GROUP_HEADING,
  'h-7 min-w-0 pr-2 pl-(--group-heading-pad) phone:h-11',
);
/** The group's list of rows, its hairlines starting where their words do. */
export const GROUP_ROWS = `${GROUP} [--group-line-start:var(--list-indent)]`;
/** What stands under a row starts where its words do. */
export const UNDER_ROW = 'pt-2 pr-3 pb-4 pl-(--list-indent)';
/**
 * A row's button while its detail stands right under it: the title is whole, however long, so the
 * detail has no title to say again.
 */
export const ROW_WHOLE =
  'py-2 **:data-line-facts:self-start **:data-line-words:whitespace-normal **:data-line-words:[overflow-wrap:anywhere]';
/** Where a row's menu button stands: over the age at a desk, beside it under a finger. */
export const ROW_MORE =
  'absolute top-2 right-1.5 size-6 opacity-0 focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100 pointer-coarse:top-1/2 pointer-coarse:right-0 pointer-coarse:size-11 pointer-coarse:-translate-y-1/2 pointer-coarse:opacity-100';
/**
 * A phone's row that opens a page with the same menu in its bar has no menu button of its own: the
 * title has the room, and a long press still opens the menu on the row. PAST_MORE is the room the
 * row's words leave for the button, under a finger.
 */
export const MORE_ON_PAGE = 'phone:hidden';
export const PAST_MORE = 'pointer-coarse:pr-12 phone:pr-(--session-pad)';

/** A row's colour, that of what it belongs to; none for a row that belongs to nothing. */
export const rowTint = (mark: MarkOf | null): CSSProperties | undefined =>
  mark ? cardTint(mark) : undefined;

/** What leads a row of no session and no project: the sign of its kind, in the second ink. */
export function KindSign({ icon: Icon }: { icon: LucideIcon }): ReactNode {
  return (
    <Icon
      aria-hidden="true"
      strokeWidth={1.75}
      className="size-(--session-icon) text-muted-foreground"
    />
  );
}

/** A list page's name in its bar; on a phone it is large and the bar has no line under it. */
export function ListName({
  children,
  large = true,
  className,
}: {
  children: ReactNode;
  /** Off on a phone's detail, a page under the list (`data-large-name`, styles/app.css). */
  large?: boolean;
  className?: string;
}): ReactNode {
  return (
    <h1
      data-page-name=""
      data-large-name={large ? '' : undefined}
      tabIndex={-1}
      className={cn('min-w-0 truncate font-semibold text-sm outline-none', className)}
    >
      {children}
    </h1>
  );
}
