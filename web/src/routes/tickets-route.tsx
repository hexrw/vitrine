import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { TicketsPage } from '@/features/tickets/tickets-page';
import type { TicketsSearch } from '@/lib/route-search';

/** `/p/<id>/tickets`: a project's tickets by status, the source, the view and the filter in the address. */
export function TicketsRoute(): ReactNode {
  const { id } = useParams({ from: '/p/$id/tickets' });
  const search = useSearch({ from: '/p/$id/tickets' });
  const navigate = useNavigate({ from: '/p/$id/tickets' });
  const change = (patch: Partial<TicketsSearch>) =>
    void navigate({
      search: (old) => ({ ...old, ...patch, ...('q' in patch ? { q: patch.q || undefined } : {}) }),
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });
  return <TicketsPage key={id} id={id} search={search} onSearch={change} />;
}
