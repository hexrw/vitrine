// The results of the command palette (features/palette) and the session switcher. One that is a
// session is its card, drawn by the Sessions list's own pieces (features/terminal/session-card.tsx):
// its mark, its colour laid on thinly, its state beside its age. Any other is a plain row whose icon
// stands under the cards' and whose words start under theirs. The one the keys are on: a card wears
// the accent's ring, since its colour says who it is; a row is filled ([data-pick] in
// styles/app.css).
import type { ComponentProps, ReactNode } from 'react';
import { LongMark } from '@/components/long-mark';
import { cn } from '@/lib/utils';
import { cardLink } from '../terminal/session-card';

/** For a group of results that are sessions: set apart as in the Sessions list. */
export const PICK_CARDS =
  '[&_[cmdk-group-items]]:grid [&_[cmdk-group-items]]:grid-cols-[minmax(0,1fr)] [&_[cmdk-group-items]]:gap-(--session-gap)';

/** A result that is a session: the card's columns and height, by its lines. */
export const pickCard = (two = false): string =>
  cn('session-card scroll-my-1 gap-y-0 py-0', cardLink(two));

/** Any other result: 36 px, 44 under a finger, 48 on a phone. */
export const PICK_ROW =
  'h-9 gap-2 rounded-sm px-(--session-pad) py-0 data-[selected=true]:bg-fill-strong pointer-coarse:h-11 phone:h-(--group-row-h)';

/** A row's icon, in the column of the cards' marks. */
export function PickIcon({ children }: { children: ReactNode }) {
  return (
    <span className="grid w-(--session-icon) shrink-0 place-items-center [&_svg]:size-4">
      {children}
    </span>
  );
}

/**
 * A card's title, with where the session is at the line's end. In a narrow box the title comes
 * first: where there is no room for both, the place wraps out of sight and the title has the line.
 */
export function PickTitle({
  ticket,
  place,
  long,
  children,
}: {
  ticket?: string | null;
  place?: ReactNode;
  /** The session it names is long-living: the mark after the title. */
  long?: ComponentProps<typeof LongMark>['long'];
  children: ReactNode;
}) {
  return (
    <span className="flex min-w-0 items-baseline gap-2 max-sm:h-lh max-sm:flex-wrap max-sm:overflow-hidden">
      <span className="flex min-w-0 flex-1 items-baseline gap-2 max-sm:flex-auto">
        <span className="min-w-0 flex-1 truncate">
          {ticket && (
            <>
              <span className="font-normal text-muted-foreground">{ticket}</span>{' '}
            </>
          )}
          {children}
        </span>
        {long && (
          <span className="self-center">
            <LongMark long={long} />
          </span>
        )}
      </span>
      {place && (
        <span className="max-w-[40%] shrink-0 truncate font-normal text-muted-foreground text-xs">
          {place}
        </span>
      )}
    </span>
  );
}
