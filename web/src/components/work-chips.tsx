import type {
  CiState,
  PullRequestRef,
  PullRequestState,
  ReviewState,
  StateCategory,
  Tracker,
  WorkItemRef,
} from '@shared/types';
import { cn } from '@/lib/utils';

const CHIP =
  'inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-full px-2 font-medium text-[11px]';

const GOOD = 'bg-busy/15 text-[#1c6b33] dark:text-[#7ee2a0]';
const BAD = 'bg-destructive/12 text-destructive';
const ON = 'bg-tint text-tint-ink';
const PLAIN = 'bg-fill text-muted-foreground';
const MERGED = 'bg-foreground/[0.08] text-foreground';

const PR: Record<PullRequestState, { label: string; tone: string }> = {
  open: { label: 'Open', tone: ON },
  draft: { label: 'Draft', tone: PLAIN },
  merged: { label: 'Merged', tone: MERGED },
  closed: { label: 'Closed', tone: PLAIN },
};

const CI: Record<CiState, { label: string; tone: string }> = {
  pending: { label: 'CI pending', tone: PLAIN },
  running: { label: 'CI running', tone: ON },
  passed: { label: 'CI green', tone: GOOD },
  failed: { label: 'CI failed', tone: BAD },
  canceled: { label: 'CI canceled', tone: PLAIN },
};

const REVIEW: Record<ReviewState, { label: string; tone: string }> = {
  approved: { label: 'Approved', tone: GOOD },
  changes_requested: { label: 'Changes asked', tone: BAD },
  review_required: { label: 'Review needed', tone: PLAIN },
};

const STATE: Record<StateCategory, string> = {
  todo: PLAIN,
  in_progress: ON,
  done: GOOD,
};

export const TRACKER: Record<Tracker, string> = {
  jira: 'Jira',
  github: 'GitHub',
  gitlab: 'GitLab',
  linear: 'Linear',
  other: 'Tracker',
  none: 'Vitrine only',
  unknown: 'Tracker unknown',
};

/** A pull request's state, CI and review, each a chip when the provider sync has said. */
export function PullRequestChips({
  pr,
  className,
}: {
  pr: Pick<PullRequestRef, 'state' | 'ciState' | 'reviewState'>;
  className?: string;
}) {
  const chips = [
    pr.state ? PR[pr.state] : null,
    pr.ciState ? CI[pr.ciState] : null,
    pr.reviewState && pr.state !== 'merged' && pr.state !== 'closed'
      ? REVIEW[pr.reviewState]
      : null,
  ].filter((c) => c !== null);
  if (chips.length === 0) return null;
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {chips.map((c) => (
        <span key={c.label} className={cn(CHIP, c.tone)}>
          {c.label}
        </span>
      ))}
    </span>
  );
}

/** A work item's state in the tracker's own word, toned by where it stands. */
export function WorkItemStateChip({
  item,
  className,
}: {
  item: Pick<WorkItemRef, 'state' | 'stateCategory'>;
  className?: string;
}) {
  if (!item.state) return null;
  return (
    <span className={cn(CHIP, item.stateCategory ? STATE[item.stateCategory] : PLAIN, className)}>
      {item.state}
    </span>
  );
}

/** "#123" on GitHub, "!123" on GitLab. */
export const prNumber = (pr: Pick<PullRequestRef, 'forge' | 'number'>) =>
  `${pr.forge === 'gitlab' ? '!' : '#'}${pr.number}`;
