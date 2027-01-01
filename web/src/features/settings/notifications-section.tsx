import { NOTICE_GROUPS } from '@shared/notice-kinds';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { readPhoneTest, sendTestNotice } from '@/api/notice-news';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { isPairedDevice } from '@/features/remote/caller';
import {
  setBrowserNotifications,
  useShellPermission,
  useWayHere,
} from '@/features/terminal/notify-store';
import { PHONE_NOTICES, TEST_NOTICE } from '@/lib/glossary-settings';
import { TERMINAL } from '@/lib/glossary-terminal';
import { shellNotice, tellShell } from '@/lib/phone-shell';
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
  const allowed = useWayHere() === 'browser';
  const inShell = useShellPermission() !== undefined;
  const [blocked, setBlocked] = useState(supported() && Notification.permission === 'denied');
  const onDevice = isPairedDevice();
  // The iPhone app's web view has none of a browser's: the app's own row stands for them.
  if (inShell) return null;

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

/** Words the search finds the iPhone app's row by. */
export const PHONE_NOTIFICATIONS_WORDS = `${PHONE_NOTICES.title} ${PHONE_NOTICES.hint} ${PHONE_NOTICES.words}`;

/**
 * In the iPhone app: whether it shows the notifications as well, and how the phone stands to that.
 * The phone asks the person on the first turn of the switch, never before. Nothing elsewhere.
 */
export function PhoneNotificationsRow({
  match,
  query,
  disabled,
}: {
  match?: boolean;
  query?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const state = useShellPermission();
  const shows = useWayHere() === 'shell';
  if (state === undefined) return null;
  const toggle = (next: boolean) => {
    setBrowserNotifications(next);
    if (next) tellShell(window, { kind: 'permission', ask: true });
  };
  return (
    <Row
      title={PHONE_NOTICES.title}
      htmlFor={id}
      match={match}
      query={query}
      description={
        <>
          {PHONE_NOTICES.hint}
          <span className={state === 'denied' ? 'block text-waiting-ink' : 'block'} role="status">
            {state && (state !== 'allowed' || shows) && PHONE_NOTICES[state]}
          </span>
        </>
      }
    >
      <Switch id={id} checked={shows} disabled={disabled || !state} onCheckedChange={toggle} />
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

/** What came of a test, by the way it went. */
type Tested = { way: keyof typeof TEST_NOTICE.ways };
const testHere = (): Promise<Tested> => sendTestNotice();
/** The same in the iPhone app: the Mac says how it looks, and the app shows it. */
async function testInShell(): Promise<Tested> {
  tellShell(window, shellNotice(await readPhoneTest(), false));
  return { way: 'phone' };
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
  const inShell = useWayHere() === 'shell';
  const test = useMutation({ mutationFn: inShell ? testInShell : testHere });
  // They are this computer's, but for the iPhone app's: no other paired device has one to try.
  if (isPairedDevice() && !inShell) return null;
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
