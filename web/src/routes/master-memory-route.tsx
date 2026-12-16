import { useQuery } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { settingsQuery } from '@/api/queries';
import { MemoryPage } from '@/features/master/memory-page';

/** The master's Memory page; with the `master` setting off there is none, and the board opens. */
export function MasterMemoryRoute(): ReactNode {
  const on = useQuery(settingsQuery).data?.settings.master !== false;
  if (!on) return <Navigate to="/" replace />;
  return <MemoryPage />;
}
