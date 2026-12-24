// How full a session's context is, at a glance: a small meter filled by its share of the window
// its compaction reminders count in, and the tokens, short ("571k"). Calm grey below half, full ink
// from half, the warning colour from the first compaction reminder (the setting compactRemindAt),
// red near where Claude Code compacts by itself (lib/context.ts). The exact numbers and the share
// on hover and as its accessible name. Nothing at all when nothing is known.
import type { HostedSession } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { settingsQuery } from '@/api/queries';
import { CONTEXT_INK, contextFigure, contextMeaning } from '@/lib/context';
import { tokensWords } from '@/lib/format';
import { CONTEXT } from '@/lib/glossary-context';
import { shortAgo } from '@/lib/terminal-list';
import { cn } from '@/lib/utils';

/** The reminders' threshold, as the meter's warning step follows it. */
export function useRemindAt(): number {
  return useQuery(settingsQuery).data?.settings.compactRemindAt ?? 60;
}

export function ContextMeter({
  context,
  wide = false,
  quiet = false,
  now,
  className,
  parts,
}: {
  context: HostedSession['context'];
  /** The bar's form: the window, the share and how fresh it is beside the tokens. */
  wide?: boolean;
  /** Muted whatever its step: the row of a session that sleeps (session-row.ts factTone). */
  quiet?: boolean;
  /** For how fresh it is (the bar). */
  now?: number;
  className?: string;
  /**
   * Classes for the wide form's parts after the tokens, so the bar shows as many as its width
   * allows: the window and the share (`window`), how fresh (`ago`).
   */
  parts?: { window?: string; ago?: string };
}) {
  const remindAt = useRemindAt();
  const figure = contextFigure(context, remindAt);
  if (!figure || !context) return null;
  const share = figure.percent ?? 0;
  const ago =
    wide && context.at && now !== undefined
      ? shortAgo(context.at, now) === 'now'
        ? CONTEXT.asOfNow
        : CONTEXT.asOf(shortAgo(context.at, now))
      : null;
  const label = ago ? `${figure.long}, ${ago}` : figure.long;
  const windowed =
    wide && figure.percent !== null && context.window
      ? CONTEXT.windowShare(tokensWords(context.window), figure.percent)
      : null;
  return (
    <span
      role="img"
      aria-label={label}
      title={[label, contextMeaning(figure.step), CONTEXT.why].filter(Boolean).join('\n')}
      data-context-meter={figure.step}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 font-medium text-xs tabular-nums leading-none',
        // The bar's: the parts after the tokens wrap out of sight before the title is cut.
        wide && 'h-4 min-w-14 shrink-[9999] flex-wrap overflow-hidden whitespace-nowrap',
        CONTEXT_INK[quiet ? 'calm' : figure.step],
        className,
      )}
    >
      <span aria-hidden="true" className={cn('inline-flex items-center gap-1', wide && 'h-4')}>
        <svg aria-hidden="true" viewBox="0 0 14 4" className="h-1 w-3.5 shrink-0">
          <rect width="14" height="4" rx="2" fill="currentColor" fillOpacity="0.22" />
          {share > 0 && (
            <rect width={Math.max(2, (14 * share) / 100)} height="4" rx="2" fill="currentColor" />
          )}
        </svg>
        <span>{figure.short}</span>
      </span>
      {windowed && (
        <span aria-hidden="true" className={parts?.window}>
          {windowed}
        </span>
      )}
      {ago && (
        <span aria-hidden="true" className={cn('font-normal text-muted-foreground', parts?.ago)}>
          {ago}
        </span>
      )}
    </span>
  );
}
