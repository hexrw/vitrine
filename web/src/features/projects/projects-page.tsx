import type { ProjectSummary } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { FolderKanban } from 'lucide-react';
import { projectsQuery, settingsQuery } from '@/api/queries';
import { EmptyState } from '@/components/empty-state';
import { IconMark } from '@/components/icon-mark';
import { PageFrame, PageTitle } from '@/components/page-frame';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useNow } from '@/hooks/use-now';
import { ago } from '@/lib/format';
import { cn } from '@/lib/utils';

const NUM = 'px-3 py-2.5 text-right tabular-nums whitespace-nowrap';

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
    <PageFrame crumb="Projects" underBoard={false}>
      <PageTitle>Projects</PageTitle>
      <p className="mt-1 text-muted-foreground">
        Each repository or folder sessions ran in, with what they worked on.
      </p>
      {!data ? (
        <div
          role="status"
          aria-label="Loading the projects"
          className="mt-6 grid gap-px overflow-hidden rounded-2xl"
        >
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-12 rounded-none" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <EmptyState icon={FolderKanban} title="No projects yet">
          <p>A project appears once a session runs in a folder.</p>
        </EmptyState>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-black/[0.06] bg-card dark:border-white/[0.08]">
          <table className="w-full min-w-[40rem] text-sm">
            <caption className="sr-only">Projects</caption>
            <thead>
              <tr className="text-muted-foreground text-xs">
                <th scope="col" className="w-2/5 px-4 pt-3 pb-2 text-left font-normal">
                  Project
                </th>
                <th scope="col" className="px-3 pt-3 pb-2 text-right font-normal">
                  Sessions
                </th>
                <th scope="col" className="px-3 pt-3 pb-2 text-right font-normal">
                  Not ended
                </th>
                <th scope="col" className="px-3 pt-3 pb-2 text-right font-normal">
                  Tickets
                </th>
                <th scope="col" className="px-3 pt-3 pb-2 text-right font-normal">
                  Pull requests
                </th>
                <th scope="col" className="px-4 pt-3 pb-2 text-right font-normal">
                  Active
                </th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id} className={cn('border-t', hidden.has(p.id) && 'opacity-60')}>
                  <th scope="row" className="max-w-0 px-4 py-2.5 text-left font-normal">
                    <Link
                      to="/p/$id"
                      params={{ id: p.id }}
                      className="inline-flex max-w-full items-center gap-2 font-medium text-foreground no-underline hover:underline"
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
                  <td className={NUM}>
                    {p.liveSessions > 0 ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-busy" />
                        {p.liveSessions}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </td>
                  <td className={NUM}>{p.workItems}</td>
                  <td className={NUM}>{p.pullRequests}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right text-muted-foreground">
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
