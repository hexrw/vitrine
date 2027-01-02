// How many blockers stand now, on the sidebar's and the phone's entry of the Blocked page
// (docs/blocked.md). Loaded once More is open; it counts from what the board has read already and
// the server's change events refresh. Nothing while nothing is blocked.
import { useQuery } from '@tanstack/react-query';
import { boardQuery } from '@/api/queries';
import { REFUSED } from '@/lib/glossary-blocked';
import { cn } from '@/lib/utils';

export default function BlockedBadge({ className }: { className?: string }) {
  const count = useQuery(boardQuery).data?.todo?.blockers ?? 0;
  if (count === 0) return null;
  return (
    <span
      data-blocked-count=""
      className={cn(
        'rounded-sm bg-waiting-wash px-1 font-mono text-[0.6875rem] text-waiting-ink',
        className,
      )}
    >
      <span className="sr-only">{REFUSED.now}: </span>
      {count}
    </span>
  );
}
