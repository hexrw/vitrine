// The small drawings a share is shown with on the Usage pages: the key (a square of a thing's
// colour beside its name), a bar of one share, and the bar of a whole split into its parts. Colour
// never says it alone: each stands beside its name and its figure.
import { percentOf } from '@/lib/usage-history';
import { cn } from '@/lib/utils';

/** A thing's colour beside its name. */
export function Key({ ink, className }: { ink: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-usage-key=""
      className={cn('size-2.5 shrink-0 rounded-[3px]', className)}
      style={{ background: ink }}
    />
  );
}

/** One share as a bar in its colour on a quiet track; nothing at all for nothing. */
export function ShareBar({
  share,
  ink,
  className,
}: {
  /** Of the track, 0 to 1. */
  share: number;
  ink: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn('block h-1.5 overflow-hidden rounded-full bg-fill', className)}
    >
      {share > 0 && (
        <span
          className="grow-across block h-full rounded-full"
          style={{ width: `${Math.max(1, Math.min(1, share) * 100)}%`, background: ink }}
        />
      )}
    </span>
  );
}

export interface Segment {
  key: string;
  label: string;
  share: number;
  ink: string;
}

/** One whole split into its parts, in order, a gap of the card between two of them. */
export function WholeBar({
  label,
  parts,
  className,
}: {
  label: string;
  parts: readonly Segment[];
  className?: string;
}) {
  const drawn = parts.filter((p) => p.share > 0);
  return (
    <div
      role="img"
      aria-label={`${label}: ${drawn.map((p) => `${p.label} ${percentOf(p.share)}`).join(', ')}`}
      className={cn('grow-across flex h-2 gap-0.5 overflow-hidden rounded-full', className)}
    >
      {drawn.map((p) => (
        <span
          key={p.key}
          title={`${p.label} ${percentOf(p.share)}`}
          className="min-w-1 basis-0"
          style={{ flexGrow: p.share, background: p.ink }}
        />
      ))}
    </div>
  );
}

/** A tile's small columns over the days: the days gone lighter, the last one in full. */
export function Spark({
  values,
  ink,
  className,
}: {
  values: readonly number[];
  ink: string;
  className?: string;
}) {
  const most = Math.max(...values, 0);
  return (
    <span
      aria-hidden="true"
      data-usage-spark=""
      className={cn('flex items-end gap-[2px] border-b', className)}
    >
      {values.map((value, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a column is its day, which never moves
          key={i}
          className="grow-up min-w-0 flex-1 rounded-t-[2px]"
          style={{
            height: most > 0 && value > 0 ? `${Math.max(4, (value / most) * 100)}%` : 0,
            background:
              i === values.length - 1 ? ink : `color-mix(in oklab, ${ink} 50%, var(--card))`,
          }}
        />
      ))}
    </span>
  );
}
