import { lazy, Suspense } from 'react';
import { useBrowserNotifications } from './notify-store';

const Notifier = lazy(() => import('./notifier'));

/** Watches the hosted sessions for notifications, once they are on and allowed (loaded then). */
export function NotifyHost() {
  const on = useBrowserNotifications();
  if (!on || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return null;
  }
  return (
    <Suspense fallback={null}>
      <Notifier />
    </Suspense>
  );
}
