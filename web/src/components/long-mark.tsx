// The mark of a long-living session (docs/long-living.md) after its title: a quiet loop with its word
// on hover and for a screen reader. It takes no line of its own. The gold edge of its card
// (`data-long` in styles/app.css) says the same by colour, so wherever that is, this is too.
import { longLine } from '@shared/long-words';
import type { LongMark as Mark } from '@shared/types';
import { Infinity as Loop } from 'lucide-react';
import type { ReactNode } from 'react';
import { LONG } from '@/lib/glossary-terminal';

/** What a list knows of it: how it goes on by itself, or only that it is long-living. */
type Known = Mark | true | null | undefined;

export function LongMark({ long }: { long: Known }) {
  if (!long) return null;
  const state = long === true ? null : long.state;
  const why = long === true ? null : (long.why ?? null);
  return (
    <span
      role="img"
      aria-label={LONG.name}
      title={state ? `${LONG.markAbout}. ${longLine(state, why)}` : LONG.markAbout}
      data-long-mark=""
      className="inline-flex shrink-0 text-muted-foreground"
    >
      <Loop aria-hidden="true" className="size-3.5" />
    </span>
  );
}

/** A title with the mark after it, which keeps its place when the title is cut off. */
export function LongTitle({ long, children }: { long: Known; children: ReactNode }) {
  if (!long) return children;
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="min-w-0 truncate">{children}</span>
      <LongMark long={long} />
    </span>
  );
}
