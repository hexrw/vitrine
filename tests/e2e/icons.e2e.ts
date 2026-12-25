// Icons (docs/icons.md) against the e2e server, whose icon sets come from a stand-in CDN
// (tests/fake-icon-cdn.ts): each row of the Sessions list shows a mark at its left without
// changing its height or taking more than the mark and a gap from the title; Change icon… from a
// row's menu by mouse and by keys changes the mark, which a reload keeps; the session's own
// `vitrine icon` afterwards changes nothing; Let the session choose takes it back; a project's
// icon chosen on its page shows on its heading in the list, and Change icon… in the heading's menu
// changes it there, by mouse and by keys.
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Locator, type Page, test } from '@playwright/test';
import type {
  HostedSession,
  HostedSessionResponse,
  HostedSessionsResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

const ONE = 'Icons: cart rounding';
const TWO = 'Icons: tax report';

async function setup(page: Page) {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const project = projects.find((p) => p.name === 'shop');
  const shop = project?.roots[0]?.path;
  if (!project || !shop) throw new Error('no folder for shop');
  const made: HostedSession[] = [];
  for (const title of [ONE, TWO]) {
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title, cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    made.push(((await res.json()) as HostedSessionResponse).session);
  }
  const list = async () =>
    (
      (await (
        await page.request.get('/api/hosted-sessions', { headers })
      ).json()) as HostedSessionsResponse
    ).sessions.filter((s) => made.some((m) => m.id === s.id));
  // Each runs a Claude session the board knows, which its icon belongs to.
  await expect
    .poll(
      async () => {
        const rows = await list();
        const known = await Promise.all(
          rows.map(async (s) =>
            s.claudeSessionId
              ? (await page.request.get(`/api/sessions/${s.claudeSessionId}`)).ok()
              : false,
          ),
        );
        return known.filter(Boolean).length;
      },
      { timeout: 30_000 },
    )
    .toBe(2);
  const sessions = await list();
  const claudeOf = (id: string) => sessions.find((s) => s.id === id)?.claudeSessionId ?? '';
  return {
    project,
    shop,
    one: made[0] as HostedSession,
    two: made[1] as HostedSession,
    claudeOf,
    icon: async (id: string) => (await list()).find((s) => s.id === id)?.icon ?? null,
    cleanup: async () => {
      for (const s of made) await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
      await page.request.delete(`/api/projects/${project.id}/icon`);
    },
  };
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
const rowOf = (page: Page, id: string) =>
  nav(page).locator('[data-session-row]', {
    has: page.locator(`[data-session-link][href$="/${id}"]`),
  });
const mark = (row: Locator) => row.locator('[data-icon-mark]');

/**
 * ↓ through the open menu until `item` has the focus, each press waited for: the menu moves the
 * focus a moment after the key (Radix's roving focus, on a timer), so a press sent before that
 * would start from the same entry and land where the last one did.
 */
async function downTo(page: Page, item: Locator): Promise<void> {
  for (let i = 0; i < 40 && !(await item.evaluate((el) => el === document.activeElement)); i++) {
    const before = await page.evaluateHandle(() => document.activeElement);
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction((was) => document.activeElement !== was, before);
    await before.dispose();
  }
}

/** The palette colour's value as the page computes it. */
const tokenColor = (page: Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.createElement('span');
    probe.style.color = `var(--icon-${n})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

test('marks on the rows, Change icon… by mouse and by keys, the session kept from overwriting it', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.setViewportSize({ width: 1440, height: 900 });
  const s = await setup(page);
  try {
    await page.goto('/sessions');
    const one = rowOf(page, s.one.id);
    const two = rowOf(page, s.two.id);
    await expect(one).toBeVisible({ timeout: 30_000 });

    // A mark on every row: the default until one is chosen, its letter, quieter.
    await expect(mark(one)).toHaveAttribute('data-icon-mark', 'default');
    // Its letter, drawn as an image: nothing of it in the row's text.
    await expect(mark(one).locator('[data-icon-glyph]')).toHaveAttribute(
      'style',
      /%3EI%3C%2Ftext%3E/,
    );
    await expect(mark(one)).toHaveText('');
    // The row keeps its height; the title gives up the mark's width and a gap, no more.
    const after = {
      row: (await one.boundingBox())?.height ?? 0,
      title: (await one.locator('[data-row-title]').boundingBox())?.width ?? 0,
      mark: (await mark(one).boundingBox())?.width ?? 0,
    };
    await one.evaluate((el) => {
      el.querySelector('[data-icon-mark]')?.remove();
      const link = el.querySelector<HTMLElement>('[data-session-link]');
      if (link) link.style.paddingLeft = '1rem';
    });
    const before = {
      row: (await one.boundingBox())?.height ?? 0,
      title: (await one.locator('[data-row-title]').boundingBox())?.width ?? 0,
    };
    expect(after.mark).toBe(22);
    expect(after.row).toBe(before.row);
    expect(before.title - after.title).toBeLessThanOrEqual(after.mark + 8 + 0.5);
    await page.reload();
    await expect(mark(one)).toBeVisible();

    // By mouse: the row's menu, a search, an icon, a colour, Save.
    await one.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await menu.getByRole('menuitem', { name: 'Change icon…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change icon' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('searchbox', { name: 'Search icons' }).fill('bug');
    await dialog.getByRole('option', { name: 'lucide:bug', exact: true }).click();
    await dialog.getByRole('radio', { name: 'Violet' }).click();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(mark(one)).toHaveAttribute('data-icon-mark', 'icon');
    const violet = await tokenColor(page, 'violet');
    await expect(mark(one)).toHaveCSS('color', violet);
    expect(await s.icon(s.one.id)).toEqual({ name: 'lucide:bug', color: 'violet', by: 'owner' });
    await page.reload();
    await expect(mark(one)).toHaveAttribute('data-icon-mark', 'icon');
    await expect(mark(one)).toHaveCSS('color', violet);
    await expect(mark(one).locator('[data-icon-glyph]')).toHaveCount(1);

    // By keys: Shift+F10 on the row, down to Change icon…, type, ↓ into the icons, Enter, Tab to
    // the colours, → to the next, then ⌘ or Ctrl+Enter saves.
    await two.locator('[data-session-link]').focus();
    await page.keyboard.press('Shift+F10');
    const change = menu.getByRole('menuitem', { name: 'Change icon…' });
    await downTo(page, change);
    await expect(change).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('searchbox', { name: 'Search icons' })).toBeFocused();
    await page.keyboard.type('rocket');
    const rocket = dialog.getByRole('option', { name: 'lucide:rocket', exact: true });
    // The search's answer, not the suggestions shown while the field was empty.
    await expect(dialog.getByText(/^1 icon\b/)).toBeVisible();
    await expect(rocket).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(rocket).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(rocket).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Tab');
    const chosen = dialog.getByRole('radio', { checked: true });
    await expect(chosen).toBeFocused();
    const from = (await chosen.getAttribute('aria-label')) ?? '';
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('radio', { name: from })).not.toBeFocused();
    await page.keyboard.press('Space');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(dialog).toHaveCount(0);
    await expect(mark(two)).toHaveAttribute('data-icon-mark', 'icon');
    const second = await s.icon(s.two.id);
    expect(second?.name).toBe('lucide:rocket');
    expect(second?.color).not.toBe(from.toLowerCase());

    // The session's own `vitrine icon` afterwards: the owner's choice stays.
    const root = dirname(dirname(s.shop));
    const { stdout } = await promisify(execFile)(
      join(process.cwd(), 'scripts', 'pinned-bun'),
      [join(process.cwd(), 'src', 'cli', 'main.ts'), 'icon', 'lucide:house', '--color', 'red'],
      {
        cwd: s.shop,
        env: {
          PATH: process.env.PATH ?? '',
          HOME: root,
          VITRINE_HOME: join(root, 'vitrine'),
          CLAUDE_CONFIG_DIR: join(root, 'claude'),
          VITRINE_PROVIDER_SYNC: 'off',
          // Nowhere: the command must not need the CDN to keep the owner's choice.
          VITRINE_ICON_CDN: 'http://127.0.0.1:9',
          CLAUDE_CODE_SESSION_ID: s.claudeOf(s.one.id),
        },
      },
    );
    expect(stdout).toContain("kept: the owner chose this session's icon (lucide:bug violet)");
    await page.reload();
    await expect(mark(one)).toHaveCSS('color', violet);
    expect((await s.icon(s.one.id))?.name).toBe('lucide:bug');

    // Let the session choose: it picked none, so its letter comes back.
    await one.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Change icon…' }).click();
    await dialog.getByRole('button', { name: 'Let the session choose' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(mark(one)).toHaveAttribute('data-icon-mark', 'default');
    expect(problems).toEqual([]);
  } finally {
    await s.cleanup();
  }
});

test('a project’s icon: chosen on its page, shown and changed on its heading in the list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const s = await setup(page);
  try {
    await page.goto(`/p/${s.project.id}`);
    await page.getByRole('button', { name: 'Change icon…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change icon' });
    await dialog.getByRole('searchbox', { name: 'Search icons' }).fill('house');
    await dialog.getByRole('option', { name: 'lucide:house', exact: true }).click();
    await dialog.getByRole('radio', { name: 'Gold' }).click();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-change-icon] [data-icon-mark="icon"]')).toBeVisible();

    await page.goto('/sessions');
    const heading = page.locator(`[data-group-heading="p:${s.project.id}"]`);
    await expect(heading.locator('[data-icon-mark="icon"]')).toBeVisible({ timeout: 30_000 });
    await expect(heading.locator('[data-icon-mark]')).toHaveCSS(
      'color',
      await tokenColor(page, 'gold'),
    );

    // From the heading's menu, by mouse: a right-click, Change icon…, the same picker.
    const projectIcon = async () =>
      ((await (await page.request.get('/api/projects')).json()) as ProjectsResponse).projects.find(
        (p) => p.id === s.project.id,
      )?.icon ?? null;
    const menu = page.getByRole('menu');
    await heading.click({ button: 'right' });
    await expect(menu).toHaveAccessibleName(/shop/);
    await menu.getByRole('menuitem', { name: 'Change icon…' }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('searchbox', { name: 'Search icons' }).fill('bug');
    await dialog.getByRole('option', { name: 'lucide:bug', exact: true }).click();
    await dialog.getByRole('radio', { name: 'Teal' }).click();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(heading.locator('[data-icon-mark]')).toHaveCSS(
      'color',
      await tokenColor(page, 'teal'),
    );
    expect(await projectIcon()).toEqual({ name: 'lucide:bug', color: 'teal', by: 'owner' });

    // By keys: the heading focused, Shift+F10, down to Change icon…, Enter, type, ↓, Enter, then
    // ⌘ or Ctrl+Enter saves; the focus comes back to the heading.
    await heading.focus();
    await page.keyboard.press('Shift+F10');
    const change = menu.getByRole('menuitem', { name: 'Change icon…' });
    await downTo(page, change);
    await expect(change).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('searchbox', { name: 'Search icons' })).toBeFocused();
    await page.keyboard.type('rocket');
    const rocket = dialog.getByRole('option', { name: 'lucide:rocket', exact: true });
    await expect(dialog.getByText(/^1 icon\b/)).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(rocket).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(dialog).toHaveCount(0);
    await expect(heading).toBeFocused();
    await expect.poll(async () => (await projectIcon())?.name).toBe('lucide:rocket');
    await expect(heading.locator('[data-icon-mark="icon"]')).toBeVisible();
  } finally {
    await s.cleanup();
  }
});
