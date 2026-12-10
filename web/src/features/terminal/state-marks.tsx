// The marks a running session wears on its row and terminal bar on the Sessions page: an active
// goal (its condition on hover), plan mode, bypass permissions, something scheduled, background
// work (lib/session-state.ts decides which). Read from what the page's now poller holds
// (api/now.ts); the State section in the Activity panel has the rest.
import type { LucideIcon } from 'lucide-react';
import { AlarmClock, ClipboardList, Layers, ShieldOff, Target } from 'lucide-react';
import { useNowData } from '@/api/now';
import { type MarkKind, rowMarks } from '@/lib/session-state';
import { cn } from '@/lib/utils';

const ICON: Record<MarkKind, LucideIcon> = {
  goal: Target,
  plan: ClipboardList,
  mode: ShieldOff,
  scheduled: AlarmClock,
  background: Layers,
};

export function StateMarks({
  sessionId,
  className,
}: {
  /** The Claude session; null shows nothing. */
  sessionId: string | null | undefined;
  className?: string;
}) {
  const data = useNowData();
  const marks = rowMarks(sessionId ? data?.sessions[sessionId]?.marks : null, data?.now ?? 0);
  if (marks.length === 0) return null;
  return (
    <span data-state-marks="" className={cn('inline-flex shrink-0 items-center gap-1', className)}>
      {marks.map((mark) => {
        const Icon = ICON[mark.kind];
        return (
          <span
            key={mark.kind}
            data-state-mark={mark.kind}
            title={mark.label}
            className="inline-flex items-center gap-px text-[0.6875rem] text-muted-foreground tabular-nums"
          >
            <Icon aria-hidden="true" className="size-3.5" />
            {mark.count !== null && <span aria-hidden="true">{mark.count}</span>}
            <span className="sr-only">{mark.label}</span>
          </span>
        );
      })}
    </span>
  );
}
