import type { PullRequestRef, Tracker, WorkItemRef } from '@shared/types';
import { CircleAlert } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { NO_TITLE, pullRequestChips, pullRequestLabel, workItemChips } from '@/lib/work-status';
import { StatusChips } from './work-mark';

export { PullRequestMark, StatusChips, TONE_CLASS, TONE_INK, WorkItemStateChip } from './work-mark';

// Every pull request and work item chip in the app comes from here and work-mark.tsx (the few
// the board's first paint needs); lib/work-status.ts maps each state to its tone, work-mark.tsx
// each tone to its colours.

export const TRACKER: Record<Tracker, string> = {
  jira: 'Jira',
  github: 'GitHub',
  gitlab: 'GitLab',
  linear: 'Linear',
  other: 'Tracker',
  none: 'Vitrine only',
  unknown: 'Tracker unknown',
};

/** "#123" on GitHub, "!123" on GitLab. */
export const prNumber = pullRequestLabel;

/** A pull request's state, CI and review, each a chip when the provider sync has said. */
export function PullRequestChips({
  pr,
  className,
}: {
  pr: Pick<PullRequestRef, 'state' | 'ciState' | 'reviewState'>;
  className?: string;
}) {
  return <StatusChips chips={pullRequestChips(pr)} className={className} />;
}

/** A work item's state in the tracker's own word, toned by its category, and its type. */
export function WorkItemChips({
  item,
  className,
}: {
  item: Pick<WorkItemRef, 'state' | 'stateCategory'> & { type?: string | null };
  className?: string;
}) {
  return <StatusChips chips={workItemChips(item)} className={className} />;
}

/** A title, or "No title yet" in grey while the sync has not read one. */
export function RecordTitle({
  title,
  className,
}: {
  title: string | null | undefined;
  className?: string;
}) {
  const text = title?.trim();
  return text ? (
    <span className={className}>{text}</span>
  ) : (
    <span className={cn('text-muted-foreground', className)}>{NO_TITLE}</span>
  );
}

/**
 * The last sync of the record failed: a quiet mark, the message in a tooltip
 * and for screen readers. Never focusable itself, so it may sit inside a link.
 */
export function SyncWarning({
  error,
  className,
}: {
  error: string | null | undefined;
  className?: string;
}) {
  const message = error?.trim();
  if (!message) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn('inline-flex shrink-0 text-muted-foreground', className)}>
          <CircleAlert aria-hidden="true" className="size-3.5" />
          <span className="sr-only">The last sync failed: {message}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-80">The last sync failed: {message}</TooltipContent>
    </Tooltip>
  );
}
