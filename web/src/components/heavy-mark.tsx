// A heavy-use flag at a glance (src/core/heavy.ts): a small flame and the factor, "4x usual", on
// a session's card, its row and its terminal's bar. In the colours a limit has as it gets close
// and as it is nearly spent (--level-* in app.css); the words say it too (hover and screen readers). Nothing
// when the session is not flagged, so a calm session costs nothing.
import type { HeavyMark as Mark } from '@shared/types';
import { Flame } from 'lucide-react';
import { HEAVY } from '@/lib/glossary';
import { heavyLabel, heavyText, heavyTone } from '@/lib/heavy-mark';
import { cn } from '@/lib/utils';

export function HeavyMark({
  heavy,
  quiet = false,
  className,
}: {
  heavy: Mark | null | undefined;
  /** Muted whatever its step: the row of a session that sleeps (session-row.ts factTone). */
  quiet?: boolean;
  className?: string;
}) {
  if (!heavy || heavy.step < 1) return null;
  const label = heavyLabel(heavy);
  return (
    <span
      role="img"
      aria-label={label}
      title={`${label}\n${HEAVY.why}`}
      data-heavy-mark={heavy.step}
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs tabular-nums',
        quiet
          ? 'text-muted-foreground'
          : heavyTone(heavy) === 'warning'
            ? 'text-level-spent-ink'
            : 'text-level-near-ink',
        className,
      )}
    >
      <Flame aria-hidden="true" className="size-3.5 shrink-0" />
      <span aria-hidden="true">{heavyText(heavy)}</span>
    </span>
  );
}
