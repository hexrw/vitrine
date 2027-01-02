// System notifications (docs/notifications.md) in Settings and in a page: which kinds are told, and
// the test, shown by the server when no page may and by the page when it may, once. The browser's
// own are a stand-in that keeps what it was given; the server's are lines in a file.
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  ProjectsResponse,
  SettingsResponse,
} from '../../src/shared/types.ts';
import { undoneAfterEachTest } from './after-test.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);
const afterTest = undoneAfterEachTest();

interface Shown {
  title: string;
  body: string;
  icon: string;
  tag: string;
}

/** A browser that lets this page notify, with the page's own switch on. */
async function mayNotify(page: Page) {
  await page.addInitScript(() => {
    const shown: unknown[] = [];
    class Stand {
      static permission = 'granted';
      static requestPermission = async () => 'granted';
      onclick: (() => void) | null = null;
      constructor(title: string, options: object) {
        shown.push({ title, ...options });
        Object.assign(window, { pressHere: () => this.onclick?.() });
      }
      close() {}
    }
    Object.assign(window, { Notification: Stand, shownHere: shown });
    localStorage.setItem('vitrine.browserNotifications', 'on');
  });
}
/** Opens it, until it can show one: before that, the server does. */
async function openAble(page: Page, path: string) {
  const loaded = page.waitForResponse((r) => /\/notifier-[^/]+\.js$/.test(r.url()));
  await page.goto(path);
  await loaded;
}
const shownIn = (page: Page) =>
  page.evaluate(() => (window as unknown as { shownHere: Shown[] }).shownHere);

const group = (page: Page) => page.locator('#settings-notifications');
const send = (page: Page) =>
  group(page).getByRole('button', { name: 'Send a test notification' }).click();

test('each kind is turned on and off, and what only the Inbox had is off', async ({ page }) => {
  await page.goto('/settings?group=notifications');
  const kind = (name: string) => group(page).getByRole('switch', { name });
  await expect(kind('Questions')).toBeChecked();
  await expect(kind('Finished turns')).toBeChecked();
  await expect(kind('Routines')).not.toBeChecked();
  await kind('Routines').click();
  await expect(kind('Routines')).toBeChecked();
  await expect
    .poll(async () => {
      const { settings } = (await (
        await page.request.get('/api/settings')
      ).json()) as SettingsResponse;
      return settings.notifyKinds;
    })
    .toEqual(['question', 'permission', 'blocked', 'finished', 'again', 'computer', 'routines']);
  await kind('Routines').click();
  await expect(kind('Routines')).not.toBeChecked();
});

test('a test is shown by the server when no page may', async ({ page }) => {
  await page.goto('/settings?group=notifications');
  await send(page);
  await expect(group(page).getByText('Shown by Vitrine’s server.')).toBeVisible();
});

test('a test is shown by the page that may, once', async ({ page, context }) => {
  await mayNotify(page);
  // The tabs of a browser share one stream, which the first of them opens.
  const stream = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/events');
  await openAble(page, '/settings?group=notifications');
  await stream;
  const other = await context.newPage();
  await mayNotify(other);
  await openAble(other, '/inbox');
  await page.bringToFront();
  await send(page);
  await expect(group(page).getByText('Shown by a page in this computer’s browser.')).toBeVisible();
  await expect
    .poll(async () => (await shownIn(page)).length + (await shownIn(other)).length)
    .toBe(1);
  const [shown] = [...(await shownIn(page)), ...(await shownIn(other))];
  expect(shown?.body).toContain('This is a test');
  expect(shown?.tag).toMatch(/^vitrine-.+:test$/);
  const picture = await page.request.get(shown?.icon ?? '');
  expect([picture.status(), picture.headers()['content-type']]).toEqual([200, 'image/png']);
});

test('one about a session has its title and picture, and a click opens the session', async ({
  page,
}) => {
  await mayNotify(page);
  const stream = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/events');
  await openAble(page, '/settings?group=notifications');
  await stream;
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const title = 'Sort the returns';
  const made = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: projects.find((p) => p.name === 'shop')?.roots[0]?.path, title },
  });
  expect(made.status()).toBe(201);
  const { session } = (await made.json()) as HostedSessionResponse;
  afterTest(() => page.request.delete(`/api/hosted-sessions/${session.id}`, { headers }));
  // Until its Claude session is known, which the picture is asked for by.
  await expect
    .poll(async () => {
      await send(page);
      await expect(group(page).getByText('Shown by a page')).toBeVisible();
      return (await shownIn(page)).at(-1)?.title;
    })
    .toBe(title);
  const shown = (await shownIn(page)).at(-1);
  expect(shown?.icon).toMatch(/^\/api\/sessions\/[^/]+\/icon\.png\?size=256$/);
  const picture = await page.request.get(shown?.icon ?? '');
  expect([picture.status(), picture.headers()['content-type']]).toEqual([200, 'image/png']);
  await page.evaluate(() => (window as unknown as { pressHere: () => void }).pressHere());
  await expect(page).toHaveURL(new RegExp(`/sessions/${session.id}$`));
});

test('on a phone the kinds and the test fit the screen', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/settings?group=notifications');
  await expect(group(page).getByRole('button', { name: 'Send a test notification' })).toBeVisible();
  const wider = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wider).toBe(false);
});
