// The Sessions list in the app's column on every page but the Sessions page, which draws its own
// there (components/column-slot.ts). Its own chunk with the Sessions page's code, loaded after the
// first paint: choosing a row opens the session on the Sessions page. Once it is here, the page is
// there to be used, and the code of what is opened next is fetched ahead (hooks/use-warm.ts).
import { useLocation } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useListClaimed } from '@/components/column-slot';
import { useWarm } from '@/hooks/use-warm';
import { TerminalsPage } from './terminals-page';

export default function SessionsHost(): ReactNode {
  useWarm();
  const claimed = useListClaimed();
  // On the Sessions page (and its old address) the page draws the list, even while its own code
  // still loads: one list, never one swapped for another under the pointer.
  const sessionsPage = useLocation({
    select: (l) => /^\/(sessions|terminals)(\/|$)/.test(l.pathname),
  });
  if (claimed || sessionsPage) return null;
  return <TerminalsPage id={null} openNew={null} listOnly />;
}
