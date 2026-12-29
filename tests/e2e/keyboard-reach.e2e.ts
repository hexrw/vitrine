// Keyboard reach (docs/web.md, "Where an action lives"): from a page just loaded, Tab alone reaches
// the first session row, the open session's terminal or chat box, and the board's first card in a
// few presses: "Skip to the list" and "Skip to content" links show on focus, the main sidebar and
// each list are one Tab stop, the arrows move inside a list, and a row's "more" button is reached
// from the row with the right arrow. Fails above the bounds below.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type { HostedSessionResponse, ProjectsResponse } from '../../src/shared/types.ts';
import { eachTestFromNoSessions } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] } });

// The list below holds this test's two sessions and no other: the arrows and j move between them.
eachTestFromNoSessions();

/**
 * Tab presses from the start of a page just loaded until `target` has the focus; null past `max`.
 * The start: nothing focused, as after a load (a session's terminal takes the focus by itself).
 */
async function tabsTo(page: Page, target: Locator, max = 80): Promise<number | null> {
  await page.evaluate(() => {
    const body = document.body;
    body.tabIndex = -1;
    body.focus();
    body.removeAttribute('tabindex');
  });
  for (let n = 1; n <= max; n++) {
    await page.keyboard.press('Tab');
    if (
      await target
        .evaluate((el) => el === document.activeElement || el.contains(document.activeElement))
        .catch(() => false)
    ) {
      return n;
    }
  }
  return null;
}

test('Tab reaches a session row, the terminal and a board card in a few presses', async ({
  page,
}) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  const made: string[] = [];
  for (const title of ['Reach one', 'Reach two']) {
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title, cols: 100, rows: 30 },
    });
    made.push(((await res.json()) as HostedSessionResponse).session.id);
  }
  const [one, two] = made;
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    const counts: Record<string, number | null> = {};

    await page.goto('/sessions');
    const firstRow = page.locator('[data-session-link]').first();
    await expect(firstRow).toBeVisible();
    counts.row = await tabsTo(page, firstRow);
    // On the row the keyboard is on, what a hover says shows beside it, and a screen reader hears
    // it as the row's description; Esc closes it, and the next row shows its own.
    const facts = page.locator('[data-row-tip]');
    await expect(facts).toBeVisible();
    await expect(facts).toContainText(/Last active /);
    await expect(firstRow).toHaveAccessibleDescription(/Last active /);
    await page.keyboard.press('Escape');
    await expect(facts).toHaveCount(0);
    await expect(firstRow).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[data-session-link]').nth(1)).toBeFocused();
    await expect(facts).toBeVisible();
    // A full stop opens the menu of the row in focus; Esc gives the focus back to the list.
    await page.keyboard.press('.');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.locator('[data-session-link]').nth(1).focus();
    await page.keyboard.press('Tab');
    await expect(facts).toHaveCount(0);

    await page.goto(`/sessions/${one}`);
    await expect(page.locator('[data-terminal-title]')).toHaveText('Reach one');
    const input = page.locator('[data-terminal] .xterm-helper-textarea, textarea[data-chat-input]');
    counts.terminal = await tabsTo(page, input.first());
    // Reached by Tab, the terminal says over itself how to leave it (Tab now goes to the program),
    // and its input says so to a screen reader; Tab stays in the terminal.
    await page
      .getByRole('radiogroup', { name: 'Chat or terminal' })
      .getByRole('radio', { name: 'Terminal' })
      .click();
    const keys = page.locator('[data-terminal] .xterm-helper-textarea');
    expect(await tabsTo(page, keys)).not.toBeNull();
    await expect(page.locator('[data-copy-note]')).toContainText('leaves the terminal');
    await expect(keys).toHaveAttribute('aria-description', /Ctrl\+\\ leaves the terminal/);
    await page.keyboard.press('Tab');
    await expect(keys).toBeFocused();

    // The bar over it is a toolbar and one Tab stop, not a stop per button (the views' switch being
    // one), so the box is at least three presses nearer.
    const bar = page.getByRole('toolbar', { name: 'Session bar' });
    const buttons = await bar.evaluate((el) => {
      const shown = [...el.querySelectorAll('button:not([disabled]), [tabindex="0"]')].filter(
        (b) => b.getClientRects().length > 0,
      );
      const views = shown.filter((b) => b.getAttribute('role') === 'radio').length;
      return shown.length - Math.max(0, views - 1);
    });
    expect(buttons - 1).toBeGreaterThanOrEqual(3);
    const inBar = bar.locator(':focus');
    expect(await tabsTo(page, bar)).not.toBeNull();
    await page.keyboard.press('End');
    await expect(bar.getByRole('button', { name: 'Reach one: more' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(bar.getByRole('radio', { name: 'Terminal' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(inBar).toHaveCount(0);
    // Back in the bar: where it was left; Home goes to its first button.
    expect(await tabsTo(page, bar)).not.toBeNull();
    await expect(bar.getByRole('radio', { name: 'Terminal' })).toBeFocused();
    await page.keyboard.press('Home');
    await expect(bar.getByRole('button').first()).toBeFocused();

    await page.goto('/everything?group=sessions');
    const card = page.locator('main a[data-entry]').first();
    await expect(card).toBeVisible();
    // The column's Sessions list loads after the first paint: counted once it is there.
    await expect(page.locator('[data-column-list] [data-session-link]').first()).toBeVisible();
    counts.card = await tabsTo(page, card);

    console.log(`Tab presses: ${JSON.stringify(counts)}`);
    // Before the list and the sidebar were one stop each: 35, 47 and 33 presses. The board's card
    // comes after the one column's Sessions list (its New session, filters and current row: 9
    // stops more than the old sidebar's one) on every page; Skip to content, the first stop, still
    // goes past it in one press.
    expect(counts.row ?? 99).toBeLessThanOrEqual(14);
    expect(counts.terminal ?? 99).toBeLessThanOrEqual(19);
    expect(counts.card ?? 99).toBeLessThanOrEqual(24);

    // Skip to the list, second on the page, lands on the open session's row.
    await page.goto(`/sessions/${two}`);
    await expect(page.locator('[data-terminal-title]')).toHaveText('Reach two');
    // The terminal takes the focus by itself as it attaches, and Tab with it: counted after that.
    await expect(page.locator('[data-terminal] .xterm-helper-textarea')).toBeFocused();
    const skip = page.getByRole('button', { name: 'Skip to the list' });
    expect(await tabsTo(page, skip)).toBe(2);
    await expect(skip).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator(`[data-session-link][href$="/${two}"]`)).toBeFocused();

    // Inside the list: the arrows move between rows, → reaches the row's "more" button, and Tab
    // leaves the list rather than walking every row.
    await page.goto(`/sessions/${one}`);
    // The terminal takes the focus by itself as it attaches: the keys below start after that.
    await expect(page.locator('[data-terminal] .xterm-helper-textarea')).toBeFocused();
    const rows = page.locator('[data-session-link]');
    await expect(rows).toHaveCount(2);
    const first = rows.nth(0);
    const name = (
      await first
        .locator('xpath=ancestor::li[1]')
        .getByRole('button')
        .last()
        .getAttribute('aria-label')
    )?.replace(/: more$/, '');
    await first.focus();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowRight');
    // The row's own: the open session's bar has a "more" of the same name.
    const more = first
      .locator('xpath=ancestor::li[1]')
      .getByRole('button', { name: `${name}: more` });
    await expect(more).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toHaveAccessibleName(`Actions for ${name}`);
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(first).toBeFocused();
    // Tab walks the row's own "more" button, then leaves the list for what follows it.
    await page.keyboard.press('Tab');
    await expect(more).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-session-link]:focus, [data-row-more]:focus')).toHaveCount(0);
    // j and k still move the open session (from the open one), the focus with them.
    await first.click();
    await expect(first).toHaveAttribute('aria-current', 'page');
    // Opened by a click, its terminal takes the keys once attached; then back to the row.
    await expect(page.locator('[data-terminal] .xterm-helper-textarea')).toBeFocused();
    await first.focus();
    await page.keyboard.press('j');
    await expect(rows.nth(1)).toBeFocused();
    await expect(rows.nth(1)).toHaveAttribute('aria-current', 'page');
  } finally {
    for (const id of made) await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
  }
});

test('a terminal that attaches late takes the focus from the page, not from where the person went', async ({
  page,
}) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: {
      cwd: projects.find((p) => p.name === 'shop')?.roots[0]?.path,
      title: 'Reach late',
      cols: 100,
      rows: 30,
    },
  });
  const { id } = ((await res.json()) as HostedSessionResponse).session;
  // What the daemon says to the terminal waits until `attach` is called.
  let attach = () => {};
  let waits = Promise.resolve();
  const hold = () => {
    waits = new Promise<void>((resolve) => {
      attach = resolve;
    });
  };
  await page.routeWebSocket(new RegExp(`/api/hosted-sessions/${id}/`), (ws) => {
    const server = ws.connectToServer();
    const until = waits;
    server.onMessage((message) => {
      void until.then(() => ws.send(message));
    });
  });
  const input = page.locator('[data-terminal] .xterm-helper-textarea');
  const live = page.locator('[data-terminal][data-link="live"]');
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    hold();
    await page.goto(`/sessions/${id}`);
    await expect(input).toBeAttached();
    await page.getByRole('radiogroup', { name: 'Chat or terminal' }).waitFor();
    await page.keyboard.press('Tab');
    const went = page.locator(':focus');
    await expect(went).toHaveCount(1);
    const name = await went.textContent();
    attach();
    await expect(live).toBeVisible();
    await expect(input).not.toBeFocused();
    await expect(went).toHaveText(name ?? '');

    // Nobody went anywhere: the terminal takes it.
    hold();
    await page.reload();
    await expect(input).toBeAttached();
    await expect(input).not.toBeFocused();
    attach();
    await expect(input).toBeFocused();
  } finally {
    await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
  }
});

test('Esc leaves the empty message box for the page’s keys, and i goes back into it', async ({
  page,
}) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: {
      cwd: projects.find((p) => p.name === 'shop')?.roots[0]?.path,
      title: 'Reach box',
      cols: 100,
      rows: 30,
    },
  });
  const { id } = ((await res.json()) as HostedSessionResponse).session;
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${id}`);
    await page
      .getByRole('radiogroup', { name: 'Chat or terminal' })
      .getByRole('radio', { name: 'Chat' })
      .click();
    const box = page.locator('textarea[data-chat-input]');
    await expect(box).toBeVisible();
    // Off the bar: a tooltip under the pointer would take the first Esc for itself.
    await page.mouse.move(720, 450);

    // The page just loaded, the box has the focus: a page's key is text there, and with something
    // written Esc clears nothing and stays.
    await page.reload();
    await expect(box).toBeFocused();
    await page.keyboard.press('j');
    await page.keyboard.press('Escape');
    await expect(box).toHaveValue('j');
    await expect(box).toBeFocused();

    // Empty, Esc hands the keys to the page: ? shows the shortcuts, which name the way out.
    await box.fill('');
    await page.keyboard.press('Escape');
    await expect(page.locator('#main')).toBeFocused();
    // Their module loads after the first paint: pressed until it answers.
    const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(async () => {
      await page.keyboard.press('?');
      await expect(help).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(help).toContainText('Leave the message box');
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
    await expect(box).toHaveValue('');

    // And i goes back into it, typing nothing.
    await page.keyboard.press('i');
    await expect(box).toBeFocused();
    await expect(box).toHaveValue('');
  } finally {
    await page.request.delete(`/api/hosted-sessions/${id}`, { headers });
  }
});
