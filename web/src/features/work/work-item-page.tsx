import type { PullRequest } from '@shared/types';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ExternalLink, GitPullRequest, SearchX } from 'lucide-react';
import { ApiError } from '@/api/client';
import { projectsQuery, sessionQuery, workItemQuery } from '@/api/queries';
import { EmptyState } from '@/components/empty-state';
import { KindCounts } from '@/components/kind-counts';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { SessionLine } from '@/components/session-line';
import { Button } from '@/components/ui/button';
import {
  PullRequestChips,
  prNumber,
  RecordTitle,
  SyncWarning,
  TRACKER,
  WorkItemChips,
} from '@/components/work-chips';
import { PullRequestHover } from '@/components/work-hover';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { isHttpUrl } from '@/lib/files';
import { ago } from '@/lib/format';
import { MENTIONS, PROJECTS } from '@/lib/glossary';
import { type Counts, totalCount } from '@/lib/kinds';
import { lastActive } from '@/lib/names';
import { projectOfTicket, ticketSeed } from '@/lib/new-session';
import { linkStrength, syncProblem } from '@/lib/work-status';
import { PageSkeleton } from '@/routes/root';
import { useExhibitKeys } from '../session/use-exhibit-keys';
import { NewSessionButton } from '../terminal/new-session-button';
import { TicketSession } from '../ticket/ticket-page';

const LIST =
  'divide-y overflow-hidden rounded-2xl bg-card border border-black/[0.06] dark:border-white/[0.08]';

export function PullRequestLine({ pr }: { pr: PullRequest }) {
  return (
    <li className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
      <GitPullRequest aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <PullRequestHover pr={pr}>
        <a
          href={pr.url}
          target="_blank"
          rel="noopener noreferrer"
          className="min-w-0 flex-1 truncate text-foreground no-underline hover:underline"
        >
          <span className="font-medium tabular-nums">{prNumber(pr)}</span>{' '}
          <RecordTitle title={pr.title} />
        </a>
      </PullRequestHover>
      <SyncWarning error={pr.syncError} />
      <PullRequestChips pr={pr} />
      {pr.sourceBranch && (
        <span className="max-w-56 truncate text-muted-foreground text-xs max-md:hidden">
          {pr.sourceBranch}
        </span>
      )}
    </li>
  );
}

/**
 * One work item (a ticket or an issue): what the tracker says about it when
 * the sync has read it, the sessions that worked on it, its pull requests, and
 * the evidence across those sessions. Titles and states stay empty until the
 * provider sync reads them; the page says so instead of showing blanks.
 */
export function WorkItemPage({ id }: { id: string }) {
  useExhibitKeys();
  const now = useNow();
  const { data, error, refetch, isFetching } = useQuery(workItemQuery(id));
  const projects = useQuery(projectsQuery).data?.projects ?? [];
  const missing = error instanceof ApiError && error.notFound;
  useDocumentTitle(data ? data.workItem.key : missing ? 'No such ticket' : null);
  const all = data?.sessions ?? [];
  // The sessions that work on it (their own ticket, or linked by more than a mention) and their
  // evidence; those whose transcript only names it are listed apart, without their evidence.
  const sessions = all.filter((s) => linkStrength(s.link) !== 'mention');
  const mentions = all.filter((s) => linkStrength(s.link) === 'mention');
  const withEvidence = sessions.filter((s) => totalCount(s.counts) > 0);
  const details = useQueries({ queries: withEvidence.map((s) => sessionQuery(s.id)) });

  if (!data) {
    const gone = error instanceof ApiError && error.notFound;
    return (
      <PageFrame crumb="Ticket">
        {gone ? (
          <EmptyState page icon={SearchX} title="There is no such ticket">
            <p>Vitrine knows no work item under this address. The link may be cut short.</p>
          </EmptyState>
        ) : error ? (
          <EmptyState
            title="This ticket could not be opened"
            action={
              <Button
                variant="outline"
                size="sm"
                disabled={isFetching}
                onClick={() => void refetch()}
              >
                Try again
              </Button>
            }
          >
            <p>The server said: {error.message}</p>
          </EmptyState>
        ) : (
          <PageSkeleton />
        )}
      </PageFrame>
    );
  }

  const item = data.workItem;
  const counts: Counts = {};
  for (const s of sessions) {
    for (const [kind, n] of Object.entries(s.counts) as [keyof Counts, number][]) {
      counts[kind] = (counts[kind] ?? 0) + n;
    }
  }
  const newest = [...sessions].sort((a, b) => lastActive(b) - lastActive(a))[0];
  // Its project: the issue's repository, else the one project its sessions ran in; none when that
  // cannot be told (the New session dialog then asks rather than guess).
  const projectId = projectOfTicket(
    item.projectId,
    sessions.map((s) => s.projectId),
  );
  const projectName =
    sessions.find((s) => s.projectId === projectId)?.project ??
    projects.find((p) => p.id === projectId)?.name ??
    null;

  return (
    <PageFrame
      crumb={item.key}
      parents={
        projectId && projectName
          ? [
              <Link key="projects" to="/projects">
                {PROJECTS}
              </Link>,
              <Link key="project" to="/p/$id" params={{ id: projectId }}>
                {projectName}
              </Link>,
            ]
          : undefined
      }
      actions={
        <>
          {isHttpUrl(item.url) && (
            <Button asChild variant="outline" size="sm">
              <a href={item.url} target="_blank" rel="noopener noreferrer" className="no-underline">
                <ExternalLink aria-hidden="true" />
                <span className="max-sm:sr-only">Open in {TRACKER[item.tracker]}</span>
              </a>
            </Button>
          )}
          {/* A session for this ticket: the dialog opens here, its project and ticket set; with
              no session working on it, the one project every session mentioning it ran in. */}
          <NewSessionButton
            seed={ticketSeed(
              item.key,
              item.title,
              projectOfTicket(
                item.projectId,
                sessions.map((s) => s.projectId),
                mentions.map((s) => s.projectId),
              ),
            )}
          />
        </>
      }
    >
      <PageTitle>
        <span className="mr-2">{item.key}</span>
        <RecordTitle title={item.title} className={item.title ? undefined : 'font-normal'} />
      </PageTitle>
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground text-sm">
        <WorkItemChips item={item} />
        <span>{TRACKER[item.tracker]}</span>
        {syncProblem(item) && (
          <span className="inline-flex items-center gap-1">
            <SyncWarning error={item.syncError} />
            <span>The last sync failed</span>
          </span>
        )}
        {item.scope && <span>{item.scope}</span>}
        <span className="font-medium text-foreground">
          {sessions.length === 1 ? '1 session' : `${sessions.length} sessions`}
        </span>
        {newest && <span>Active {ago(lastActive(newest), now)}</span>}
        {totalCount(counts) > 0 && <KindCounts counts={counts} />}
        {!item.fetchedAt && <span>Title and state arrive once the tracker is synced.</span>}
      </p>

      <div className="mt-6 grid items-start gap-6 xl:grid-cols-2">
        <section aria-labelledby="work-sessions" className="min-w-0">
          <h2 id="work-sessions" className="mb-3 font-semibold text-[0.9375rem] tracking-[-0.01em]">
            Sessions <span className="font-normal text-muted-foreground">{sessions.length}</span>
          </h2>
          {sessions.length > 0 ? (
            <ul className={LIST}>
              {[...sessions]
                .sort((a, b) => lastActive(b) - lastActive(a))
                .map((s) => (
                  <SessionLine key={s.id} session={s} now={now} />
                ))}
            </ul>
          ) : (
            <p className="rounded-2xl border border-dashed px-4 py-3 text-muted-foreground">
              No session has worked on it.
            </p>
          )}
          {mentions.length > 0 && (
            <>
              <h3
                id="work-mentions"
                className="mt-6 mb-3 font-semibold text-[0.9375rem] tracking-[-0.01em]"
              >
                {MENTIONS}{' '}
                <span className="font-normal text-muted-foreground">{mentions.length}</span>
              </h3>
              <p className="-mt-2 mb-3 text-muted-foreground text-sm">
                Their transcripts name {item.key}; their evidence is about other work.
              </p>
              <ul className={LIST} aria-labelledby="work-mentions">
                {[...mentions]
                  .sort((a, b) => lastActive(b) - lastActive(a))
                  .map((s) => (
                    <SessionLine key={s.id} session={s} now={now} counts={false} />
                  ))}
              </ul>
            </>
          )}
        </section>
        <section aria-labelledby="work-prs" className="min-w-0">
          <h2 id="work-prs" className="mb-3 font-semibold text-[0.9375rem] tracking-[-0.01em]">
            Pull requests{' '}
            <span className="font-normal text-muted-foreground">{data.pullRequests.length}</span>
          </h2>
          {data.pullRequests.length > 0 ? (
            <ul className={LIST}>
              {data.pullRequests.map((pr) => (
                <PullRequestLine key={pr.id} pr={pr} />
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl border border-dashed px-4 py-3 text-muted-foreground">
              No pull request carries it yet.
            </p>
          )}
        </section>
      </div>

      {withEvidence.length > 0 && (
        <section aria-labelledby="work-evidence" className="mt-8">
          <h2 id="work-evidence" className="font-semibold text-[0.9375rem] tracking-[-0.01em]">
            Evidence <span className="font-normal text-muted-foreground">{totalCount(counts)}</span>
          </h2>
          {withEvidence.map((session, i) => (
            <TicketSession key={session.id} card={session} detail={details[i]} />
          ))}
        </section>
      )}
    </PageFrame>
  );
}
