import { lazy, Suspense } from 'react';
import { useShellPermission, useWayHere } from './notify-store';

const Notifier = lazy(() => import('./notifier'));
const PhoneNotifier = lazy(() => import('./phone-notifier'));

/**
 * Shows the notifications once they are on and allowed here (loaded then). In the iPhone app its own
 * part is there from the start: the app says where a tap leads.
 */
export function NotifyHost() {
  const inShell = useShellPermission() !== undefined;
  const way = useWayHere();
  if (!inShell && way !== 'browser') return null;
  return <Suspense fallback={null}>{inShell ? <PhoneNotifier /> : <Notifier />}</Suspense>;
}
