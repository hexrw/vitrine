import { useParams } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { TeamPage } from '@/features/team/team-page';

/** `/team/<id>`, in a chunk of its own. */
export function TeamRoute(): ReactNode {
  const { id } = useParams({ from: '/team/$id' });
  return <TeamPage key={id} id={id} />;
}
