import type { ProjectSummary } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { FolderKanban } from 'lucide-react';
import { projectsQuery, settingsQuery } from '@/api/queries';
import { EmptyLine } from '@/components/empty-state';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { OwnMark } from '@/features/board/own-mark';
import { cardTint } from '@/features/terminal/session-card';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { EMPTY, SESSIONS_PAGE } from '@/lib/glossary';
import { projectMark } from '@/lib/icons';
import { cn } from '@/lib/utils';

/** A row's columns, its heading's too: the mark, the name, four counts, when it was last active. */
const COLUMNS =
  'grid min-w-0 grid-cols-[var(--session-icon)_minmax(0,1fr)_4.5rem_4.5rem_4rem_6rem_4.5rem] items-center gap-x-2 px-(--session-pad) phone:grid-cols-[var(--session-icon)_minmax(0,1fr)_auto_auto]';
const HEAD = 'p-0 text-right font-normal';
const NUM = 'p-0 text-right text-sm tabular-nums whitespace-nowrap';
const QUIET = 'text-muted-foreground';

/** Where the project lives: owner/repo on its forge, or the folder it is in. */
export function projectPlace(p: Pick<ProjectSummary, 'repoPath' | 'forgeHost' | 'roots'>): string {
  if (p.repoPath) return p.forgeHost ? `${p.forgeHost}/${p.repoPath}` : p.repoPath;
  const root = p.roots.find((r) => !r.worktree) ?? p.roots[0];
  return root ? root.path.replace(/^\/Users\/[^/]+/, '~') : 'A folder';
}

/**
 * Every project, most recently active first, each a card in its icon's colour as its sessions'
 * cards are: its sessions, work items and pull requests.
 */
export function ProjectsPage() {
  useDocumentTitle('Projects');
  const now = useNow();
  const { data } = useQuery(projectsQuery);
  const hidden = new Set(useQuery(settingsQuery).data?.settings.hiddenProjects ?? []);
  const projects = data?.projects ?? [];
  return (
    <PageFrame
      crumb="Projects"
      underBoard={false}
      ground="grouped"
      count={projects.length > 0 ? projects.length : undefined}
    >
      <PageTitle>Projects</PageTitle>
      {!data ? (
        <div
          role="status"
          aria-label="Loading the projects"
          className="grid gap-(--session-gap) pt-7 phone:pt-0"
        >
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-(--session-two-h) rounded-(--list-radius)" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <EmptyLine
          icon={FolderKanban}
          action={
            <Button asChild variant="outline" size="sm" className="no-underline">
              <Link to="/sessions/{-$id}" params={{ id: undefined }}>
                {SESSIONS_PAGE}
              </Link>
            </Button>
          }
        >
          {EMPTY.projects}
        </EmptyLine>
      ) : (
        <table className="block text-sm">
          <caption className="sr-only">Projects</caption>
          <thead className="block">
            <tr className={cn(COLUMNS, 'h-7 text-muted-foreground text-xs phone:hidden')}>
              <th scope="col" className="col-start-2 text-left font-normal">
                Project
              </th>
              <th scope="col" className={HEAD}>
                Sessions
              </th>
              <th scope="col" className={HEAD}>
                Not ended
              </th>
              <th scope="col" className={HEAD}>
                Tickets
              </th>
              <th scope="col" className={HEAD}>
                Pull requests
              </th>
              <th scope="col" className={HEAD}>
                Active
              </th>
            </tr>
          </thead>
          <tbody className="grid gap-(--session-gap)">
            {projects.map((p) => {
              const mark = projectMark(p);
              const off = hidden.has(p.id);
              return (
                <tr
                  key={p.id}
                  data-project-card={p.id}
                  style={cardTint(mark)}
                  className={cn(COLUMNS, 'session-card relative min-h-(--session-two-h)')}
                >
                  <td className="grid place-items-center p-0">
                    <OwnMark mark={mark} className="size-(--session-icon)" />
                  </td>
                  <th scope="row" className="min-w-0 p-0 text-left font-normal">
                    {/* The whole card leads to the project: the link's area is the card's. */}
                    <Link
                      to="/p/$id"
                      params={{ id: p.id }}
                      className={cn(
                        'block truncate font-[500] text-base leading-5 no-underline outline-none phone:leading-[1.375rem]',
                        'after:absolute after:inset-0 after:rounded-(--list-radius) focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset',
                        off ? 'text-muted-foreground' : 'text-foreground',
                      )}
                    >
                      {p.name}
                    </Link>
                    <span className="block truncate text-muted-foreground text-xs">
                      {projectPlace(p)}
                      {off && ' · hidden from the board'}
                    </span>
                  </th>
                  <td className={cn(NUM, 'phone:text-muted-foreground phone:text-xs')}>
                    {p.sessions}
                    {/* A phone's cards have no headings over them: the count says what it counts. */}
                    <span className="hidden phone:inline">
                      {p.sessions === 1 ? ' session' : ' sessions'}
                    </span>
                  </td>
                  <td className={cn(NUM, 'phone:hidden', p.liveSessions === 0 && QUIET)}>
                    {p.liveSessions}
                  </td>
                  <td className={cn(NUM, 'phone:hidden', p.workItems === 0 && QUIET)}>
                    {p.workItems}
                  </td>
                  <td className={cn(NUM, 'phone:hidden', p.pullRequests === 0 && QUIET)}>
                    {p.pullRequests}
                  </td>
                  <td className="fact whitespace-nowrap p-0 text-right">
                    {p.lastActiveAt ? ago(p.lastActiveAt, now) : '–'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </PageFrame>
  );
}
