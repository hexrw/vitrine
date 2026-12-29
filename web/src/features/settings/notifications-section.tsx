import { useId, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { isPairedDevice } from '@/features/remote/caller';
import { setBrowserNotifications, useBrowserNotifications } from '@/features/terminal/notify-store';
import { TERMINAL } from '@/lib/glossary-terminal';
import { Row } from './settings-group';

const supported = () => typeof Notification !== 'undefined';

/** Words the search finds this row by. */
export const BROWSER_NOTIFICATIONS_WORDS = `${TERMINAL.notifications} ${TERMINAL.browserNotifications} ${TERMINAL.browserNotificationsHint}`;

/**
 * This browser's own notifications when a session in Vitrine's terminals needs the owner or
 * finishes a turn (asked for on the click). Kept in this browser, not a setting of the server;
 * the system notifications of the session daemon and the desktop app are the registry's
 * systemNotifications.
 */
export function BrowserNotificationsRow({ match, query }: { match?: boolean; query?: string }) {
  const id = useId();
  const on = useBrowserNotifications();
  const [blocked, setBlocked] = useState(supported() && Notification.permission === 'denied');
  const onDevice = isPairedDevice();
  const allowed = !onDevice && on && supported() && Notification.permission === 'granted';

  const toggle = async (next: boolean) => {
    if (!next) {
      setBrowserNotifications(false);
      return;
    }
    if (!supported()) return;
    // Asked only here, from the owner's click.
    const answer =
      Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission;
    setBlocked(answer === 'denied');
    setBrowserNotifications(answer === 'granted');
  };

  return (
    <Row
      title={TERMINAL.browserNotifications}
      htmlFor={id}
      match={match}
      query={query}
      description={
        <>
          {onDevice ? TERMINAL.browserNotificationsOnDevice : TERMINAL.browserNotificationsHint}
          {!onDevice && !supported() && (
            <span className="block">{TERMINAL.browserUnsupported}</span>
          )}
          {!onDevice && supported() && blocked && (
            <span className="block text-waiting-ink">{TERMINAL.browserBlocked}</span>
          )}
        </>
      }
    >
      <Switch
        id={id}
        checked={allowed}
        disabled={onDevice || !supported()}
        onCheckedChange={(next) => void toggle(next)}
      />
    </Row>
  );
}
