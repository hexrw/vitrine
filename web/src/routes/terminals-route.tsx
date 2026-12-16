import { useParams, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { TerminalsPage } from '@/features/terminal/terminals-page';

export function TerminalsRoute(): ReactNode {
  const { id } = useParams({ from: '/sessions/{-$id}' });
  const { new: open, pane, ...seed } = useSearch({ from: '/sessions/{-$id}' });
  return (
    <TerminalsPage id={id ?? null} openNew={open === true ? seed : null} pane={pane ?? null} />
  );
}
