import { highlightParts } from '@/lib/hits';
import { cn } from '@/lib/utils';

/** A hit's snippet with what matched marked. */
export function HitSnippet({
  snippet,
  highlights,
  className,
}: {
  snippet: string;
  highlights: readonly [number, number][];
  className?: string;
}) {
  const parts = highlightParts(snippet, highlights);
  return (
    <span className={cn('break-words', className)}>
      {parts.map((part, i) =>
        part.match ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
          <mark key={i} className="rounded-[3px] bg-tint px-0.5 text-tint-ink">
            {part.text}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
          <span key={i}>{part.text}</span>
        ),
      )}
    </span>
  );
}
