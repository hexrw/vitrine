// The heavy-use notice at the top of a flagged session's page and its terminal: what it uses
// against usual, in figures and in plain words (which subagent, cache writes after the cache
// expired, a long run, a huge context), with a link to its part of the Usage page. It asks for
// the session's spending only when the session is flagged, so a calm session costs nothing. A
// plan limit at planLimitsWarnAt or past it adds a line: what this use is eating into.
import type { HeavyMark } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight, Flame } from 'lucide-react';
import { useId, useState } from 'react';
import { sessionSpendQuery } from '@/api/page-queries';
import { planLimitsQuery, settingsQuery } from '@/api/queries';
import { USAGE } from '@/lib/glossary-usage';
import { limitsSummary } from '@/lib/plan-limits';
import { heavyTone, noticeOf } from '@/lib/usage-history';
import { cn } from '@/lib/utils';

function Body({
  sessionId,
  heavy,
  compact,
  className,
}: {
  sessionId: string;
  heavy: HeavyMark;
  compact: boolean;
  className?: string;
}) {
  const spend = useQuery(sessionSpendQuery(sessionId)).data;
  const cost =
    useQuery({ ...settingsQuery, select: (r) => r.settings.usageShowCost ?? true }).data ?? true;
  const plan = limitsSummary(useQuery(planLimitsQuery).data);
  const [open, setOpen] = useState(!compact);
  const listId = useId();
  const notice = spend ? noticeOf({ ...spend, heavy: spend.heavy ?? heavy }, cost) : null;
  if (!notice) return null;
  const warning = heavyTone(heavy) === 'warning';
  return (
    <section
      aria-label={USAGE.notice.label}
      data-heavy-notice={heavy.step}
      className={cn(
        'grid gap-1 rounded-xl border px-3 py-2 text-sm',
        warning
          ? 'border-destructive/25 bg-destructive/[0.06]'
          : 'border-waiting-ink/25 bg-waiting-ink/[0.06]',
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Flame
          aria-hidden="true"
          className={cn('size-4 shrink-0', warning ? 'text-destructive' : 'text-waiting-ink')}
        />
        <p className="min-w-0 flex-1 font-medium">{notice.title}</p>
        {compact && notice.reasons.length > 0 && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen(!open)}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-sm text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
          >
            <ChevronRight
              aria-hidden="true"
              className={cn(
                'size-3 transition-transform motion-reduce:transition-none',
                open && 'rotate-90',
              )}
            />
            {USAGE.notice.why}
          </button>
        )}
        <Link
          to="/usage"
          search={{ session: sessionId }}
          className="shrink-0 text-link text-xs no-underline hover:underline pointer-coarse:py-3"
        >
          {USAGE.notice.link}
        </Link>
      </div>
      <p className="text-muted-foreground text-xs sm:pl-6">{notice.figures}</p>
      {plan && (
        <p
          data-plan-limit={plan.tone}
          className={cn(
            'text-xs sm:pl-6',
            plan.tone === 'critical' ? 'text-destructive' : 'text-waiting-ink',
          )}
        >
          {plan.text}
        </p>
      )}
      {open && notice.reasons.length > 0 && (
        <ul id={listId} className="grid list-disc gap-0.5 pl-5 text-xs sm:pl-10">
          {notice.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The notice for a session the store knows, by its Claude session id; nothing when not flagged. */
export function HeavyNotice({
  sessionId,
  heavy,
  compact = false,
  className,
}: {
  sessionId: string | null | undefined;
  heavy: HeavyMark | null | undefined;
  /** Its reasons behind a Why toggle (the terminal's bar). */
  compact?: boolean;
  className?: string;
}) {
  if (!sessionId || !heavy || heavy.step < 1) return null;
  return <Body sessionId={sessionId} heavy={heavy} compact={compact} className={className} />;
}
