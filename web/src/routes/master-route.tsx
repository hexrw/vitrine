import { useQuery } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { settingsQuery } from '@/api/queries';
import { MasterPage } from '@/features/master/master-page';

/** The Master page; with the `master` setting off there is none, and the board opens instead. */
export function MasterRoute(): ReactNode {
  const on = useQuery(settingsQuery).data?.settings.master !== false;
  if (!on) return <Navigate to="/" replace />;
  return <MasterPage />;
}
