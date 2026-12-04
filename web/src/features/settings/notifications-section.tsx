import type { AppSettings } from '@shared/types';
import { useId, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { setBrowserNotifications, useBrowserNotifications } from '@/features/terminal/notify-store';
import { TERMINAL } from '@/lib/glossary-terminal';
import { Group, Row } from './settings-group';

const supported = () => typeof Notification !== 'undefined';

/**
 * When a session in Vitrine's terminals needs the owner or finishes a turn: the session daemon's
 * system notifications (for every browser), and this browser's own (asked for on the click).
 */
export function NotificationsSection({
  settings,
  save,
}: {
  settings: AppSettings;
  save: (change: Partial<AppSettings>, done: string) => void;
}) {
  const browserId = useId();
  const systemId = useId();
  const on = useBrowserNotifications();
  const [blocked, setBlocked] = useState(supported() && Notification.permission === 'denied');
  const allowed = on && supported() && Notification.permission === 'granted';

  const toggleBrowser = async (next: boolean) => {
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
    <Group title={TERMINAL.notifications}>
      <Row
        title={TERMINAL.browserNotifications}
        htmlFor={browserId}
        description={
          <>
            {TERMINAL.browserNotificationsHint}
            {!supported() && <span className="block">{TERMINAL.browserUnsupported}</span>}
            {supported() && blocked && (
              <span className="block text-waiting-ink">{TERMINAL.browserBlocked}</span>
            )}
          </>
        }
      >
        <Switch
          id={browserId}
          checked={allowed}
          disabled={!supported()}
          onCheckedChange={(next) => void toggleBrowser(next)}
        />
      </Row>
      <Row
        title={TERMINAL.systemNotifications}
        htmlFor={systemId}
        description={TERMINAL.systemNotificationsHint}
      >
        <Switch
          id={systemId}
          checked={settings.sessionNotifications !== false}
          onCheckedChange={(next) =>
            save(
              { sessionNotifications: next },
              `${TERMINAL.systemNotifications}: ${next ? 'on' : 'off'}`,
            )
          }
        />
      </Row>
    </Group>
  );
}
