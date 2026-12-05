import { useParams, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { TerminalsPage } from '@/features/terminal/terminals-page';

export function TerminalsRoute(): ReactNode {
  const { id } = useParams({ from: '/sessions/{-$id}' });
  const search = useSearch({ from: '/sessions/{-$id}' });
  return <TerminalsPage id={id ?? null} openNew={search.new === true} />;
}
