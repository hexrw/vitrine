// Teams (docs/teams.md): one made of a row from its menu, its heading first in the Sessions list
// with its lead's row on top; a second session added by its menu, a third by a drag, which asks; its
// page, opened from the heading: the goal changed in place, one taken out, who then stands among
// those no longer in it, and put back from Add sessions; a new session started in it, whose bar
// names the team; ended, and brought back by Undo with who was in it. Then what it works on: a task
// given to a member on the page, its own “done” that reaches the lead, and the whole team paused and
// let go on; its budget, and all its sessions stopped and archived. The same page on a phone:
// nothing sideways, controls a finger can hit, a session taken
// out from its sheet, and on a paired one its limits only read.
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
  TeamResponse,
} from '../../src/shared/types.ts';
import { asDevice, DEVICE_ORIGIN } from './device.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const TITLES = ['Team alpha: the cart', 'Team bravo: the payment', 'Team charlie: the receipt'];
const [ALPHA, BRAVO, CHARLIE] = TITLES as [string, string, string];
const TEAM = 'Checkout';

const list = (page: Page) => page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
const section = (page: Page) => list(page).getByRole('region', { name: `Team ${TEAM}` });
const row = (within: Locator, title: string) =>
  within.locator('[data-session-row]', {
    has: within.page().locator('[data-row-title]', { hasText: title }),
  });
const member = (page: Page, title: string) =>
  page.locator('#main [data-member]').filter({ hasText: title });
const toast = (page: Page, words: string) =>
  page.locator('[data-sonner-toast]', { hasText: words });

/** A menu grows in from its corner: an entry hovered while it does slides out from under the pointer. */
const grown = (page: Page) =>
  page
    .getByRole('menu')
    .first()
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => {}));

/** Three sessions in the shop project, and a way to put everything back. */
async function setup(page: Page) {
  const headers = await hostedHeaders(page);
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const ids: string[] = [];
  for (const title of TITLES) {
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title, cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    ids.push(((await res.json()) as HostedSessionResponse).session.id);
  }
  const hosted = async () =>
    (await (
      await page.request.get('/api/hosted-sessions', { headers })
    ).json()) as HostedSessionsResponse;
  return {
    ids: ids as [string, string, string],
    headers,
    hosted,
    shop,
    cleanup: async () => {
      const { sessions, teams } = await hosted();
      for (const t of teams ?? []) await page.request.delete(`/api/teams/${t.id}`, { headers });
      for (const s of sessions) {
        await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
      }
    },
  };
}

test('a team: made from a row, filled by menu and drag, its page, a session started in it, ended and back', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await page.setViewportSize({ width: 1440, height: 900 });
  const s = await setup(page);
  try {
    await page.goto('/sessions');
    await expect(row(list(page), CHARLIE)).toBeVisible({ timeout: 30_000 });
    // No team made: no heading of one, the rows sit under their project as before.
    await expect(list(page).locator('[data-team]')).toHaveCount(0);

    await test.step('made of a row from its menu, first in the list, the row its lead', async () => {
      await row(list(page), ALPHA).click({ button: 'right' });
      await grown(page);
      await page.getByRole('menuitem', { name: 'Add to team' }).hover();
      await page.getByRole('menuitem', { name: 'New team…' }).click();
      const dialog = page.getByRole('dialog', { name: 'New team' });
      await dialog.getByRole('textbox', { name: 'Name' }).fill(TEAM);
      await dialog.getByRole('textbox', { name: 'Goal' }).fill('One page from cart to paid');
      await dialog.getByRole('button', { name: 'Make team' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(row(section(page), ALPHA)).toBeVisible();
      await expect(row(section(page), ALPHA).locator('[data-team-lead]')).toBeVisible();
      await expect(list(page).locator('section[data-group]').first()).toHaveAccessibleName(
        `Team ${TEAM}`,
      );
      // It stands there once, not under its project too.
      await expect(row(list(page), ALPHA)).toHaveCount(1);
    });

    await test.step('a second one added by its menu, a third by a drag, which asks', async () => {
      await row(list(page), BRAVO).click({ button: 'right' });
      await grown(page);
      await page.getByRole('menuitem', { name: 'Add to team' }).hover();
      await page.getByRole('menuitem', { name: TEAM, exact: true }).click();
      await expect(row(section(page), BRAVO)).toBeVisible();

      const dragged = row(list(page), CHARLIE);
      await dragged.hover();
      const from = await dragged.locator('[data-reorder-handle]').boundingBox();
      const to = await section(page).locator('[data-group-heading]').boundingBox();
      if (!from || !to) throw new Error('no handle or heading');
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 8, { steps: 4 });
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
      await expect(section(page).locator('[data-drop="over"]')).toBeVisible();
      await page.mouse.up();
      const ask = page.getByRole('alertdialog');
      await expect(ask).toContainText(`to ${TEAM}?`);
      await ask.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(ask).toHaveCount(0);
      await expect(section(page).locator('[data-session-row]')).toHaveCount(3);
    });

    await test.step('its page, from its heading’s menu: who is in it, the lead first', async () => {
      await section(page).locator('[data-group-heading]').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Open the team' }).click();
      await expect(page).toHaveURL(/\/team\/[A-Za-z0-9_-]+$/);
      await expect(page.getByRole('heading', { level: 1, name: TEAM })).toBeVisible();
      await expect(page.locator('#main [data-member]')).toHaveCount(3);
      await expect(page.locator('#main [data-member]').first()).toContainText(ALPHA);
      await expect(member(page, ALPHA).locator('[data-team-lead]')).toBeVisible();
      await expect(page.locator('[data-team-facts]')).toContainText('Made by you');
    });

    await test.step('the goal, changed where it stands', async () => {
      await expect(page.locator('[data-team-goal]')).toHaveText('One page from cart to paid');
      await page.getByRole('button', { name: 'Change the goal' }).click();
      const goal = page.getByRole('textbox', { name: 'Goal' });
      await expect(goal).toBeFocused();
      await goal.fill('Pay without leaving the cart');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('[data-team-goal]')).toHaveText('Pay without leaving the cart');
      await page.reload();
      await expect(page.locator('[data-team-goal]')).toHaveText('Pay without leaving the cart');
    });

    await test.step('one taken out stands among those no longer in it, and is added again', async () => {
      await member(page, CHARLIE).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Take out of team' }).click();
      await expect(toast(page, `Took 1 session out of ${TEAM}`)).toBeVisible();
      await expect(page.locator('#main [data-member]')).toHaveCount(2);
      await page.getByRole('button', { name: /^No longer in it/ }).click();
      await expect(page.locator('[data-past-member]')).toContainText('Taken out by you');

      await page.getByRole('button', { name: 'Add sessions…' }).click();
      const dialog = page.getByRole('dialog', { name: `Add sessions to ${TEAM}` });
      await dialog.getByRole('searchbox', { name: 'Find a session' }).fill('receipt');
      await expect(dialog.locator('[data-addable]')).toHaveCount(1);
      await dialog.getByRole('checkbox', { name: CHARLIE }).click();
      await dialog.getByRole('button', { name: 'Add 1' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('#main [data-member]')).toHaveCount(3);
    });

    await test.step('a new session in it: the dialog has the team, the session’s bar names it', async () => {
      await page.getByRole('link', { name: `New session in ${TEAM}` }).click();
      const dialog = page.getByRole('dialog', { name: 'New session' });
      await expect(dialog.getByRole('combobox', { name: 'Team' })).toContainText(TEAM);
      await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('shop');
      await dialog.getByRole('button', { name: 'Start session' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(section(page).locator('[data-session-row]')).toHaveCount(4);
      const chip = page.locator('[data-team-mark]');
      await expect(chip).toHaveAccessibleName(`Team ${TEAM}`);
      await chip.click();
      await expect(page.locator('[data-teammate]')).toHaveCount(4);
      await page.getByRole('menuitem', { name: 'Open the team' }).click();
      await expect(page.locator('#main [data-member]')).toHaveCount(4);
    });

    await test.step('ended, its sessions stay; Undo brings it back with who was in it', async () => {
      await page.getByRole('button', { name: `${TEAM}: more`, exact: true }).click();
      await page.getByRole('menuitem', { name: /^End team/ }).click();
      await expect(page.locator('[data-team-ended]')).toContainText('This team has ended');
      await expect(page.locator('#main [data-member]')).toHaveCount(0);
      expect((await s.hosted()).sessions).toHaveLength(4);
      await toast(page, `Ended the team ${TEAM}`).getByRole('button', { name: 'Undo' }).click();
      await expect(page.locator('[data-team-ended]')).toHaveCount(0);
      await expect(page.locator('#main [data-member]')).toHaveCount(4);
      await expect(member(page, ALPHA).locator('[data-team-lead]')).toBeVisible();
    });
    expect(problems).toEqual([]);
  } finally {
    await s.cleanup();
  }
});

/** `vitrine <args>` as a session of the team runs it in its own terminal, on the e2e store. */
async function runAs(s: Awaited<ReturnType<typeof setup>>, hostedId: string, args: string[]) {
  const session = (await s.hosted()).sessions.find((x) => x.id === hostedId)?.claudeSessionId;
  if (!session) throw new Error('the session has not started');
  const root = dirname(dirname(s.shop));
  await promisify(execFile)(
    join(process.cwd(), 'scripts', 'pinned-bun'),
    [join(process.cwd(), 'src', 'cli', 'main.ts'), ...args],
    {
      cwd: s.shop,
      env: {
        PATH: process.env.PATH ?? '',
        ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
        HOME: root,
        VITRINE_HOME: join(root, 'vitrine'),
        CLAUDE_CONFIG_DIR: join(root, 'claude'),
        CLAUDE_CODE_SESSION_ID: session,
        VITRINE_TERMINAL: hostedId,
        VITRINE_PROVIDER_SYNC: 'off',
        VITRINE_CLASSIFIER_MODEL: 'off',
      },
    },
  );
}

test('a task given on the page, its report to the lead, the team paused and let go on', async ({
  page,
}) => {
  // What became of a message shows with the page's next read, up to ten seconds later.
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const s = await setup(page);
  try {
    const [alpha, bravo] = s.ids;
    const made = await page.request.post('/api/teams', {
      headers: s.headers,
      data: { name: TEAM, members: s.ids, lead: alpha },
    });
    expect(made.ok()).toBe(true);
    const { team } = (await made.json()) as TeamResponse;
    const messages = page.getByRole('region', { name: 'Messages' });

    await test.step('a task for one member, from its menu, said beforehand and sent by keys', async () => {
      await page.goto(`/team/${team.id}`);
      await expect(page.locator('#main [data-member]')).toHaveCount(3, { timeout: 30_000 });
      await expect(messages).toContainText('Nothing written yet');
      await expect(member(page, BRAVO)).toContainText('Idle', { timeout: 30_000 });
      await member(page, BRAVO).click({ button: 'right' });
      await grown(page);
      await page.getByRole('menuitem', { name: 'Give a task…' }).click();
      const dialog = page.getByRole('dialog', { name: `Give a task in ${TEAM}` });
      await expect(dialog.getByRole('combobox', { name: 'To' })).toContainText(BRAVO);
      await expect(dialog.getByRole('switch', { name: 'Give it as a task' })).toBeChecked();
      await expect(dialog.getByRole('region', { name: 'What happens' })).toContainText(
        'Delivered now',
      );
      const text = dialog.getByRole('textbox', { name: 'Task' });
      await expect(text).toBeFocused();
      await text.fill('Take coupons in the payment');
      await text.press('ControlOrMeta+Enter');
      await expect(dialog).toHaveCount(0);
      const given = messages.locator('[data-team-message="task"]');
      await expect(given).toContainText(`You gave a task to ${BRAVO}`);
      await expect(given.locator('[data-team-outcome]')).toHaveText('Delivered', {
        timeout: 30_000,
      });
      await expect(
        page
          .locator('#main [data-member]', { hasText: BRAVO })
          .locator('[data-member-fact="task"]'),
      ).toContainText('Take coupons in the payment');
    });

    await test.step('it says done from its own session: on its card, and typed to the lead', async () => {
      await expect(member(page, BRAVO)).toContainText('Idle', { timeout: 30_000 });
      await runAs(s, bravo, ['team', 'done', 'Coupons are taken, the tests pass']);
      await expect(member(page, BRAVO).locator('[data-member-fact="says"]')).toContainText(
        'Coupons are taken, the tests pass',
        { timeout: 30_000 },
      );
      const report = messages.locator('[data-team-message="report"]');
      await expect(report).toContainText(`${BRAVO} reported to ${ALPHA}`);
      await expect(report.locator('[data-team-outcome]')).toHaveText('Delivered', {
        timeout: 30_000,
      });
      // The newest stands first.
      await expect(messages.locator('[data-team-message]').first()).toContainText('reported to');
    });

    await test.step('paused: on the page, on its heading in the list, until Go on', async () => {
      const notice = page.locator('[data-team-paused-notice="owner"]');
      const pause = page.locator('#main').getByRole('button', { name: 'Pause', exact: true });
      await pause.click();
      await expect(notice).toContainText('Paused by you');
      await expect(pause).toHaveCount(0);
      await expect(notice.getByRole('button', { name: 'Go on' })).toBeFocused();

      await page.goto('/sessions');
      const word = section(page).locator('[data-team-paused]');
      await expect(word).toContainText('paused', { timeout: 30_000 });
      await section(page).locator('[data-group-heading]').click({ button: 'right' });
      await grown(page);
      await page.getByRole('menuitem', { name: 'Open the team' }).click();

      await notice.getByRole('button', { name: 'Go on' }).click();
      await expect(notice).toHaveCount(0);
      await expect(pause).toBeFocused();
      await page.goto('/sessions');
      await expect(section(page).locator('[data-session-row]')).toHaveCount(3);
      await expect(word).toHaveCount(0);
    });
  } finally {
    await s.cleanup();
  }
});

test('a team’s budget is kept; all its sessions are stopped, then archived, each after a question', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const s = await setup(page);
  try {
    const made = await page.request.post('/api/teams', {
      headers: s.headers,
      data: { name: TEAM, members: s.ids, lead: s.ids[0] },
    });
    const { team } = (await made.json()) as TeamResponse;
    await page.goto(`/team/${team.id}`);
    const cost = page.locator('[data-team-section="cost"]');
    const budget = cost.getByRole('switch', { name: 'Budget for a day' });
    const dollars = cost.getByRole('spinbutton', { name: 'Budget for a day' });

    await test.step('a budget: switched on, changed, there after a reload', async () => {
      await budget.click();
      await expect(toast(page, 'Limits saved')).toBeVisible();
      await expect(dollars).toHaveValue('10');
      await dollars.fill('25');
      await dollars.press('Enter');
      await expect(cost.locator('[data-team-cost="byItself"]')).toContainText('of $25');
      await page.reload();
      await expect(dollars).toHaveValue('25');
    });

    const ask = page.getByRole('alertdialog');
    const choose = async (entry: RegExp) => {
      await page.getByRole('button', { name: `${TEAM}: more`, exact: true }).click();
      await grown(page);
      await page.getByRole('menuitem', { name: entry }).click();
    };
    const states = async () => (await s.hosted()).sessions.map((x) => x.state);

    await test.step('Stop all names how many, and Cancel stops none', async () => {
      await choose(/^Stop all \(3\)/);
      await expect(ask).toContainText(`Stop 3 sessions of ${TEAM}?`);
      await ask.getByRole('button', { name: 'Cancel' }).click();
      await expect(ask).toHaveCount(0);
      expect((await states()).filter((x) => x === 'running')).toHaveLength(3);
      await choose(/^Stop all \(3\)/);
      await ask.getByRole('button', { name: 'Stop 3' }).click();
      await expect.poll(async () => (await states()).includes('running')).toBe(false);
    });

    await test.step('Archive all asks as Done does; the toast brings them back', async () => {
      await choose(/^Archive all \(3\)/);
      await ask.locator('[data-done-archive]').click();
      const archived = async () =>
        (await s.hosted()).sessions.filter((x) => x.archivedAt != null).length;
      await expect.poll(archived).toBe(3);
      await page
        .locator('[data-sonner-toast]')
        .getByRole('button', { name: 'Undo' })
        .first()
        .click();
      await expect.poll(archived).toBe(0);
    });
  } finally {
    await s.cleanup();
  }
});

test('a team that is not there says so', async ({ page }) => {
  await page.goto('/team/no-such-team');
  await expect(
    page.getByRole('heading', { name: 'There is no team at this address' }),
  ).toBeVisible();
  await expect(page.locator('#main').getByRole('link', { name: 'All sessions' })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('the page: nothing sideways, 44 px under a finger, a session taken out from its sheet', async ({
    page,
  }) => {
    const s = await setup(page);
    try {
      const made = await page.request.post('/api/teams', {
        headers: s.headers,
        data: {
          name: TEAM,
          goal: 'One page from cart to paid, for every basket the shop takes, coupons and gifts too',
          members: s.ids,
          lead: s.ids[0],
        },
      });
      expect(made.ok()).toBe(true);
      const { team } = (await made.json()) as TeamResponse;
      await page.goto(`/team/${team.id}`);
      await expect(page.locator('#main [data-member]')).toHaveCount(3, { timeout: 30_000 });
      const sideways = await page.evaluate(() => {
        const box = document.querySelector('[data-page-scroll]') ?? document.documentElement;
        return box.scrollWidth - box.clientWidth;
      });
      expect(sideways).toBe(0);

      const controls = [
        page.getByRole('button', { name: 'Change the goal' }),
        page.locator('#main').getByRole('button', { name: 'Message…' }),
        page.locator('#main').getByRole('button', { name: 'Pause', exact: true }),
        page.getByRole('button', { name: `${TEAM}: more`, exact: true }),
        member(page, BRAVO).getByRole('button', { name: `${BRAVO}: more` }),
      ];
      for (const control of controls) {
        // Its own height, or the area the phone's rule draws round it (app.css, "Targets on a phone").
        const height = await control.evaluate((el) =>
          Math.max(
            el.getBoundingClientRect().height,
            Number.parseFloat(getComputedStyle(el, '::after').height) || 0,
          ),
        );
        expect(Math.round(height)).toBeGreaterThanOrEqual(44);
      }
      // Teams are arranged at a desk: a phone, always simple, takes one out and makes no lead.
      await expect(page.getByRole('button', { name: 'Add sessions…' })).toHaveCount(0);
      await member(page, BRAVO)
        .getByRole('button', { name: `${BRAVO}: more` })
        .tap();
      const sheet = page.locator('[data-sheet-menu]');
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('[data-sheet-entry="makeLead"]')).toHaveCount(0);
      await sheet.locator('[data-sheet-entry="leaveTeam"]').tap();
      await expect(page.locator('#main [data-member]')).toHaveCount(2);
    } finally {
      await s.cleanup();
    }
  });

  test('a paired phone reads a team’s limits and changes none', async ({ page, baseURL }) => {
    const s = await setup(page);
    try {
      const made = await page.request.post('/api/teams', {
        headers: s.headers,
        data: { name: TEAM, members: s.ids, lead: s.ids[0] },
      });
      const { team } = (await made.json()) as TeamResponse;
      const limits = page.locator('[data-team-section="cost"]');
      await page.goto(`/team/${team.id}`);
      await expect(limits.getByRole('switch')).toHaveCount(2, { timeout: 30_000 });
      await expect(limits.locator('[data-only-on-mac]')).toHaveCount(0);

      await asDevice(page, baseURL);
      await page.goto(`${DEVICE_ORIGIN}/team/${team.id}`);
      await expect(limits.locator('[data-only-on-mac]')).toHaveText(
        [/^No budget · only on the Mac$/, /^As in Settings · only on the Mac$/],
        { timeout: 30_000 },
      );
      await expect(limits.getByRole('switch')).toHaveCount(0);
      // Pausing it and writing to it are the owner's from there too.
      await expect(
        page.locator('#main').getByRole('button', { name: 'Pause', exact: true }),
      ).toBeVisible();
    } finally {
      await s.cleanup();
    }
  });
});
