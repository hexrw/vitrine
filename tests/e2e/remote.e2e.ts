// Settings, Remote access, on this Mac (docs/remote.md), with the e2e server's fake way in: a
// tailscale that says it is not signed in unless a spec writes another state (tests/e2e/server.ts). Remote access is off, its switch
// cannot go on, the refusal says what is wrong and what to do, nothing can be paired yet, and the
// way to turn it off by hand is shown. The pairing screen needs a request through the way in over
// HTTPS, which this server cannot make; tests/remote-pairing.test.ts covers its routes.
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import type {
  InboxResponse,
  ProjectsResponse,
  RemoteDevicesResponse,
  RemoteStatusResponse,
  SettingsResponse,
  TodoResponse,
} from '../../src/shared/types.ts';
import { moreEntry } from './column.ts';
import { asDevice, DEVICE_ORIGIN } from './device.ts';
import { ACTIONS, SESSIONS, SKILLS_SEED } from './fixture.ts';
import { resetState } from './reset.ts';
import { openTodo } from './todo-frame.ts';
import { changeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

test('Remote access in Settings: off, the way in refusal and what to do, nothing to pair', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/settings?q=${encodeURIComponent('Remote access')}`);
  const toggle = page.getByRole('switch', { name: 'Remote access' });
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeDisabled();
  await expect(page.getByText('Off: nothing outside this Mac can reach Vitrine.')).toBeVisible();
  const refusal = page.locator('[data-remote-way="signed-out"]');
  await expect(refusal).toContainText('Tailscale is not signed in on this Mac.');
  await expect(refusal).toContainText('Sign in from the Tailscale app, then try again.');
  await expect(page.getByRole('button', { name: 'Pair a device' })).toBeDisabled();
  await expect(page.getByText('Turn remote access on first.')).toBeVisible();
  await expect(page.getByText('No device is paired.')).toBeVisible();
  await expect(page.getByText('tailscale serve --https=443 off')).toBeVisible();
  expect(errors).toEqual([]);
});

test('without Tailscale: three numbered steps, the phone’s among them, and the guide’s page', async ({
  page,
}) => {
  // Written out: the server answers its status to a page alone, not to a request a spec makes.
  const status: RemoteStatusResponse = {
    on: false,
    address: null,
    name: null,
    login: null,
    since: null,
    way: 'Tailscale',
    ready: false,
    refusal: {
      code: 'not-installed',
      words: 'Tailscale is not installed on this Mac.',
      todo: 'Install Tailscale from tailscale.com, sign in, and try again.',
    },
    offReason: null,
    warnCertificates: true,
    offByHand: 'tailscale serve --https=443 off',
  };
  await page.route(/\/api\/remote$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: status }) : route.continue(),
  );
  await page.goto(`/settings?q=${encodeURIComponent('Remote access')}`);
  await expect(page.locator('[data-remote-way="not-installed"]')).toHaveText(
    'Tailscale is not installed on this Mac.',
  );
  const setup = page.locator('[data-remote-setup]');
  const steps = setup.getByRole('listitem');
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText('tailscale.com');
  await expect(steps.nth(1)).toContainText('On your phone');
  await expect(steps.nth(1)).toContainText('the same login');
  await expect(steps.nth(2)).toContainText('Pair a device');
  await setup.getByRole('link', { name: 'Turn on remote access, in the guide' }).click();
  await expect(page.locator('[data-guide-page="remote/turn-on-remote-access"]')).toBeVisible();
});

test('On with the way in ready: the warning once, the address, a code and its countdown; Off', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The e2e server's folder, from the seeded project's (as elsewhere.e2e.ts finds it).
  const projects = ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse)
    .projects;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const state = join(dirname(dirname(shop)), 'tailscale-state');
  const inbox = (await (await page.request.get('/api/inbox')).json()) as InboxResponse;
  const before = inbox.notifications.filter(
    (n) => n.title === 'Remote access was turned on',
  ).length;
  writeFileSync(state, 'running');
  try {
    // The server reuses the way in's last check for 5 s: the page is loaded until it reads anew.
    // Each load is waited for until it says how the way in is, however long the answer takes.
    const way = page.locator('[data-remote-way]');
    await expect(async () => {
      await page.goto(`/settings?q=${encodeURIComponent('Remote access')}`);
      await expect(way).toBeVisible();
      await expect(way).toHaveAttribute('data-remote-way', 'ready', { timeout: 500 });
    }).toPass({ timeout: 40_000 });
    await expect(way).toHaveText('Tailscale: running, HTTPS on');
    const toggle = page.getByRole('switch', { name: 'Remote access' });
    await toggle.click();
    const warning = page.getByRole('alertdialog');
    await expect(warning).toContainText('public certificate logs');
    await warning.getByRole('button', { name: 'Turn on' }).click();
    await expect(toggle).toBeChecked();
    await expect(page.locator('[data-remote-address]')).toHaveText('https://mac.example.ts.net');
    // The address to take to a phone: the host to type, Copy and its QR code.
    await expect(page.locator('[data-remote-host]')).toHaveText('mac.example.ts.net');
    await expect(
      page.getByRole('img', { name: 'QR code of https://mac.example.ts.net' }),
    ).toBeVisible();
    await expect(
      page.locator('[data-remote-address-block]').getByRole('button', { name: 'Copy' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Pair a device', exact: true }).click();
    const code = page.locator('[data-pair-code]');
    await expect(code.locator('code')).toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    await expect(code).toContainText(/[0-4]:[0-5][0-9] left/);
    // Wrong codes typed on another device: the line under the code says how many (the answer is
    // the server's, with two counted; tests/remote-pairing.test.ts types real ones).
    await page.route('**/api/remote', async (route) => {
      // Asked again from here it lacks what the browser adds, which the route wants of a page.
      const headers = { 'sec-fetch-site': 'same-origin' };
      const two = (status: RemoteStatusResponse) => {
        if (status.code) status.code.wrongTries = 2;
        return status;
      };
      await changeAnswer(route, two, headers);
    });
    await expect(page.locator('[data-pair-tries]')).toHaveText('2 wrong tries');
    await page.unroute('**/api/remote');
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(page.locator('[data-pair-code]')).toHaveCount(0);
    // Asked once: On again goes on without the warning.
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    // Each On is a warning in the Inbox that only the owner clears, here; it cannot be muted.
    await page.goto('/inbox');
    const notices = page
      .getByRole('main')
      .locator('li[data-notification]')
      .filter({ hasText: 'Remote access was turned on' });
    // The two of this test, whatever earlier runs left in the store.
    await expect(notices).toHaveCount(before + 2);
    const refused = await page.request.post('/api/inbox/dismiss', {
      data: { ids: [await notices.first().getAttribute('data-notification')] },
    });
    expect(refused.status()).toBe(403);
    const dismiss = page.getByRole('button', { name: 'Dismiss: Remote access was turned on' });
    await dismiss.first().click();
    await expect(notices).toHaveCount(before + 1);
    await dismiss.first().click();
    await expect(notices).toHaveCount(before);
    expect(errors).toEqual([]);
  } finally {
    rmSync(state, { force: true });
  }
});

test('A paired device in Settings: the session it opened last, and what it opened', async ({
  page,
}) => {
  // This server cannot be reached as a device (HTTPS through the way in), so the list is given
  // here; tests/devices.test.ts and tests/terminal-bridge.test.ts cover how it is kept.
  const now = Date.now();
  await page.route('**/api/remote/devices', (route) =>
    route.fulfill({
      json: {
        now,
        devices: [
          {
            id: 'd1',
            name: 'My phone',
            pairedAt: now - 86_400_000,
            lastSeenAt: now,
            revokedAt: null,
            expiresAt: now + 86_400_000,
            actions: [],
            opened: [
              { at: now - 60_000, view: 'terminal', sessionId: 's1', title: 'Cart total' },
              { at: now - 120_000, view: 'chat', sessionId: 's2', title: 'Search notes' },
            ],
          },
        ],
      } satisfies RemoteDevicesResponse,
    }),
  );
  await page.goto(`/settings?q=${encodeURIComponent('Remote access')}`);
  const device = page.locator('[data-device="d1"]');
  await expect(device.locator('[data-device-opened]')).toContainText('Last opened: Cart total');
  await device.getByRole('button', { name: 'What it opened' }).click();
  await expect(
    device.getByRole('listitem').filter({ hasText: 'Search notes (chat)' }),
  ).toBeVisible();
});

test('On a paired device a link to the Mac’s own Vitrine opens here; a dev server’s is text', async ({
  page,
  baseURL,
}) => {
  const own = `http://localhost:${new URL(baseURL ?? '').port}/s/${SESSIONS.checkout.id}`;
  const dev = 'http://localhost:3000/cart';
  await asDevice(page, baseURL);
  // The two addresses are put on the seeded items here: the store is shared with other specs.
  await page.route(`${DEVICE_ORIGIN}/api/todo?*`, async (route) => {
    const { search } = new URL(route.request().url());
    const answer = (await (await page.request.get(`/api/todo${search}`)).json()) as TodoResponse;
    for (const { record } of answer.items) {
      if (record.kind !== 'action') continue;
      if (record.text === ACTIONS.cart.title) record.where = own;
      if (record.text === ACTIONS.checkout.title) record.where = dev;
    }
    await route.fulfill({ json: answer });
  });
  await page.goto(`${DEVICE_ORIGIN}/todo`);
  // An address is shown without its scheme.
  const shown = (url: string) => url.replace('http://', '');
  const cart = await openTodo(page, ACTIONS.cart.title);
  await expect(cart.getByRole('link', { name: shown(own) })).toHaveAttribute(
    'href',
    `${DEVICE_ORIGIN}/s/${SESSIONS.checkout.id}`,
  );
  const checkout = await openTodo(page, ACTIONS.checkout.title);
  await expect(checkout).toContainText(`${shown(dev)} (on the Mac)`);
  await expect(checkout.getByRole('link', { name: shown(dev) })).toHaveCount(0);
});

test.describe('A paired phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the vault’s page says that it opens only on the Mac, and More leaves it out', async ({
    page,
    baseURL,
  }) => {
    await asDevice(page, baseURL);
    await page.goto(`${DEVICE_ORIGIN}/vault`);
    await expect(page.getByText('The vault opens only on the Mac.')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    const more = page.getByRole('dialog', { name: 'More pages and actions' });
    await expect(more.getByText('Usage')).toBeVisible();
    await expect(more.getByText('Vault')).toHaveCount(0);
  });

  test('a page of Advanced mode still opens by its address, and says why nothing here turns it on', async ({
    page,
    baseURL,
  }) => {
    await asDevice(page, baseURL);
    await page.goto(`${DEVICE_ORIGIN}/projects`);
    const line = page.locator('[data-hidden-page]');
    await expect(line).toContainText('A paired phone or tablet always shows the simple view.');
    await expect(line.getByRole('button')).toHaveCount(0);
  });

  test('the resume command is named for a terminal on the Mac', async ({ page, baseURL }) => {
    await asDevice(page, baseURL);
    await page.goto(`${DEVICE_ORIGIN}/s/${SESSIONS.checkout.id}`);
    await page.locator('[data-session-menu]').click();
    await expect(
      page.getByRole('dialog').getByText('Copy resume command, for a terminal on the Mac'),
    ).toBeVisible();
  });
});

test('A paired computer has the desk’s layout, starts simple, and switches to Advanced mode for itself alone', async ({
  page,
  baseURL,
}) => {
  await asDevice(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${DEVICE_ORIGIN}/sessions`);
  const column = page.getByRole('navigation', { name: 'Vitrine', exact: true });
  await expect(column).toBeVisible();
  await expect(page.locator('nav[data-phone-bar]')).toHaveCount(0);
  await expect(page.locator('html[data-phone]')).toHaveCount(0);

  // The install says Advanced mode, and the device starts simple all the same.
  const installed = async () => {
    const res = await page.request.get('/api/settings');
    return ((await res.json()) as SettingsResponse).settings.advancedMode;
  };
  expect(await installed()).toBe(true);
  await expect(column.locator('[data-column-icon="usage"]')).toBeVisible();
  await expect(column.locator('[data-column-icon="board"]')).toHaveCount(0);

  // Switched there, its pages are in the column, but not the Mac's own two, through a reload.
  await (await moreEntry(page, 'mode')).click();
  await expect(column.locator('[data-column-icon="board"]')).toBeVisible();
  await page.reload();
  await expect(column.locator('[data-column-icon="board"]')).toBeVisible();
  for (const macs of ['vault', 'data'])
    await expect(column.locator(`[data-column-icon="${macs}"]`)).toHaveCount(0);

  // And back. The Mac's own mode is as it was, and Settings does not offer to change it.
  await (await moreEntry(page, 'mode')).click();
  await expect(column.locator('[data-column-icon="board"]')).toHaveCount(0);
  expect(await installed()).toBe(true);
  await page.goto(`${DEVICE_ORIGIN}/settings?group=mode`);
  const mode = page.locator('#settings-mode');
  await expect(mode.getByText('only on the Mac')).toBeVisible();
  await expect(mode.getByRole('switch')).toHaveCount(0);
  await expect(mode.getByRole('combobox', { name: 'Only in this browser' })).toContainText(
    'Simple view here',
  );

  // Settings, under Remote access, shows this device where the Mac has the switch and the pairing.
  await page.goto(`${DEVICE_ORIGIN}/settings`);
  await page
    .getByRole('navigation', { name: 'Groups of settings' })
    .getByRole('link', { name: 'Remote access' })
    .click();
  await expect(page.getByText('This device is paired with the Mac.')).toBeVisible();
});

test('In Advanced mode a paired computer is told what only the Mac may do', async ({
  page,
  baseURL,
}) => {
  await asDevice(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Advanced mode chosen in this browser.
  await page.addInitScript(() => localStorage.setItem('vitrine.mode', 'advanced'));
  const why = page.locator('[data-only-on-mac]');

  // A whole page: Data, by its address, with no line about the modes.
  await page.goto(`${DEVICE_ORIGIN}/data`);
  await expect(why.first()).toHaveText('Only on the Mac.');
  await expect(page.locator('[data-hidden-page]')).toHaveCount(0);

  // A button: Storage's backup.
  await page.goto(`${DEVICE_ORIGIN}/storage`);
  await expect(page.getByRole('region', { name: 'Backup' }).locator(why)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download backup' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Empty trash' })).toBeDisabled();

  // The trash: an item goes back from here, and is deleted for good on the Mac alone.
  await page.goto(`${DEVICE_ORIGIN}/trash`);
  const trashed = page.getByRole('main').getByRole('listitem').first();
  await expect(trashed.getByRole('button', { name: 'Restore' })).toBeEnabled();
  await expect(trashed.getByRole('button', { name: 'Delete for good' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Empty the trash' })).toBeDisabled();
  await expect(why).toHaveText('Only on the Mac.');

  // A row's menu and a switch: a skill.
  const { notes } = SKILLS_SEED;
  await page.goto(`${DEVICE_ORIGIN}/skills`);
  const row = page.getByRole('link', { name: new RegExp(`^${notes.name}`) });
  await expect(row).toBeVisible();
  await expect(page.locator('[data-skill-switch]')).toHaveCount(0);
  await row.click({ button: 'right' });
  const remove = page.getByRole('menu').getByRole('menuitem', { name: /^Delete/ });
  await expect(remove).toBeDisabled();
  await expect(remove).toContainText('Only on the Mac.');
  await page.keyboard.press('Escape');
  await row.click();
  await expect(page.getByRole('switch', { name: `${notes.name} turned on` })).toBeDisabled();

  // The plugins: read, their marketplace refreshed from neither the list nor its own card.
  await page.goto(`${DEVICE_ORIGIN}/skills/plugins`);
  await expect(page.getByRole('heading', { name: 'Marketplaces' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Refresh / })).toHaveCount(0);

  // A settings group of the Mac's: the heavy slot is read, not changed.
  await page.goto(`${DEVICE_ORIGIN}/settings?group=slot`);
  await expect(page.locator('#settings-slot').locator(why).first()).toBeVisible();
  await expect(page.locator('#settings-slot').getByRole('switch').first()).toBeDisabled();
});

test('On a paired device Settings says that notifications show on the Mac', async ({
  page,
  baseURL,
}) => {
  await asDevice(page, baseURL);
  await page.goto(`${DEVICE_ORIGIN}/settings`);
  await page
    .getByRole('searchbox', { name: 'Search the settings by name or description' })
    .fill('browser notifications');
  await expect(
    page.getByText('notifications show on the Mac, and in Vitrine’s iPhone app.'),
  ).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Browser notifications' })).toBeDisabled();
});

test('On a paired device a setting that spends shows its value, and only the Mac changes it', async ({
  page,
  baseURL,
}) => {
  await asDevice(page, baseURL, undefined, ['askSpendUsd']);
  await page.goto(`${DEVICE_ORIGIN}/settings`);
  await page
    .getByRole('searchbox', { name: 'Search the settings by name or description' })
    .fill('questions to sessions');
  // The other cap, which this device was not told is the Mac's, still takes a number.
  await expect(
    page.getByRole('spinbutton', { name: 'Spend per day, all questions' }),
  ).toBeVisible();
  await page
    .getByRole('searchbox', { name: 'Search the settings by name or description' })
    .fill('Spend per question');
  // The page holds other things only the Mac changes, until the search has narrowed it.
  const shown = page.locator('[data-only-on-mac]').filter({ hasText: 'USD' });
  await expect(shown).toHaveText('1 USD · only on the Mac');
  await expect(page.getByRole('spinbutton', { name: 'Spend per question' })).toHaveCount(0);
});

test('On a paired device a stream whose heartbeats stop is opened again', async ({
  page,
  baseURL,
}) => {
  await asDevice(page, baseURL);
  // The first stream says its next heartbeat is due in 200 ms, and then nothing more.
  await page.addInitScript(() => {
    const Silent = window.EventSource;
    let first = true;
    window.EventSource = class extends Silent {
      constructor(url: string | URL) {
        super(url);
        if (!first || !String(url).endsWith('/api/events')) return;
        first = false;
        setTimeout(() => this.dispatchEvent(new MessageEvent('beat', { data: '200' })), 50);
      }
    };
  });
  await page.goto(`${DEVICE_ORIGIN}/todo`);
  const streams = () => page.evaluate(() => (window as unknown as { __streams: number }).__streams);
  await expect.poll(streams).toBe(2);
});

test('On a paired device the network coming back opens the event stream anew', async ({
  page,
  baseURL,
}) => {
  await asDevice(page, baseURL);
  await page.goto(`${DEVICE_ORIGIN}/todo`);
  const streams = () => page.evaluate(() => (window as unknown as { __streams: number }).__streams);
  await expect.poll(streams).toBeGreaterThan(0);
  const before = await streams();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(streams).toBe(before + 1);
});
