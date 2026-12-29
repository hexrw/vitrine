import type { ProjectSummary } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { FolderKanban } from 'lucide-react';
import { projectsQuery, settingsQuery } from '@/api/queries';
import { EmptyLine } from '@/components/empty-state';
import { IconMark } from '@/components/icon-mark';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { EMPTY, SESSIONS_PAGE } from '@/lib/glossary';
import { cn } from '@/lib/utils';

const NUM = 'px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap';

/** Where the project lives: owner/repo on its forge, or the folder it is in. */
export function projectPlace(p: Pick<ProjectSummary, 'repoPath' | 'forgeHost' | 'roots'>): string {
  if (p.repoPath) return p.forgeHost ? `${p.forgeHost}/${p.repoPath}` : p.repoPath;
  const root = p.roots.find((r) => !r.worktree) ?? p.roots[0];
  return root ? root.path.replace(/^\/Users\/[^/]+/, '~') : 'A folder';
}

/** Every project, most recently active first: its sessions, work items and pull requests. */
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
      count={projects.length > 0 ? projects.length : undefined}
    >
      <PageTitle>Projects</PageTitle>
      {!data ? (
        <div role="status" aria-label="Loading the projects" className="grid gap-1">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-(--row-two-h)" />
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
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm phone:min-w-0">
            <caption className="sr-only">Projects</caption>
            <thead>
              <tr className="h-7 border-b text-muted-foreground text-xs">
                <th scope="col" className="w-2/5 px-1 text-left font-normal">
                  Project
                </th>
                <th scope="col" className="px-3 text-right font-normal">
                  Sessions
                </th>
                <th scope="col" className="px-3 text-right phone:hidden font-normal">
                  Not ended
                </th>
                <th scope="col" className="px-3 text-right phone:hidden font-normal">
                  Tickets
                </th>
                <th scope="col" className="px-3 text-right phone:hidden font-normal">
                  Pull requests
                </th>
                <th scope="col" className="px-1 text-right font-normal">
                  Active
                </th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr
                  key={p.id}
                  className={cn(
                    'h-(--row-two-h) hover:bg-fill',
                    hidden.has(p.id) && 'text-muted-foreground',
                  )}
                >
                  <th scope="row" className="max-w-0 px-1 text-left font-normal">
                    <Link
                      to="/p/$id"
                      params={{ id: p.id }}
                      data-touch=""
                      className="inline-flex max-w-full items-center gap-2 text-inherit no-underline hover:underline"
                    >
                      <IconMark icon={p.icon} label={p.name} seed={p.name} size="xs" />
                      <span className="truncate">{p.name}</span>
                    </Link>
                    <span className="block truncate text-muted-foreground text-xs">
                      {projectPlace(p)}
                      {hidden.has(p.id) && ' · hidden from the board'}
                    </span>
                  </th>
                  <td className={NUM}>{p.sessions}</td>
                  <td className={cn(NUM, 'phone:hidden')}>
                    {p.liveSessions > 0 ? (
                      p.liveSessions
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </td>
                  <td className={cn(NUM, 'phone:hidden')}>{p.workItems}</td>
                  <td className={cn(NUM, 'phone:hidden')}>{p.pullRequests}</td>
                  <td className="fact whitespace-nowrap px-1 text-right">
                    {p.lastActiveAt ? ago(p.lastActiveAt, now) : '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PageFrame>
  );
}
