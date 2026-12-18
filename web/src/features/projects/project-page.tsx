import type { ProjectResponse, PullRequestSummary, WorkItemSummary } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ExternalLink, GitPullRequest, LayoutGrid, Shapes } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { ApiError } from '@/api/client';
import { projectQuery } from '@/api/queries';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { SessionLine } from '@/components/session-line';
import { Button } from '@/components/ui/button';
import {
  PullRequestChips,
  prNumber,
  RecordTitle,
  SyncWarning,
  WorkItemChips,
} from '@/components/work-chips';
import { PullRequestHover, WorkItemHover } from '@/components/work-hover';
import { PageError } from '@/features/errors/error-page';
import { GoneWays } from '@/features/errors/gone-ways';
import { ChangeIconButton } from '@/features/icons/change-icon-button';
import { IconPickerHost, openIconPicker } from '@/features/icons/picker-host';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { fileUrl } from '@/lib/files';
import { ago } from '@/lib/format';
import { PROJECTS } from '@/lib/glossary';
import { ERRORS } from '@/lib/glossary-errors';
import { ROW_MENU } from '@/lib/glossary-menus';
import { lastActive, sessionName } from '@/lib/names';
import { PageSkeleton } from '@/routes/root';
import { ProjectSectionsPart } from './project-sections';
import { projectPlace } from './projects-page';
import { TicketSourcesSection } from './ticket-sources';

const LIST =
  'divide-y overflow-hidden rounded-2xl bg-card border border-black/[0.06] dark:border-white/[0.08]';
const HEADING = 'mb-3 font-semibold text-[0.9375rem] tracking-[-0.01em]';
const SESSIONS_SHOWN = 10;
const ROWS_SHOWN = 8;

function forgeUrl(project: ProjectResponse['project']): string | null {
  if (project.forge === 'github' || project.forge === 'gitlab') {
    return project.forgeHost && project.repoPath
      ? `https://${project.forgeHost}/${project.repoPath}`
      : null;
  }
  return null;
}

/** The newest pictures its sessions published, newest first, each leading to its session. */
function NewestEvidence({ project }: { project: ProjectResponse }) {
  const shots = [...project.sessions]
    .filter((s) => s.covers.length > 0)
    .sort((a, b) => b.lastItemAt - a.lastItemAt)
    .flatMap((s) => s.covers.slice(0, 2).map((key) => ({ key, session: s })))
    .slice(0, 8);
  if (shots.length === 0) return null;
  return (
    <section aria-labelledby="project-evidence" className="mt-6">
      <h2 id="project-evidence" className={HEADING}>
        Newest evidence
      </h2>
      <ul className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:thin]">
        {shots.map(({ key, session }) => (
          <li key={key} className="w-44 shrink-0 snap-start sm:w-52">
            <Link
              to="/s/$id"
              params={{ id: session.id }}
              className="press grid gap-1.5 rounded-xl text-foreground no-underline outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span className="block aspect-[16/10] overflow-hidden rounded-xl bg-muted ring-1 ring-black/[0.06] dark:ring-white/[0.08]">
                <img
                  src={fileUrl(key)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover object-top"
                />
              </span>
              <span className="truncate text-[0.8125rem]">{sessionName(session)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WorkItemRow({ item, now }: { item: WorkItemSummary; now: number }) {
  return (
    <li>
      <WorkItemHover item={item}>
        <Link
          to="/w/$id"
          params={{ id: item.id }}
          className="flex min-h-11 items-center gap-3 px-4 py-2 text-foreground no-underline outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          <span className="shrink-0 font-medium tabular-nums">{item.key}</span>
          <RecordTitle
            title={item.title}
            className="min-w-0 flex-1 truncate text-muted-foreground"
          />
          <SyncWarning error={item.syncError} />
          <WorkItemChips item={item} className="flex-nowrap max-sm:hidden" />
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {item.sessions} {item.sessions === 1 ? 'session' : 'sessions'}
          </span>
          <span className="w-16 shrink-0 text-right text-muted-foreground text-xs max-sm:hidden">
            {item.lastActiveAt ? ago(item.lastActiveAt, now) : '–'}
          </span>
        </Link>
      </WorkItemHover>
    </li>
  );
}

function PullRequestRow({ pr }: { pr: PullRequestSummary }) {
  return (
    <li className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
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
      {pr.workItems.length > 0 && (
        <span className="shrink-0 text-muted-foreground text-xs">
          {pr.workItems.map((w) => w.key).join(', ')}
        </span>
      )}
    </li>
  );
}

function Capped<T>({
  list,
  render,
  noun,
}: {
  list: readonly T[];
  render: (item: T) => ReactNode;
  noun: string;
}) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className={LIST}>{(all ? list : list.slice(0, ROWS_SHOWN)).map(render)}</ul>
      {list.length > ROWS_SHOWN && (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer' : `Show all ${list.length} ${noun}`}
        </Button>
      )}
    </>
  );
}

/**
 * One project: where it lives, its newest evidence, its sessions (running
 * ones first), its tickets and its pull requests. Titles and
 * states of tickets and pull requests show once the provider sync has read them.
 */
export function ProjectPage({ id }: { id: string }) {
  const now = useNow();
  const { data, error, refetch, isFetching } = useQuery(projectQuery(id));
  const [allSessions, setAllSessions] = useState(false);
  const gone = error instanceof ApiError && error.notFound;
  useDocumentTitle(data?.project.name ?? (gone ? ERRORS.gone.project.title : null));
  const projects = [
    <Link key="projects" to="/projects">
      {PROJECTS}
    </Link>,
  ];

  if (!data) {
    return (
      <PageFrame crumb="Project" underBoard={false} parents={projects}>
        {error ? (
          <PageError
            error={error}
            thing="project"
            retrying={isFetching}
            onTryAgain={() => void refetch()}
            goneActions={
              <GoneWays
                list={
                  <Button asChild variant="outline" className="text-foreground">
                    <Link to="/projects">{PROJECTS}</Link>
                  </Button>
                }
              />
            }
          />
        ) : (
          <PageSkeleton />
        )}
      </PageFrame>
    );
  }

  const { project } = data;
  const url = forgeUrl(project);
  const live = data.sessions.filter((s) => s.status !== 'ended');
  const sessions = [...data.sessions].sort(
    (a, b) =>
      Number(b.status !== 'ended') - Number(a.status !== 'ended') || lastActive(b) - lastActive(a),
  );
  const shown = allSessions ? sessions : sessions.slice(0, SESSIONS_SHOWN);

  const iconTarget = {
    kind: 'project' as const,
    id: project.id,
    label: project.name,
    seed: project.name,
    icon: project.icon ?? null,
  };
  return (
    <PageFrame
      crumb={project.name}
      underBoard={false}
      parents={projects}
      actions={
        <>
          {url && (
            <Button asChild variant="outline" size="sm">
              <a href={url} target="_blank" rel="noopener noreferrer" className="no-underline">
                <ExternalLink aria-hidden="true" />
                <span className="max-sm:sr-only">
                  {project.forge === 'gitlab' ? 'GitLab' : 'GitHub'}
                </span>
              </a>
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <Link to="/everything" search={{ project: project.name }} className="no-underline">
              <LayoutGrid aria-hidden="true" />
              <span className="max-sm:sr-only">Show on the board</span>
            </Link>
          </Button>
          <Button variant="outline" size="sm" onClick={() => openIconPicker(iconTarget)}>
            <Shapes aria-hidden="true" />
            <span className="max-sm:sr-only">{ROW_MENU.changeIcon}</span>
          </Button>
        </>
      }
    >
      <IconPickerHost />
      <div className="flex items-center gap-3">
        <ChangeIconButton target={iconTarget} />
        <PageTitle className="min-w-0">{project.name}</PageTitle>
      </div>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-sm">
        <span className="break-all">{projectPlace(project)}</span>
        <span className="font-medium text-foreground">
          {data.sessions.length === 1 ? '1 session' : `${data.sessions.length} sessions`}
        </span>
        {live.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-busy" />
            {live.length} not ended
          </span>
        )}
        {project.roots.length > 1 && <span>{project.roots.length} folders and worktrees</span>}
      </p>

      <NewestEvidence project={data} />

      <section aria-labelledby="project-sessions" className="mt-6">
        <h2 id="project-sessions" className={HEADING}>
          Sessions <span className="font-normal text-muted-foreground">{data.sessions.length}</span>
        </h2>
        {sessions.length === 0 ? (
          <p className="text-muted-foreground">No session has run here yet.</p>
        ) : (
          <>
            <ul className={LIST}>
              {shown.map((session) => (
                <SessionLine key={session.id} session={session} now={now} showProject={false} />
              ))}
            </ul>
            {sessions.length > SESSIONS_SHOWN && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-2"
                onClick={() => setAllSessions((a) => !a)}
              >
                {allSessions ? 'Show fewer' : `Show all ${sessions.length} sessions`}
              </Button>
            )}
          </>
        )}
      </section>

      <div className="mt-8 grid items-start gap-6 xl:grid-cols-2">
        <section aria-labelledby="project-tickets" className="min-w-0">
          <h2 id="project-tickets" className={HEADING}>
            Tickets{' '}
            <span className="font-normal text-muted-foreground">{data.workItems.length}</span>
          </h2>
          {data.workItems.length > 0 ? (
            <Capped
              list={data.workItems}
              noun="tickets"
              render={(item) => <WorkItemRow key={item.id} item={item} now={now} />}
            />
          ) : (
            <p className="rounded-2xl border border-dashed px-4 py-3 text-muted-foreground">
              No ticket mentioned by its sessions.
            </p>
          )}
        </section>
        <section aria-labelledby="project-prs" className="min-w-0">
          <h2 id="project-prs" className={HEADING}>
            Pull requests{' '}
            <span className="font-normal text-muted-foreground">{data.pullRequests.length}</span>
          </h2>
          {data.pullRequests.length > 0 ? (
            <Capped
              list={data.pullRequests}
              noun="pull requests"
              render={(pr) => <PullRequestRow key={pr.id} pr={pr} />}
            />
          ) : (
            <p className="rounded-2xl border border-dashed px-4 py-3 text-muted-foreground">
              No pull request opened or mentioned yet.
            </p>
          )}
        </section>
      </div>

      <TicketSourcesSection project={project.id} />
      <ProjectSectionsPart project={project.id} name={project.name} />
    </PageFrame>
  );
}
