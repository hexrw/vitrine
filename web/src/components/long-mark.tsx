// The mark of a long-living session (docs/long-living.md) after its title in the Sessions list: a
// quiet loop with its word on hover and for a screen reader. It takes no line of its own.
import { longLine } from '@shared/long-words';
import type { LongMark as Mark } from '@shared/types';
import { Infinity as Loop } from 'lucide-react';
import { LONG } from '@/lib/glossary-terminal';

export function LongMark({ long }: { long: Mark | null | undefined }) {
  if (!long) return null;
  return (
    <span
      role="img"
      aria-label={LONG.name}
      title={
        long.state ? `${LONG.markAbout}. ${longLine(long.state, long.why ?? null)}` : LONG.markAbout
      }
      data-long-mark=""
      className="inline-flex shrink-0 text-muted-foreground"
    >
      <Loop aria-hidden="true" className="size-3.5" />
    </span>
  );
}
