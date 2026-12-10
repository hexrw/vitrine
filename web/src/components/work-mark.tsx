import type { PullRequestRef, WorkItemRef } from '@shared/types';
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  pullRequestChips,
  pullRequestLabel,
  pullRequestSentence,
  type StatusChip,
  type Tone,
  workItemChips,
} from '@/lib/work-status';

// The chips and marks the board's first paint needs: each tone's colours, a pull request's
// compact mark and a ticket's state. work-chips.tsx has the rest.

const CHIP =
  'inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-full px-2 font-medium text-[0.6875rem] leading-none';

export const TONE_CLASS: Record<Tone, string> = {
  neutral: 'bg-fill text-muted-foreground',
  accent: 'bg-tint text-tint-ink',
  good: 'bg-busy/15 text-[#1c6b33] dark:text-[#7ee2a0]',
  bad: 'bg-destructive/12 text-destructive',
  done: 'bg-foreground/[0.08] text-foreground',
  outline: 'border border-border text-muted-foreground',
};

/** The colour of a tone used as text alone (an icon, a number), for the most compact places. */
export const TONE_INK: Record<Tone, string> = {
  neutral: 'text-muted-foreground',
  accent: 'text-tint-ink',
  good: 'text-[#1c6b33] dark:text-[#7ee2a0]',
  bad: 'text-destructive',
  done: 'text-foreground',
  outline: 'text-muted-foreground',
};

export function StatusChips({ chips, className }: { chips: StatusChip[]; className?: string }) {
  if (chips.length === 0) return null;
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {chips.map((c) => (
        <span key={c.key} className={cn(CHIP, TONE_CLASS[c.tone])}>
          {c.label}
        </span>
      ))}
    </span>
  );
}

/** The state alone (no type): where a line has room for one chip. */
export function WorkItemStateChip({
  item,
  className,
}: {
  item: Pick<WorkItemRef, 'state' | 'stateCategory'>;
  className?: string;
}) {
  return (
    <StatusChips
      chips={workItemChips({ state: item.state, stateCategory: item.stateCategory })}
      className={className}
    />
  );
}

const PR_ICON = {
  open: GitPullRequest,
  draft: GitPullRequestDraft,
  merged: GitMerge,
  closed: GitPullRequestClosed,
} as const;

/**
 * The most compact mark of a pull request, for a card's line of facts: its
 * icon and number in its state's colour, a dot when CI failed or passed. The
 * full state is in words for screen readers and in the title.
 */
export function PullRequestMark({
  pr,
  iconOnly = false,
  className,
}: {
  pr: Pick<PullRequestRef, 'forge' | 'number' | 'state' | 'ciState' | 'reviewState' | 'title'>;
  /** Without the number, where there is room for an icon only (the sidebar). */
  iconOnly?: boolean;
  className?: string;
}) {
  const chips = pullRequestChips(pr);
  const state = chips.find((c) => c.key === 'state');
  const ci = chips.find((c) => c.key === 'ci');
  const Icon = pr.state ? PR_ICON[pr.state] : GitPullRequest;
  const sentence = pullRequestSentence(pr);
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-0.5', className)}
      title={pr.title ? `${sentence}. ${pr.title}` : sentence}
    >
      <Icon aria-hidden="true" className={cn('size-3', state && TONE_INK[state.tone])} />
      {!iconOnly && <span aria-hidden="true">{pullRequestLabel(pr)}</span>}
      {ci && (ci.tone === 'bad' || ci.tone === 'good') && (
        <span
          aria-hidden="true"
          className={cn(
            'ml-0.5 size-1.5 rounded-full',
            ci.tone === 'bad' ? 'bg-destructive' : 'bg-busy',
          )}
        />
      )}
      <span className="sr-only">{sentence}</span>
    </span>
  );
}
