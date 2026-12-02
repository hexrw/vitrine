import { useParams } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { SessionPage } from '@/features/session/session-page';

export function SessionRoute(): ReactNode {
  const { id } = useParams({ from: '/s/$id' });
  // A new session is a new page: nothing carries over from the last one.
  return <SessionPage key={id} id={id} />;
}
