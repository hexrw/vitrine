// A session's prompt cache at a glance: a small ring that drains with the time it has left. Blue
// while it is alive; the warning colour in its last ten minutes and red in its last three, with
// the minutes left beside it; once it has expired, a thin dashed grey ring and nothing else (the
// cost is already paid, nothing to hurry for). Nothing at all when nothing is known. Shape and
// words say it as well as colour: the arc's length, the minutes, the dashes, and the sentence on
// hover (title) and for screen readers. It follows the page's one clock (useNow), so it moves on
// by itself, and it never animates when motion is reduced.
import type { CacheStatus } from '@shared/types';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useNow } from '@/hooks/use-now';
import { type CacheState, cacheShare, cacheShort, cacheState, cacheWords } from '@/lib/cache';
import { CACHE } from '@/lib/glossary';
import { cn } from '@/lib/utils';

const R = 5.5;
const C = 2 * Math.PI * R;

/** The ring's colour; each meets 3:1 against rows and cards in both themes. */
const RING: Record<CacheState, string> = {
  alive: 'text-tint-ink',
  ending: 'text-mark-waiting',
  urgent: 'text-destructive',
  expired: 'text-mark-quiet',
};
/** The minutes beside it, as text: 4.5:1. */
const INK: Record<CacheState, string> = {
  alive: 'text-muted-foreground',
  ending: 'text-waiting-ink',
  urgent: 'text-destructive',
  expired: 'text-muted-foreground',
};

function Ring({ state, share, ink }: { state: CacheState; share: number; ink: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 14 14" className={cn('size-3.5 shrink-0 -rotate-90', ink)}>
      {state === 'expired' ? (
        <circle
          cx="7"
          cy="7"
          r={R}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeDasharray="1.6 2.2"
        />
      ) : (
        <>
          <circle
            cx="7"
            cy="7"
            r={R}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.2"
            strokeWidth="2"
          />
          <circle
            cx="7"
            cy="7"
            r={R}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${(C * share).toFixed(2)} ${C.toFixed(2)}`}
            className="motion-safe:transition-[stroke-dasharray] motion-safe:duration-700"
          />
        </>
      )}
    </svg>
  );
}

/**
 * The mark. `minutes`: when the minutes left show beside the ring: once it runs out (rows and
 * cards), whenever it is alive (the terminal's bar). `words`: the sentence beside it instead, two
 * words of it once expired (the session page). `focusable`: the sentence in a tooltip that keyboard focus opens too, for a place
 * outside a link. `quiet`: its last minutes in the muted inks, on the row of a session that sleeps
 * (session-row.ts factTone).
 */
export function CacheMark({
  cache,
  minutes = 'ending',
  words = false,
  focusable = false,
  quiet = false,
  className,
}: {
  cache: CacheStatus | null | undefined;
  minutes?: 'ending' | 'alive';
  words?: boolean;
  focusable?: boolean;
  quiet?: boolean;
  className?: string;
}) {
  const now = useNow();
  const state = cacheState(cache, now);
  if (!cache || !state) return null;
  const sentence = cacheWords(cache, now);
  const short =
    !words && state !== 'expired' && (minutes === 'alive' || state !== 'alive')
      ? cacheShort(cache, now)
      : null;
  // Quiet takes the warning colours away and nothing else: a live cache keeps its own.
  const inked: CacheState = quiet && state !== 'alive' ? 'expired' : state;
  const ring = <Ring state={state} share={cacheShare(cache, now)} ink={RING[inked]} />;
  // The sentence wraps where the line ends, the ring beside its first line.
  if (words) {
    // Expired there is nothing to hurry for: said in two words, the sentence on hover.
    const brief = state === 'expired';
    return (
      <span
        data-cache-mark={state}
        title={brief ? `${sentence}\n${CACHE.why}` : undefined}
        className={cn('inline-flex gap-1 text-pretty text-sm tabular-nums', INK[state], className)}
      >
        <span className="flex h-lh shrink-0 items-center">{ring}</span>
        {brief ? (
          <>
            <span aria-hidden="true">{CACHE.gone}</span>
            <span className="sr-only">{sentence}</span>
          </>
        ) : (
          <span>{sentence}</span>
        )}
      </span>
    );
  }
  // As tall as a line of the text around it, so a wrapped line it starts keeps its height; the
  // bar's pill stays as tight as its focus ring. The meta size alone: `text-xs` would bring its
  // own 16 px line height into the line around it.
  const look = cn(
    'inline-flex min-h-lh shrink-0 items-center gap-1 rounded-full font-medium text-(length:--text-xs) tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
    focusable && 'leading-none',
    INK[inked],
    className,
  );
  const left = short && <span aria-hidden="true">{short}</span>;
  if (focusable) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            role="img"
            aria-label={sentence}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: focus opens the tooltip with its words
            tabIndex={0}
            data-cache-mark={state}
            className={look}
          >
            {ring}
            {left}
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-72">
          <p>{sentence}</p>
          <p>{CACHE.why}</p>
        </TooltipContent>
      </Tooltip>
    );
  }
  return (
    <span data-cache-mark={state} title={`${sentence}\n${CACHE.why}`} className={look}>
      {ring}
      {left}
      <span className="sr-only">{sentence}</span>
    </span>
  );
}
