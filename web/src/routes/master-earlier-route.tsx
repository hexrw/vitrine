import { useQuery } from '@tanstack/react-query';
import { Navigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { settingsQuery } from '@/api/queries';
import { EarlierPage } from '@/features/master/earlier-page';

/** The master's earlier conversations; with the `master` setting off there are none to see. */
export function MasterEarlierRoute(): ReactNode {
  const { id } = useSearch({ from: '/master/earlier' });
  const on = useQuery(settingsQuery).data?.settings.master !== false;
  if (!on) return <Navigate to="/" replace />;
  return <EarlierPage id={id ?? null} />;
}
