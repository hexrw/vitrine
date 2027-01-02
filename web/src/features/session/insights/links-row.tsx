import type { LinkedPullRequest, LinkedWorkItem, SessionLink } from '@shared/types';
import { GitPullRequest } from 'lucide-react';
import { PullRequestChips, prNumber, RecordTitle } from '@/components/work-chips';
import { PullRequestHover } from '@/components/work-hover';
import { WorkItemBadge } from '@/components/work-line';
import { isHttpUrl } from '@/lib/files';
import { linkStrength } from '@/lib/work-status';

/** How the session relates to it, in a word. */
function relation(link: SessionLink, pr: boolean): string {
  const strength = linkStrength(link);
  if (strength === 'main') return 'Its own';
  if (pr && link.created) return 'Opened here';
  return strength === 'mention' ? 'Mentioned' : 'Linked';
}

const ROW = 'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm';
const WHAT = 'w-24 shrink-0 text-muted-foreground text-xs';

/** One pull request: how it relates, its number and title (to the forge), and its chips. */
export function PullRequestLine({ pr }: { pr: LinkedPullRequest }) {
  const label = (
    <>
      <span className="font-semibold tabular-nums">{prNumber(pr)}</span>{' '}
      <RecordTitle title={pr.title} className="text-muted-foreground" />
    </>
  );
  return (
    <li className={ROW}>
      <span className={WHAT}>{relation(pr.link, true)}</span>
      <GitPullRequest aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <PullRequestHover pr={pr}>
        {isHttpUrl(pr.url) ? (
          <a
            href={pr.url}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-0 flex-1 truncate text-foreground no-underline hover:underline"
          >
            {label}
          </a>
        ) : (
          <span className="min-w-0 flex-1 truncate">{label}</span>
        )}
      </PullRequestHover>
      <PullRequestChips pr={pr} className="flex-nowrap" />
    </li>
  );
}

/**
 * The session's tickets and pull requests, its own first: what the overview's line counts.
 * The same lists the server links to the session, so every count on the page agrees.
 */
export function LinksBody({
  workItems,
  pullRequests,
}: {
  workItems: readonly LinkedWorkItem[];
  pullRequests: readonly LinkedPullRequest[];
}) {
  return (
    // Beside each other where the page has the room, not the window: the sessions list takes some.
    <div className="@container">
      <div className="grid gap-4 @2xl:grid-cols-2 @2xl:gap-8">
        {workItems.length > 0 && (
          <section aria-label="Tickets" className="min-w-0">
            <h4 className="mb-1 font-semibold text-muted-foreground text-sm">
              Tickets <span className="tabular-nums">{workItems.length}</span>
            </h4>
            <ul className="grid divide-y">
              {workItems.map((w) => (
                <li key={w.id} className={ROW}>
                  <span className={WHAT}>{relation(w.link, false)}</span>
                  <WorkItemBadge item={w} className="min-w-0 flex-1" />
                </li>
              ))}
            </ul>
          </section>
        )}
        {pullRequests.length > 0 && (
          <section aria-label="Pull requests" className="min-w-0">
            <h4 className="mb-1 font-semibold text-muted-foreground text-sm">
              Pull requests <span className="tabular-nums">{pullRequests.length}</span>
            </h4>
            <ul className="grid divide-y">
              {pullRequests.map((pr) => (
                <PullRequestLine key={pr.id} pr={pr} />
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
