import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { workItemsQuery } from '@/api/page-queries';
import { boardQuery } from '@/api/queries';
import { ProjectPage } from '@/features/projects/project-page';
import { ProjectsPage } from '@/features/projects/projects-page';
import { TicketPage } from '@/features/ticket/ticket-page';
import { WorkItemPage } from '@/features/work/work-item-page';
import { workItemIdOf } from '@/lib/board';
import { PendingPage } from './root';

// The pages of the work model, in one chunk: projects, a project, a work item, a ticket.

export function ProjectsRoute(): ReactNode {
  return <ProjectsPage />;
}

export function ProjectRoute(): ReactNode {
  const { id } = useParams({ from: '/p/$id' });
  return <ProjectPage key={id} id={id} />;
}

export function WorkItemRoute(): ReactNode {
  const { id } = useParams({ from: '/w/$id' });
  return <WorkItemPage key={id} id={id} />;
}

/**
 * `/t/<ticket>`: the ticket's work item page when Vitrine knows the key (from
 * the board's cards, else the list of work items); the old page of sessions
 * by ticket name otherwise.
 */
export function TicketRoute(): ReactNode {
  const { ticket } = useParams({ from: '/t/$ticket' });
  const board = useQuery(boardQuery);
  const fromBoard = workItemIdOf(board.data?.sessions ?? [], ticket);
  const list = useQuery({ ...workItemsQuery, enabled: board.isFetched && !fromBoard });
  const wanted = ticket.trim().toUpperCase();
  const id =
    fromBoard ??
    list.data?.workItems.find((w) => w.key.trim().toUpperCase() === wanted)?.id ??
    null;
  if (id) return <WorkItemPage key={id} id={id} />;
  if (!board.isFetched || (list.isPending && list.fetchStatus !== 'idle')) return <PendingPage />;
  return <TicketPage key={ticket} ticket={ticket} />;
}
