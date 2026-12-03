import type { PullRequestRef, WorkItemRef } from '@shared/types';
import { GitBranch } from 'lucide-react';
import type { ReactElement } from 'react';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { pullRequestChips, pullRequestLabel, syncProblem, workItemChips } from '@/lib/work-status';
import { RecordTitle, StatusChips, TRACKER } from './work-chips';

// A preview of a pull request or a work item where a link to one appears: the title, where it
// stands, and why the last sync failed. Pages that load lazily use these; the board does not.

type PullRequestPreview = PullRequestRef & {
  sourceBranch?: string | null;
  targetBranch?: string | null;
  syncError?: string | null;
};

type WorkItemPreview = WorkItemRef & {
  type?: string | null;
  syncError?: string | null;
};

function SyncLine({ error }: { error: string | null }) {
  if (!error) return null;
  return <p className="mt-2 text-muted-foreground text-xs">The last sync failed: {error}</p>;
}

/** Hovering or focusing the link shows the pull request's title, state, CI, review and branches. */
export function PullRequestHover({
  pr,
  children,
}: {
  pr: PullRequestPreview;
  /** The link to the pull request: the hover card's trigger. */
  children: ReactElement;
}) {
  return (
    <HoverCard openDelay={350} closeDelay={120}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent align="start" className="w-80">
        <p className="text-muted-foreground text-xs">
          {pr.repoPath} <span className="tabular-nums">{pullRequestLabel(pr)}</span>
        </p>
        <RecordTitle title={pr.title} className="mt-0.5 block font-medium leading-5" />
        <StatusChips chips={pullRequestChips(pr)} className="mt-2" />
        {pr.sourceBranch && (
          <p className="mt-2 flex min-w-0 items-center gap-1 text-muted-foreground text-xs">
            <GitBranch aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">
              {pr.sourceBranch}
              {pr.targetBranch && ` into ${pr.targetBranch}`}
            </span>
          </p>
        )}
        <SyncLine error={syncProblem(pr)} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** Hovering or focusing the link shows the work item's title, state, type and tracker. */
export function WorkItemHover({
  item,
  children,
}: {
  item: WorkItemPreview;
  children: ReactElement;
}) {
  return (
    <HoverCard openDelay={350} closeDelay={120}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent align="start" className="w-80">
        <p className="text-muted-foreground text-xs">
          <span className="font-medium text-foreground">{item.key}</span> in {TRACKER[item.tracker]}
        </p>
        <RecordTitle title={item.title} className="mt-0.5 block font-medium leading-5" />
        <StatusChips chips={workItemChips(item)} className="mt-2" />
        <SyncLine error={syncProblem(item)} />
      </HoverCardContent>
    </HoverCard>
  );
}
