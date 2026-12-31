// Which session an action acts on (docs/web.md, "Where an action lives"), against the e2e server's
// session daemon: with one session open and others listed, an entry of a row's menu acts on that
// row (right-click, the "more" button, Shift+F10), the menu on rows chosen together on those rows
// and an unchosen row's on that row alone, the terminal bar's on the open session and never on one
// opened while it was open, the palette's on the open session under its title, and a key on the
// row that has the focus. "Accept prompts by itself" is the switch looked at: it lets a session act
// without being asked, so turning it on asks first, and while the setting accepts nothing the entry
// leads to the setting.
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

async function api(page: Page) {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const list = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions;
  return {
    start: async (title: string) => {
      const res = await page.request.post('/api/hosted-sessions', {
        headers,
        data: { cwd: shop, title, cols: 100, rows: 30 },
      });
      expect(res.status()).toBe(201);
      return ((await res.json()) as HostedSessionResponse).session;
    },
    remove: (id: string) => page.request.delete(`/api/hosted-sessions/${id}`, { headers }),
    /** Which of these sessions are switched on, and which kept awake, by title. */
    facts: async (sessions: readonly HostedSession[]) => {
      const now = await list();
      const of = (s: HostedSession) => now.find((x) => x.id === s.id);
      return {
        switched: sessions.filter((s) => of(s)?.autoAccept?.switch === true).map((s) => s.title),
        awake: sessions.filter((s) => of(s)?.keepAwake === true).map((s) => s.title),
      };
    },
  };
}

test('each way of asking acts on the session it names', async ({ page }) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const s = await api(page);
  const made: HostedSession[] = [];
  for (const title of ['Alpha row', 'Bravo open', 'Charlie row']) made.push(await s.start(title));
  const [a, b, c] = made;
  if (!a || !b || !c) throw new Error('not started');
  const switched = async () => (await s.facts(made)).switched;
  // The switch counts only while the setting accepts something, for the sessions switched on.
  await page.request.patch('/api/settings', {
    data: { autoAccept: 'edits', autoAcceptSessions: 'switched' },
  });
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

  try {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`/sessions/${b.id}`);
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const rowOf = (id: string) => nav.locator(`[data-session-link][href$="/${id}"]`);
    const rowBox = (id: string) =>
      nav.locator('li', { has: page.locator(`[data-session-link][href$="/${id}"]`) });
    /** Its row says so in its description (its tooltip). */
    const ACCEPTS = /Accepts permission prompts by itself/;
    await expect(rowOf(a.id)).toBeVisible();
    await expect(page.locator('[data-terminal-title]')).toHaveText('Bravo open');
    const menu = page.getByRole('menu');
    // Under On its own, with the other ways a session goes on with nobody there.
    const own = menu.getByRole('menuitem', { name: 'On its own' });
    const entry = menu.getByRole('menuitemcheckbox', { name: 'Accept prompts by itself' });
    // Turning it on asks once, naming the session and what it will answer.
    const ask = page.getByRole('alertdialog');
    const confirmOn = async (title: string) => {
      await expect(ask.getByRole('heading')).toHaveText(`Accept prompts by itself for “${title}”?`);
      await ask.getByRole('button', { name: 'Switch on' }).click();
      await expect(ask).toHaveCount(0);
    };

    await test.step('turning it on asks first; Cancel keeps it off', async () => {
      await rowOf(a.id).click({ button: 'right' });
      await own.click();
      await entry.click();
      await expect(ask).toContainText(
        'It will answer: file edits and new files, after 20 s. Questions, plans and what the never list holds still wait for you.',
      );
      await ask.getByRole('button', { name: 'Cancel' }).click();
      await expect(ask).toHaveCount(0);
      expect(await switched()).toEqual([]);
    });

    await test.step('a row’s menu, with another session open', async () => {
      await rowOf(a.id).click({ button: 'right' });
      await own.click();
      await entry.click();
      await confirmOn('Alpha row');
      await expect.poll(switched).toEqual(['Alpha row']);
      await expect(rowOf(a.id)).toHaveAccessibleDescription(ACCEPTS);

      const charlie = rowBox(c.id);
      await charlie.hover();
      await charlie.getByRole('button', { name: 'Charlie row: more' }).click();
      await own.click();
      await entry.click();
      await confirmOn('Charlie row');
      await expect.poll(switched).toEqual(['Alpha row', 'Charlie row']);
      await expect(rowOf(c.id)).toHaveAccessibleDescription(ACCEPTS);

      // From the keyboard on Alpha's row: off again for Alpha alone, without a question.
      await rowOf(a.id).focus();
      await page.keyboard.press('Shift+F10');
      await own.focus();
      await page.keyboard.press('ArrowRight');
      await expect(entry).toBeChecked();
      await entry.focus();
      await page.keyboard.press('Enter');
      await expect(ask).toHaveCount(0);
      await expect.poll(switched).toEqual(['Charlie row']);
      await expect(rowOf(a.id)).not.toHaveAccessibleDescription(ACCEPTS);
    });

    await test.step('rows chosen together, and a row left out of the choice', async () => {
      await rowOf(a.id).click({ modifiers: [mod] });
      await rowOf(c.id).click({ modifiers: [mod] });
      await rowOf(a.id).click({ button: 'right' });
      await expect(menu).toHaveAccessibleName('Actions for 2 chosen');
      await expect(own).toHaveCount(0);
      await expect(entry).toHaveCount(0);
      await menu.getByRole('menuitemcheckbox', { name: 'Keep 2 awake' }).click();
      await expect
        .poll(async () => (await s.facts(made)).awake)
        .toEqual(['Alpha row', 'Charlie row']);
      // The open row is not among them: its menu is its own.
      await rowOf(b.id).click({ button: 'right' });
      await expect(menu).toHaveAccessibleName('Actions for Bravo open');
      await own.click();
      await entry.click();
      await confirmOn('Bravo open');
      await expect.poll(switched).toEqual(['Bravo open', 'Charlie row']);
      await nav.getByRole('button', { name: 'Clear the choice' }).click();
    });

    await test.step('the bar’s menu: the open session, and closed when another opens', async () => {
      await rowOf(a.id).click();
      await expect(page.locator('[data-terminal-title]')).toHaveText('Alpha row');
      const more = page.locator('[data-terminal-bar]').getByRole('button', { name: /: more$/ });
      await more.click();
      await own.click();
      await entry.click();
      await confirmOn('Alpha row');
      await expect.poll(switched).toEqual(['Alpha row', 'Bravo open', 'Charlie row']);
      // Open on Alpha while Bravo opens again (Back): it goes, rather than act on Bravo.
      await more.click();
      await own.click();
      await expect(entry).toBeVisible();
      await page.evaluate(() => history.back());
      await expect(page.locator('[data-terminal-title]')).toHaveText('Bravo open');
      await expect(menu).toHaveCount(0);
    });

    await test.step('the palette: the open session, under its title', async () => {
      await rowOf(a.id).focus();
      await page.keyboard.press(`${mod}+k`);
      const palette = page.getByRole('dialog');
      await expect(palette.getByRole('combobox')).toBeFocused();
      await page.keyboard.type('accept prompts');
      await expect(
        palette.locator('[cmdk-group-heading]', { hasText: 'Bravo open' }),
      ).toBeVisible();
      await page.keyboard.press('Enter');
      await expect.poll(switched).toEqual(['Alpha row', 'Charlie row']);
    });

    await test.step('a key: the row that has the focus, not the open one', async () => {
      await rowOf(c.id).focus();
      await page.keyboard.press('e');
      const done = page.getByRole('alertdialog');
      await expect(done.getByRole('heading')).toHaveText('Done with “Charlie row”?');
      await expect(done.getByRole('button', { name: 'Cancel' })).toBeFocused();
      // Settled: what it leaves open is read.
      await expect(done.getByText('Looking at what it leaves open')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(done).toHaveCount(0);
      await rowOf(c.id).focus();
      await page.keyboard.press('x');
      await expect(rowBox(c.id).locator('[data-chosen]')).toHaveAttribute('data-chosen', 'true');
      await expect(rowBox(b.id).locator('[data-chosen]')).toHaveAttribute('data-chosen', 'false');
    });

    await test.step('while the setting accepts nothing, the entry opens it instead', async () => {
      await page.request.patch('/api/settings', { data: { autoAccept: 'nothing' } });
      await page.goto(`/sessions/${b.id}`);
      await rowOf(a.id).click({ button: 'right' });
      await own.click();
      const way = menu.getByRole('menuitem', { name: /^Accept prompts by itself/ });
      await expect(way).toContainText(
        'Nothing is accepted yet: opens Settings, Permission prompts',
      );
      await way.click();
      await expect(page).toHaveURL(/\/settings\?q=Accept/);
      expect(await switched()).toEqual(['Alpha row', 'Charlie row']);
    });
    expect(problems).toEqual([]);
  } finally {
    await page.request.patch('/api/settings', {
      data: { autoAccept: 'nothing', autoAcceptSessions: 'hosted' },
    });
    for (const m of made) await s.remove(m.id);
  }
});
