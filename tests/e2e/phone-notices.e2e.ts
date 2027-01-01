// Notifications in the iPhone app (docs/ios.md, docs/notifications.md), from the page's side: the
// app around it is a stand-in that keeps what it is told and answers as the phone would. The page is
// a paired phone's (device.ts), so what it reads of a notification is given here; who may read it is
// tests/notice-routes.test.ts, and the app's own side is tested in ios/VitrineKit.
import { expect, type Page, test } from '@playwright/test';
import type { NoticeClaimResponse, SystemNotice } from '../../src/shared/types.ts';
import { asDevice, DEVICE_ORIGIN } from './device.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);
test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

interface Told {
  kind: string;
  [part: string]: unknown;
}
interface InApp {
  told: Told[];
  /** Says it to the page, as the app does. */
  say: (detail: object) => void;
  /** An event of the Mac's live updates. */
  tell: (name: string, data: object) => void;
}

/** The app around every page opened after it; `state`: how the phone stands to its notifications. */
async function inTheApp(
  page: Page,
  baseURL: string | undefined,
  state: string,
  answer = 'allowed',
) {
  await asDevice(page, baseURL);
  await page.addInitScript(
    ([first, then]) => {
      const told: { kind: string; ask?: boolean }[] = [];
      let now = first;
      const say = (detail: object) =>
        window.dispatchEvent(new CustomEvent('vitrine-native', { detail }));
      const postMessage = (message: { kind: string; ask?: boolean }) => {
        told.push(message);
        if (message.kind !== 'permission') return;
        if (message.ask) now = then;
        setTimeout(() => say({ kind: 'permission', state: now }));
      };
      const open: EventSource[] = [];
      const Silent = window.EventSource;
      window.EventSource = class extends Silent {
        constructor(url: string | URL) {
          super(url);
          open.push(this);
        }
      };
      const tell = (name: string, data: object) => {
        for (const stream of open.filter((s) => s.readyState === 1)) {
          stream.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) }));
        }
      };
      Object.assign(window, {
        __VITRINE_NATIVE__: { version: 1, can: ['notify'] },
        webkit: { messageHandlers: { vitrineNative: { postMessage } } },
        phoneApp: { told, say, tell },
      });
    },
    [state, answer] as const,
  );
}
const told = (page: Page) =>
  page.evaluate(() => (window as unknown as { phoneApp: InApp }).phoneApp.told);
const say = (page: Page, detail: object) =>
  page.evaluate((d) => (window as unknown as { phoneApp: InApp }).phoneApp.say(d), detail);
const tell = (page: Page, data: object) =>
  page.evaluate(
    (d) => (window as unknown as { phoneApp: InApp }).phoneApp.tell('phone-notice', d),
    data,
  );
const ofKind = async (page: Page, kind: string) =>
  (await told(page)).filter((one) => one.kind === kind);

const notice: SystemNotice = {
  id: 'ask:a:1',
  kind: 'permission',
  title: 'Fix the checkout',
  subtitle: 'Asks for permission · shop',
  body: 'Bash: bun test',
  picture: '/api/sessions/a/icon.png?size=256',
  group: 'session:a',
  replaces: 'session:a:permission',
  urgent: true,
  sound: false,
  to: '/sessions/h-a',
  actions: [],
  at: 1,
};
const gives = (page: Page, path: string, given: SystemNotice) =>
  page.route(`${DEVICE_ORIGIN}/api/phone-notices/${path}`, (route) =>
    route.fulfill({ json: { notice: given } satisfies NoticeClaimResponse }),
  );

const group = (page: Page) => page.locator('#settings-notifications');
const own = (page: Page) => group(page).getByRole('switch', { name: 'Notifications in this app' });
const send = (page: Page) => group(page).getByRole('button', { name: 'Send a test notification' });

test('the phone is asked as the switch is turned on, not before, and a test comes', async ({
  page,
  baseURL,
}) => {
  await inTheApp(page, baseURL, 'not-asked');
  await gives(page, 'test', { ...notice, id: 'test:1', kind: 'test', urgent: false });
  await page.goto(`${DEVICE_ORIGIN}/settings?group=notifications`);
  await expect(group(page).getByText('The phone asks you once')).toBeVisible();
  await expect(own(page)).not.toBeChecked();
  await expect(send(page)).toHaveCount(0);
  // The browser's own switch has nothing to do here.
  await expect(group(page).getByRole('switch', { name: 'Browser notifications' })).toHaveCount(0);
  expect((await ofKind(page, 'permission')).some((one) => one.ask)).toBe(false);

  await own(page).click();
  await expect(own(page)).toBeChecked();
  await expect(group(page).getByText('On: the phone lets Vitrine notify.')).toBeVisible();
  expect((await ofKind(page, 'permission')).filter((one) => one.ask)).toHaveLength(1);

  await send(page).click();
  await expect(group(page).getByText('Handed to the app')).toBeVisible();
  const shown = await ofKind(page, 'notify');
  expect(shown).toHaveLength(1);
  expect(shown[0]).toMatchObject({ id: 'test:1', title: 'Fix the checkout', onScreen: false });
});

test('turned off in the phone’s Settings: the page says so, and nothing is shown', async ({
  page,
  baseURL,
}) => {
  await inTheApp(page, baseURL, 'denied', 'denied');
  await page.goto(`${DEVICE_ORIGIN}/settings?group=notifications`);
  await expect(group(page).getByText('Off in the phone’s Settings.')).toBeVisible();
  await own(page).click();
  await expect(own(page)).not.toBeChecked();
  await expect(send(page)).toHaveCount(0);
});

test('one the Mac tells of is shown, a tap goes to its page, and it is taken back when answered', async ({
  page,
  baseURL,
}) => {
  await inTheApp(page, baseURL, 'allowed');
  await page.addInitScript(() => localStorage.setItem('vitrine.browserNotifications', 'on'));
  await gives(page, '*', notice);
  await page.goto(`${DEVICE_ORIGIN}/inbox`);
  // Told until the page listens: its live updates open and the part that shows them loads after it.
  await expect
    .poll(async () => {
      await tell(page, { id: notice.id });
      return (await ofKind(page, 'notify')).length;
    })
    .toBeGreaterThan(0);
  expect((await ofKind(page, 'notify'))[0]).toEqual({
    kind: 'notify',
    id: notice.id,
    title: notice.title,
    subtitle: notice.subtitle,
    body: notice.body,
    thread: notice.group,
    replaces: notice.replaces,
    urgent: true,
    sound: false,
    picture: notice.picture,
    where: notice.to,
    onScreen: false,
  });

  // A place that is not this Vitrine's is no place.
  await say(page, { kind: 'opened', where: 'https://example.com/' });
  await expect(page).toHaveURL(`${DEVICE_ORIGIN}/inbox`);
  await say(page, { kind: 'opened', where: '/todo' });
  await expect(page).toHaveURL(/\/todo/);

  await tell(page, { id: notice.id, over: true });
  await expect.poll(() => ofKind(page, 'clear')).toEqual([{ kind: 'clear', id: notice.id }]);
});
