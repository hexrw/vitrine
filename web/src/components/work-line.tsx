import type { LinkedPullRequest, LinkedWorkItem, SessionCard } from '@shared/types';
import { Link } from '@tanstack/react-router';
import { GitPullRequest } from 'lucide-react';
import { isHttpUrl } from '@/lib/files';
import { cn } from '@/lib/utils';
import { pullRequestLabel } from '@/lib/work-status';
import { PullRequestChips, RecordTitle, WorkItemChips } from './work-chips';
import { PullRequestHover, WorkItemHover } from './work-hover';

/** A work item's key (to its page), its title and where it stands; a preview on hover. */
export function WorkItemBadge({ item, className }: { item: LinkedWorkItem; className?: string }) {
  return (
    <span className={cn('inline-flex min-w-0 max-w-full items-center gap-1.5', className)}>
      <WorkItemHover item={item}>
        <Link
          to="/w/$id"
          params={{ id: item.id }}
          className="shrink-0 font-medium text-foreground no-underline hover:underline"
        >
          {item.key}
        </Link>
      </WorkItemHover>
      <RecordTitle
        title={item.title}
        className="min-w-0 max-w-[22rem] truncate text-muted-foreground"
      />
      <WorkItemChips item={item} />
    </span>
  );
}

/** A pull request's number (to the forge), its title and its chips; a preview on hover. */
export function PullRequestBadge({ pr, className }: { pr: LinkedPullRequest; className?: string }) {
  const label = (
    <>
      <GitPullRequest aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      <span className="tabular-nums">{pullRequestLabel(pr)}</span>
    </>
  );
  return (
    <span className={cn('inline-flex min-w-0 max-w-full items-center gap-1.5', className)}>
      <PullRequestHover pr={pr}>
        {isHttpUrl(pr.url) ? (
          <a
            href={pr.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground no-underline hover:underline"
          >
            {label}
          </a>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 font-medium">{label}</span>
        )}
      </PullRequestHover>
      <RecordTitle
        title={pr.title}
        className="min-w-0 max-w-[22rem] truncate text-muted-foreground"
      />
      <PullRequestChips pr={pr} />
    </span>
  );
}

/** The session's own ticket and the pull requests it owns or opened, each where it stands. */
export function SessionWorkLine({
  card,
  className,
}: {
  card: SessionCard | undefined;
  className?: string;
}) {
  const items = (card?.workItems ?? []).filter((w) => w.link.main);
  const prs = (card?.pullRequests ?? []).filter((p) => p.link.main || p.link.created).slice(0, 3);
  if (items.length + prs.length === 0) return null;
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 text-xs', className)}>
      {items.map((w) => (
        <WorkItemBadge key={w.id} item={w} />
      ))}
      {prs.map((pr) => (
        <PullRequestBadge key={pr.id} pr={pr} />
      ))}
    </div>
  );
}
