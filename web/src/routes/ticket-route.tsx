import { useParams } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { TicketPage } from '@/features/ticket/ticket-page';

export function TicketRoute(): ReactNode {
  const { ticket } = useParams({ from: '/t/$ticket' });
  return <TicketPage key={ticket} ticket={ticket} />;
}
