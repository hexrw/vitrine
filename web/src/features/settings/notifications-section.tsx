import { NOTICE_GROUPS } from '@shared/notice-kinds';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { sendTestNotice } from '@/api/notice-news';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { isPairedDevice } from '@/features/remote/caller';
import { setBrowserNotifications, useBrowserNotifications } from '@/features/terminal/notify-store';
import { SETTINGS, TEST_NOTICE } from '@/lib/glossary-settings';
import { TERMINAL } from '@/lib/glossary-terminal';
import { matchesText } from '@/lib/settings-page';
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
  // Allowed again in the browser's own settings, and back here.
  useEffect(() => {
    if (!blocked) return;
    const look = () => setBlocked(Notification.permission === 'denied');
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [blocked]);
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
            <span className="block text-foreground">{TERMINAL.browserBlocked}</span>
          )}
        </>
      }
    >
      <Switch
        id={id}
        checked={allowed}
        // Blocked, the browser asks no more: pressed, it would only spring back.
        disabled={onDevice || !supported() || blocked}
        onCheckedChange={(next) => void toggle(next)}
      />
    </Row>
  );
}

/**
 * What is told, kind by kind (the setting notifyKinds): a row each, like any setting, with its own way
 * back to its default, and under them what all of them have in common.
 */
export function NoticeKindRows({
  chosen,
  about,
  disabled,
  match,
  query,
  onChange,
}: {
  chosen: readonly string[];
  /** The setting's own words. */
  about: string;
  disabled?: boolean;
  /** The search found the setting itself, so all its kinds. */
  match: boolean;
  query: string;
  /** The kinds as they are to be. */
  onChange: (next: string[]) => void;
}) {
  const id = useId();
  const set = (kind: string, on: boolean) =>
    onChange(
      NOTICE_GROUPS.map((g) => g.id).filter((one) => (one === kind ? on : chosen.includes(one))),
    );
  return (
    <>
      {NOTICE_GROUPS.map((kind) => {
        const on = chosen.includes(kind.id);
        return (
          <Row
            key={kind.id}
            title={kind.label}
            description={kind.description}
            htmlFor={`${id}-${kind.id}`}
            match={
              match || (query !== '' && matchesText(`${kind.label} ${kind.description}`, query))
            }
            query={query}
            reset={
              on === kind.on
                ? null
                : {
                    setting: kind.label,
                    to: kind.on ? SETTINGS.on : SETTINGS.off,
                    onReset: () => set(kind.id, kind.on),
                  }
            }
          >
            <Switch
              id={`${id}-${kind.id}`}
              data-notice-kind={kind.id}
              checked={on}
              disabled={disabled}
              onCheckedChange={(next) => set(kind.id, next)}
            />
          </Row>
        );
      })}
      <p data-setting="notifyKinds" className="grouped-row px-3 py-2 text-muted-foreground text-xs">
        {about}
      </p>
    </>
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
