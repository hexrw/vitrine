import { NOTICE_GROUPS } from '@shared/notice-kinds';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { sendTestNotice } from '@/api/notice-news';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { isPairedDevice } from '@/features/remote/caller';
import { setBrowserNotifications, useBrowserNotifications } from '@/features/terminal/notify-store';
import { TEST_NOTICE } from '@/lib/glossary-settings';
import { TERMINAL } from '@/lib/glossary-terminal';
import { Row } from './settings-group';

const supported = () => typeof Notification !== 'undefined';

/** Words the search finds this row by. */
export const BROWSER_NOTIFICATIONS_WORDS = `${TERMINAL.notifications} ${TERMINAL.browserNotifications} ${TERMINAL.browserNotificationsHint}`;

/**
 * Whether this browser may show the system notifications (asked for on the click), which an open
 * page then does while the desktop app does not (docs/notifications.md). Kept in this browser, not a
 * setting of the server.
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

/** What is told, kind by kind (the setting notifyKinds). */
export function NoticeKindsEditor({
  chosen,
  disabled,
  onChange,
}: {
  chosen: readonly string[];
  disabled?: boolean;
  /** The kinds as they are to be, and the one that changed. */
  onChange: (next: string[], label: string, on: boolean) => void;
}) {
  const id = useId();
  return (
    <ul className="grid w-full divide-y">
      {NOTICE_GROUPS.map((group) => (
        <li
          key={group.id}
          data-notice-kind={group.id}
          className="flex items-center justify-between gap-x-4 py-2"
        >
          <label htmlFor={`${id}-${group.id}`} className="min-w-0 flex-1">
            <span className="block">{group.label}</span>
            <span className="block text-muted-foreground text-xs">{group.description}</span>
          </label>
          <Switch
            id={`${id}-${group.id}`}
            checked={chosen.includes(group.id)}
            disabled={disabled}
            onCheckedChange={(on) =>
              onChange(
                NOTICE_GROUPS.map((g) => g.id).filter((one) =>
                  one === group.id ? on : chosen.includes(one),
                ),
                group.label,
                on,
              )
            }
          />
        </li>
      ))}
    </ul>
  );
}

export const TEST_NOTIFICATION_WORDS = `${TEST_NOTICE.title} ${TEST_NOTICE.send} ${TEST_NOTICE.about}`;

/** Shows one with a session's picture, by the way they come here, and says which that was. */
export function TestNotificationRow({
  match,
  query,
  disabled,
}: {
  match?: boolean;
  query?: string;
  disabled?: boolean;
}) {
  const test = useMutation({ mutationFn: sendTestNotice });
  // They are this computer's: a paired device has nothing to try.
  if (isPairedDevice()) return null;
  return (
    <Row
      title={TEST_NOTICE.title}
      match={match}
      query={query}
      description={
        <>
          {TEST_NOTICE.about}
          <span className="block" role="status">
            {test.isError && `${TEST_NOTICE.failed}: ${test.error.message}`}
            {test.data && TEST_NOTICE.ways[test.data.way]}
          </span>
        </>
      }
    >
      <Button
        variant="outline"
        size="sm"
        className="pointer-coarse:h-11"
        disabled={disabled || test.isPending}
        onClick={() => test.mutate()}
      >
        {test.isPending ? TEST_NOTICE.sending : TEST_NOTICE.send}
      </Button>
    </Row>
  );
}
