// A session's mark on the pages that know it from the board (Everything, a project, a ticket). Whose
// it is: hooks/use-marks.ts.
import { IconMark } from '@/components/icon-mark';
import { cardTint } from '@/features/terminal/session-card';
import type { MarkOf } from '@/lib/icons';

/** The drawing alone, in its colour: on a card, or in a row, which are its tile. */
export function OwnMark({ mark, className }: { mark: MarkOf; className: string }) {
  'use no memo';
  return (
    <span
      data-session-icon=""
      style={cardTint(mark)}
      className="grid shrink-0 place-items-center text-(--session-tint)"
    >
      <IconMark {...mark} size="line" className={className} />
    </span>
  );
}
