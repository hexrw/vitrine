// The browser terminal against the e2e server's session daemon, whose terminals run a fake claude
// (tests/sessions-env.ts: it echoes what is typed and answers each line with "reply: <line>").
// The journeys: start a session from the dialog, see its output, type into it, reload and get the
// screen back, copy and paste, stop and resume it, remove it; copy what Claude wrote (a selection
// clean or as shown, the Copy panel, the last reply); then a list of several sessions, grouped,
// filtered, ordered and folded, whose rows follow sessions whose terminal is not open.
//
// WebGL is off here, so xterm draws with its DOM renderer and the screen can be read as text
// (the WebGL renderer and its fallback are the same terminal otherwise).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type {
  HostedRepliesResponse,
  HostedSession,
  HostedSessionResponse,
  ProjectsResponse,
} from '../../src/shared/types.ts';
import { openListFilters, showInList } from './column.ts';
import { eachTestFromNoSessions, openWhere } from './hosted.ts';
import { resetState } from './reset.ts';
import { wholeAnswer } from './whole-answer.ts';

test.beforeAll(resetState);

test.use({
  launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] },
  permissions: ['clipboard-read', 'clipboard-write'],
});

// The tests count the list's rows and groups, and one starts from its empty state.
eachTestFromNoSessions();

const mac = process.platform === 'darwin';

/** The terminal's text as drawn, a line per row (xterm draws spaces as no-break spaces). */
const screen = (page: Page) =>
  page.evaluate(() => {
    const rows = document.querySelector<HTMLElement>('.xterm-rows');
    // biome-ignore lint/performance/useDomNodeTextContent: the rows' line breaks come from layout
    return rows?.innerText.replace(/\u00a0/g, ' ') ?? '';
  });

const shows = async (page: Page, text: string | RegExp, timeout = 15_000) =>
  expect.poll(() => screen(page), { timeout }).toMatch(text);

/** Settings searched for herdr: its import's row shows only where herdr is on the machine. */
async function expectHerdrInSettings(page: Page, installed: boolean) {
  await page.goto('/settings?q=herdr');
  const main = page.getByRole('main');
  const button = main.getByRole('button', { name: 'Import from herdr' });
  if (installed) {
    await expect(button).toBeVisible();
    return;
  }
  await expect(main.getByText('No setting matches')).toBeVisible();
  await expect(button).toHaveCount(0);
}

test('herdr on the machine: its import is in Settings and the palette, not over the list', async ({
  page,
}) => {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  // The e2e server's herdr: a stand-in that answers `pane list` with no pane.
  const herdr = join(dirname(dirname(shop)), 'no-herdr');
  writeFileSync(herdr, `#!/bin/sh\necho '{"result":{"panes":[]}}'\n`, { mode: 0o755 });
  try {
    await page.goto('/sessions');
    await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeAttached();
    await expect(page.locator('header').getByRole('button', { name: /herdr/ })).toHaveCount(0);
    await expectHerdrInSettings(page, true);
    await page.getByRole('main').getByRole('button', { name: 'Import from herdr' }).click();
    await expect(
      page.getByRole('dialog').getByText('herdr has no Claude pane to bring over.'),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The palette offers it too, by its name: it opens the same dialog.
    await page.keyboard.press(mac ? 'Meta+k' : 'Control+k');
    const palette = page.getByRole('dialog');
    await expect(palette.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('import from herdr');
    await palette.getByRole('option', { name: /Import from herdr/ }).click();
    await expect(page.getByRole('dialog', { name: 'Import from herdr' })).toBeVisible();
  } finally {
    rmSync(herdr, { force: true });
  }
});

test('the first screen while Vitrine knows no session: the older ones offered, gone once one is known', async ({
  page,
}) => {
  await page.goto('/sessions');
  const main = page.getByRole('main');
  await expect(main.getByText('No session runs in Vitrine yet')).toBeVisible();
  const older = main.locator('[data-older-sessions]');
  // The seeded store knows sessions.
  await expect(older).toHaveCount(0);

  await page.route('**/api/sessions', async (route) => {
    const response = await wholeAnswer(route);
    await route.fulfill({ response, json: { ...(await response.json()), sessions: [] } });
  });
  await page.reload();
  await expect(older).toContainText('Bring in your last 30 days of sessions');
  await older.getByRole('button', { name: 'Copy the command' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('vitrine import-history');
});

test('the first screen says that Claude Code is missing before anything is started, until Check again finds it', async ({
  page,
}) => {
  let found = false;
  await page.route('**/api/hosted-sessions', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await wholeAnswer(route);
    await route.fulfill({
      response,
      json: { ...(await response.json()), claudeFound: found },
    });
  });
  await page.goto('/sessions');
  const main = page.getByRole('main');
  const missing = main.locator('[data-no-claude]');
  await expect(missing).toContainText('Claude Code was not found on this');
  await expect(missing).toContainText('https://claude.com/claude-code');
  await expect(main.getByRole('button', { name: 'New session' })).toBeVisible();
  found = true;
  await main.getByRole('button', { name: 'Check again' }).click();
  await expect(missing).toHaveCount(0);
  await expect(main.getByText('Start Claude Code in a folder of yours')).toBeVisible();
  await expect(main.getByRole('button', { name: 'New session' })).toBeFocused();
});

test('a session in a browser terminal: start, type, reload, copy, paste, stop, resume, remove', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));

  await page.goto('/everything');
  await page.getByRole('link', { name: 'Sessions', exact: true }).click();
  await expect(page).toHaveURL(/\/sessions$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible();
  await expect(page.getByText('No session runs in Vitrine yet')).toBeVisible();
  // A first visit: the way to the guide's first page.
  await page.getByRole('link', { name: 'New to Vitrine? Read Start here in the guide' }).click();
  await expect(page).toHaveURL(/\/guide\?page=start(\/|%2F)start-here$/);
  await expect(page.locator('[data-guide-page="start/start-here"]')).toBeVisible();
  await page.goto('/sessions');

  // herdr is not on this machine: nothing names it or offers its import, here or in Settings.
  await expect(page.getByRole('button', { name: 'Import from herdr' })).toHaveCount(0);
  const list = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
  await expect(list).toContainText('No sessions yet');
  await expect(list).not.toContainText(/herdr|board/);
  await expect(page.getByRole('main')).not.toContainText(/herdr|board/);
  await expectHerdrInSettings(page, false);
  await page.goto('/sessions');

  // Start one from the dialog, in the seeded shop repository's folder.
  await page.getByRole('button', { name: 'New session', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Project' }).click();
  await page.getByRole('option', { name: /^shop/ }).click();
  await openWhere(dialog);
  await expect(dialog.getByRole('radio', { name: 'Folder' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(
    dialog.getByRole('group', { name: 'Where' }).getByText(/\/work\/shop$/),
  ).toBeVisible();
  await dialog.getByTestId('start-options').click();
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Coupon fix in a terminal');
  await dialog.getByRole('textbox', { name: 'First prompt' }).fill('look at the cart');
  await dialog.getByRole('button', { name: 'Start session' }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
  const row = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
  await expect(row.getByRole('link', { name: /Coupon fix in a terminal/ })).toBeVisible();
  await shows(page, /fake claude \S+ ready/);
  await shows(page, 'first prompt: look at the cart');

  // Typing goes to the terminal: the app's own keys (/ opens search) do nothing meanwhile.
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  const here = page.url();
  await page.keyboard.type('hello /from? the test');
  await page.keyboard.press('Enter');
  await shows(page, 'reply: hello /from? the test');
  expect(page.url()).toBe(here);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Reload: the screen comes back from the snapshot.
  await page.reload();
  await shows(page, 'reply: hello /from? the test');

  // Copy a selected word; paste text in.
  await page.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type('marzipan');
  await page.keyboard.press('Enter');
  await shows(page, 'reply: marzipan');
  // The word ends its line: a double click near the line's end selects it (the screen above
  // the rows takes the pointer, so the click goes by position).
  const line = await page.locator('.xterm-rows span', { hasText: 'marzipan' }).last().boundingBox();
  if (!line) throw new Error('the reply is not on the screen');
  await page.mouse.dblclick(line.x + line.width - 8, line.y + line.height / 2);
  await page.keyboard.press(mac ? 'Meta+c' : 'Control+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('marzipan');
  await page.evaluate(() => navigator.clipboard.writeText('pasted text'));
  if (mac) await page.keyboard.press('Meta+v');
  else {
    // Ctrl+Shift+V is left to the browser; its paste event is what reaches the terminal.
    await page.locator('.xterm-helper-textarea').evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'pasted text');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    });
  }
  await page.keyboard.press('Enter');
  await shows(page, 'reply: pasted text');

  // Ctrl+\ hands the keys back to the page: its shortcuts work again (n: a new session).
  await page.keyboard.press('Control+Backslash');
  await expect(page.locator('[data-session-link][data-active="true"]')).toBeFocused();
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'New session' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Full window with f takes the window's size; Ctrl+\ there and f again bring the terminal back
  // at this box's size, with nothing left to fit.
  // The bar stays above it, so what it gains is the width of the rail and the list, in columns:
  // the screen is as wide as the columns the session was given.
  const size = () =>
    page.locator('.xterm-screen').evaluate((el) => ({
      width: el.clientWidth,
      rows: el.querySelectorAll('.xterm-rows > div').length,
    }));
  const inPage = await size();
  await page.keyboard.press('f');
  await expect(page.getByRole('button', { name: 'Leave full window' })).toBeVisible();
  await expect.poll(async () => (await size()).width).toBeGreaterThan(inPage.width + 300);
  expect((await size()).rows).toBeGreaterThanOrEqual(inPage.rows);
  await page.keyboard.press('Control+Backslash');
  await page.keyboard.press('f');
  await expect(page.getByRole('button', { name: 'Leave full window' })).toHaveCount(0);
  await expect.poll(size).toEqual(inPage);
  await expect(page.getByText('Fit to this window')).toHaveCount(0);

  // Rename from the terminal bar's menu while the terminal holds the keys: the title is edited in
  // the bar, typing goes there at once (not to the page's keys or the terminal), Enter saves it
  // and the keys go back to the terminal; Esc cancels; an empty name brings back the default
  // title (the folder's name).
  const bar = page.locator('[data-terminal-bar]');
  const barTitle = bar.locator('[data-terminal-title]');
  const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
  const activeRow = nav.locator('[data-session-link][data-active="true"]');
  const terminalKeys = page.locator('.xterm-helper-textarea');
  const renameFromBar = async () => {
    await terminalKeys.focus();
    await bar.getByRole('button', { name: /: more$/ }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
  };
  await renameFromBar();
  await page.keyboard.type('Coupon fix, renamed');
  await page.keyboard.press('Enter');
  await expect(barTitle).toHaveText('Coupon fix, renamed');
  await expect(activeRow).toContainText('Coupon fix, renamed');
  await expect(terminalKeys).toBeFocused();
  await renameFromBar();
  await page.keyboard.type('never kept');
  await page.keyboard.press('Escape');
  await expect(bar.getByRole('textbox')).toHaveCount(0);
  await expect(barTitle).toHaveText('Coupon fix, renamed');
  await renameFromBar();
  await expect(bar.getByRole('textbox', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await expect(barTitle).toHaveText('shop');

  // Rename from the row's menu, the terminal holding the keys just before: Enter saves it and
  // the focus stays on the row.
  await terminalKeys.focus();
  const listRow = nav.locator('li', {
    has: page.locator('[data-session-link][data-active="true"]'),
  });
  await listRow.hover();
  await listRow.getByRole('button', { name: /: more$/ }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.keyboard.type('Coupon fix in a terminal');
  await page.keyboard.press('Enter');
  await expect(activeRow).toContainText('Coupon fix in a terminal');
  await expect(activeRow).toBeFocused();
  await expect(barTitle).toHaveText('Coupon fix in a terminal');

  // Stop, then wake: claude starts again in the same terminal. A session stopped while open
  // stays asleep until asked for.
  // Stop is in the menu, not a button in the bar; the toast names the session and wakes it again.
  await expect(bar.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await bar.getByRole('button', { name: /: more$/ }).click();
  await page.getByRole('menuitem', { name: 'Stop', exact: true }).click();
  const lastScreen = page.getByText(
    /^Sleeping, stopped by you, (just now|\S+ ago): this is its last screen/,
  );
  await expect(lastScreen).toBeVisible();
  const slept = page.locator('[data-sonner-toast]', {
    hasText: 'Put to sleep: Coupon fix in a terminal',
  });
  await slept.getByRole('button', { name: 'Wake', exact: true }).click();
  await expect(lastScreen).toHaveCount(0);
  await expect
    .poll(async () => ((await screen(page)).match(/fake claude \S+ ready/g) ?? []).length, {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(2);

  // Remove it, with the confirmation the page asks for.
  await page
    .getByRole('button', { name: /: more$/ })
    .last()
    .click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page).toHaveURL(/\/sessions$/);
  await expect(page.getByText('No session runs in Vitrine yet')).toBeVisible();

  expect(problems).toEqual([]);
});

test('copying what Claude wrote: a selection clean or as shown, the Copy panel, the last reply', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Lighthouses', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  // The app's own keys follow the browser's platform (⌘ on a Mac), whatever runs the test.
  const appMac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent));
  const key = (k: string) => page.keyboard.press(`${appMac ? 'Meta' : 'Control'}+${k}`);
  const note = page.locator('[data-copy-note]');

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${session.id}`);
    await shows(page, /fake claude \S+ ready/);
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();

    // The fake draws a reply as Claude Code does: a marker, a quote with a bar on each line,
    // wrapped at the terminal's width, a code block and a sentence; and writes its transcript.
    await page.keyboard.type('quote');
    await page.keyboard.press('Enter');
    await shows(page, 'That is all.');
    const replies = async () =>
      (
        (await (
          await page.request.get(`/api/hosted-sessions/${session.id}/replies`, { headers })
        ).json()) as HostedRepliesResponse
      ).replies;
    await expect.poll(async () => (await replies()).length).toBe(1);
    const reply = (await replies())[0]?.text ?? '';
    const quote = reply.split('\n')[0]?.replace(/^> /, '') ?? '';
    expect(quote).toMatch(/^Lighthouses have guided .* beloved landmarks\.$/);

    // The last reply, from the terminal's key (the page has it once the copy holds it) and from
    // the bar: its Markdown. A reply written just after the page asked for them is asked for at the
    // next round, 10 s later (ROUND_MS, web/src/lib/change-rounds.ts).
    await expect
      .poll(
        async () => {
          await key('Shift+l');
          return clipboard();
        },
        { timeout: 15_000 },
      )
      .toBe(reply);
    await expect(note).toContainText('Copied the last reply');
    await page.evaluate(() => navigator.clipboard.writeText(''));
    // Not a button in the bar: its menu's Copy has it.
    await page
      .locator('[data-terminal-bar]')
      .getByRole('button', { name: /: more$/ })
      .click();
    await page.getByRole('menuitem', { name: 'Copy', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Last reply(?! as)/ }).click();
    await expect.poll(clipboard).toBe(reply);
    await page.locator('.xterm-helper-textarea').focus();

    // The quote on the screen: from its first row's start to its last row's end.
    const rowsText = await screen(page);
    const rows = rowsText.split('\n');
    const first = rows.findIndex((r) => r.includes('⏺ ▎ Lighthouses'));
    const last = rows.findIndex((r) => r.includes('beloved landmarks.'));
    expect(last).toBeGreaterThan(first);
    const shown = rows.slice(first, last + 1).map((r) => r.trimEnd());
    const rowBox = async (i: number) => {
      const box = await page.locator('.xterm-rows > div').nth(i).boundingBox();
      if (!box) throw new Error(`no row ${i}`);
      return box;
    };
    const selectQuote = async () => {
      const from = await rowBox(first);
      const to = await rowBox(last);
      await page.mouse.move(from.x + 1, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width - 2, to.y + to.height / 2, { steps: 12 });
      await page.mouse.up();
    };

    // Selected with the mouse and copied: the quote's own text, no bars, no wrap breaks.
    await selectQuote();
    await key('c');
    await expect.poll(clipboard).toBe(quote);
    await expect(note).toContainText('Copied clean, as Claude wrote it');
    // With Shift: exactly as the screen shows it.
    await selectQuote();
    await key('Shift+c');
    await expect.poll(clipboard).toBe(shown.join('\n'));
    await expect(note).toContainText('Copied as shown');

    // The Copy panel from the keyboard: the quote first, 1 copies it, 2 the code.
    await key('Shift+x');
    const panel = page.getByRole('dialog', { name: 'Copy from Claude’s reply' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Copy: Quote' })).toBeFocused();
    await page.keyboard.press('2');
    await expect.poll(clipboard).toBe('echo "the lamp is lit"');
    await page.keyboard.press('1');
    await expect.poll(clipboard).toBe(quote);
    await expect(panel.getByRole('button', { name: 'Copied: Quote' })).toBeVisible();
    await panel.getByRole('radio', { name: 'Plain text' }).click();
    await panel.getByRole('button', { name: 'Copy: Whole reply' }).click();
    await expect.poll(clipboard).toBe(`${quote}\n\necho "the lamp is lit"\n\nThat is all.`);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();

    // Off the terminal, c opens the panel and y copies the last reply.
    await page.locator('.xterm-helper-textarea').focus();
    await page.keyboard.press('Control+Backslash');
    await page.keyboard.press('c');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.keyboard.press('y');
    await expect.poll(clipboard).toBe(reply);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
  expect(problems).toEqual([]);
});

test('a session removed elsewhere while its page is open: the page says so, nothing is logged', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Removed elsewhere', cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;
  // An id no session ever had: not found, never "removed".
  await page.goto('/sessions/0190f0f0-0000-7000-8000-00000000abcd');
  await expect(page.getByText('Session not found')).toBeVisible();
  await expect(page.getByText('This session was removed')).toHaveCount(0);
  await page.goto(`/sessions/${session.id}`);
  await shows(page, /fake claude \S+ ready/);
  // Removed from another tab, the command or the helper: the change event makes the page ask for
  // the session's replies once more before its list says the session is gone.
  const askedAfter = page.waitForResponse(
    async (r) =>
      r.url().includes(`/api/hosted-sessions/${session.id}/replies`) &&
      (r.status() !== 200 || ((await r.json()) as HostedRepliesResponse).gone === true),
  );
  await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  await askedAfter;
  await expect(page.getByText('This session was removed')).toBeVisible();
  expect(problems).toEqual([]);
});

// The page as a Mac shows it (⌘ for the app's keys), so the ⌘ keys the terminal sends are covered
// on every machine; xterm itself follows navigator.platform, which the user agent does not change.
test.describe('with a Mac browser', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  });

  test('keys reach the program as a terminal sends them; the page keeps its own', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
      token: string;
    };
    const headers = { 'X-Vitrine-Token': token };
    const { projects } = (await (
      await page.request.get('/api/projects')
    ).json()) as ProjectsResponse;
    const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
    if (!shop) throw new Error('no folder for shop');
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title: 'Key bytes', cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    const { session } = (await res.json()) as HostedSessionResponse;
    // Option types characters (∫, π) on a Mac as the keyboard layout says; elsewhere Alt is Meta.
    const termMac = await page.evaluate(() => /Mac/.test(navigator.platform));
    const textarea = page.locator('.xterm-helper-textarea');

    // The fake's `keys` mode prints each read in hex as "keys <n>: ..". Every press is followed by
    // "a" (61): what arrived from the press up to that "a" is what the key sent, nothing included.
    let seen = 0;
    const sent = async (keys: string[]): Promise<string> => {
      for (const key of keys) await page.keyboard.press(key);
      await page.waitForTimeout(100);
      await page.keyboard.press('a');
      let reads: [number, string][] = [];
      await expect
        .poll(async () => {
          reads = [...(await screen(page)).matchAll(/keys (\d+): ([0-9a-f ]*)/g)]
            .map((m): [number, string] => [Number(m[1]), (m[2] ?? '').trim()])
            .filter(([n]) => n > seen);
          return reads.map(([, hex]) => hex).join(' ');
        })
        .toMatch(/(^| )61$/);
      seen = Math.max(...reads.map(([n]) => n));
      return reads
        .map(([, hex]) => hex)
        .join(' ')
        .replace(/ ?61$/, '');
    };

    // What a terminal sends for each key while Claude Code reads keys without the kitty keyboard
    // protocol, as it does here: legacy bytes, and CSI u for what those cannot say (Ctrl+Enter
    // sends queued messages now, Shift+Enter starts a new line). Ctrl+Z is not sent: Claude Code
    // would suspend itself with no shell to bring it back.
    const expected: Record<string, string> = {
      'Control+x Control+s': '18 13',
      Enter: '0d',
      'Shift+Enter': '1b 5b 31 33 3b 32 75',
      'Control+Enter': '1b 5b 31 33 3b 35 75',
      'Control+Shift+Enter': '1b 5b 31 33 3b 36 75',
      'Alt+Enter': '1b 0d',
      Escape: '1b',
      'Escape Escape': '1b 1b',
      Tab: '09',
      'Shift+Tab': '1b 5b 5a',
      Backspace: '7f',
      'Alt+Backspace': '1b 7f',
      Delete: '1b 5b 33 7e',
      'Control+Minus': '1f',
      'Control+Shift+Minus': '1f',
      'Control+BracketLeft': '1b',
      'Control+Space': '00',
      'Control+Shift+KeyB': '1b 5b 39 38 3b 36 75',
      ArrowUp: '1b 5b 41',
      'Shift+ArrowUp': '1b 5b 31 3b 32 41',
      'Alt+ArrowLeft': '1b 5b 31 3b 33 44',
      'Control+ArrowDown': '1b 5b 31 3b 35 42',
      'Control+Home': '1b 5b 31 3b 35 48',
      'Control+End': '1b 5b 31 3b 35 46',
      PageUp: '1b 5b 35 7e',
    };
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      const byte = (letter.charCodeAt(0) - 96).toString(16).padStart(2, '0');
      expected[`Control+${letter}`] = letter === 'z' ? '' : byte;
    }
    // ⌘ with the arrows and Delete, as Mac terminals send them: line start, line end, delete line.
    expected['Meta+ArrowLeft'] = '01';
    expected['Meta+ArrowRight'] = '05';
    expected['Meta+Backspace'] = '15';
    if (!termMac) {
      expected['Alt+b'] = '1b 62';
      expected['Alt+p'] = '1b 70';
    }

    try {
      await page.goto(`/sessions/${session.id}`);
      await shows(page, /fake claude \S+ ready/);
      await expect(textarea).toBeFocused();
      await page.keyboard.type('keys');
      await page.keyboard.press('Enter');
      await shows(page, 'keys: on');

      const got: Record<string, string> = {};
      for (const keys of Object.keys(expected)) got[keys] = await sent(keys.split(' '));
      expect(got).toEqual(expected);
      // Ctrl+Z says why nothing was sent.
      await expect(page.locator('[data-copy-note]')).toContainText('Ctrl+Z');

      // The page's own keys stay the page's: Ctrl+\ hands the keys back and sends nothing.
      await page.keyboard.press('Control+Backslash');
      await expect(page.locator('[data-session-link][data-active="true"]')).toBeFocused();
      await textarea.focus();
      expect(await sent([])).toBe('');

      await page.keyboard.press('q');
      await shows(page, 'keys: off');
    } finally {
      await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
    }
    expect(problems).toEqual([]);
  });

  test('a program that takes the mouse gets plain drags; ⌥ or Shift selects in the terminal', async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
      token: string;
    };
    const headers = { 'X-Vitrine-Token': token };
    const { projects } = (await (
      await page.request.get('/api/projects')
    ).json()) as ProjectsResponse;
    const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
    if (!shop) throw new Error('no folder for shop');
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd: shop, title: 'Mouse', cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    const { session } = (await res.json()) as HostedSessionResponse;
    // xterm's own rule for what forces a selection follows navigator.platform: ⌥ on a Mac.
    const termMac = await page.evaluate(() => /Mac/.test(navigator.platform));
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    const note = page.locator('[data-copy-note]');

    // What the program read since the last call, up to the "a" pressed to close it.
    let seen = 0;
    const received = async (): Promise<string> => {
      await page.keyboard.press('a');
      let reads: [number, string][] = [];
      await expect
        .poll(async () => {
          reads = [...(await screen(page)).matchAll(/keys (\d+): ([0-9a-f ]*)/g)]
            .map((m): [number, string] => [Number(m[1]), (m[2] ?? '').trim()])
            .filter(([n]) => n > seen);
          return reads.map(([, hex]) => hex).join(' ');
        })
        .toMatch(/(^| )61$/);
      seen = Math.max(...reads.map(([n]) => n));
      const hex = reads.map(([, h]) => h).join(' ');
      return String.fromCharCode(...hex.split(' ').map((h) => Number.parseInt(h, 16)));
    };
    // Mouse reports of a press or a release (SGR: a button code without the motion bit 32).
    const clicks = (bytes: string) =>
      bytes
        .split('\x1b[<')
        .slice(1)
        .map((report) => /^(\d+);\d+;\d+[Mm]/.exec(report)?.[1])
        .filter((code) => code !== undefined && (Number(code) & 32) === 0);
    const words = page.locator('.xterm-rows span', { hasText: 'keys: on' }).last();
    const drag = async (modifier: 'Shift' | 'Alt' | null) => {
      const box = await words.boundingBox();
      if (!box) throw new Error('"keys: on" is not on the screen');
      const y = box.y + box.height / 2;
      if (modifier) await page.keyboard.down(modifier);
      await page.mouse.move(box.x + 2, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width - 2, y, { steps: 6 });
      await page.mouse.up();
      if (modifier) await page.keyboard.up(modifier);
    };

    try {
      await page.goto(`/sessions/${session.id}`);
      await shows(page, /fake claude \S+ ready/);
      await page.evaluate(() => localStorage.removeItem('vitrine.terminal.dragHint'));
      await page.keyboard.type('keys mouse');
      await page.keyboard.press('Enter');
      await shows(page, 'keys: on');
      await received();

      // A plain drag is the program's: it gets the press and the release, the terminal selects
      // nothing, and a note says once which key selects here.
      await drag(null);
      await expect(note).toContainText('Shift');
      expect(clicks(await received()).length).toBeGreaterThanOrEqual(2);
      expect(await page.evaluate(() => localStorage.getItem('vitrine.terminal.dragHint'))).toBe(
        '1',
      );

      // Shift+drag selects in the terminal, and the program hears no click; ⌘⇧C copies it.
      await page.evaluate(() => navigator.clipboard.writeText(''));
      await drag('Shift');
      await page.keyboard.press('Meta+Shift+c');
      await expect.poll(clipboard).toBe('keys: on');
      expect(clicks(await received())).toEqual([]);

      // A double-click with Shift selects a word.
      await page.evaluate(() => navigator.clipboard.writeText(''));
      const box = await words.boundingBox();
      if (!box) throw new Error('"keys: on" is not on the screen');
      // The row's text may run on in spaces: the cell of "on" comes from the span's width per letter.
      const cell = box.width / ((await words.textContent())?.length ?? 1);
      await page.keyboard.down('Shift');
      await page.mouse.dblclick(box.x + cell * 6.5, box.y + box.height / 2);
      await page.keyboard.up('Shift');
      await page.keyboard.press('Meta+Shift+c');
      await expect.poll(clipboard).toBe('on');
      expect(clicks(await received())).toEqual([]);

      if (termMac) {
        // ⌥-drag selects too; a ⌥-click sends no arrow keys to move a shell's cursor.
        await page.evaluate(() => navigator.clipboard.writeText(''));
        await drag('Alt');
        await page.keyboard.press('Meta+Shift+c');
        await expect.poll(clipboard).toBe('keys: on');
        await page.keyboard.down('Alt');
        await page.mouse.click(box.x + 2, box.y + box.height / 2);
        await page.keyboard.up('Alt');
        const bytes = await received();
        expect(clicks(bytes)).toEqual([]);
        const arrows = ['A', 'B', 'C', 'D'].flatMap((k) => [`\x1b[${k}`, `\x1bO${k}`]);
        expect(arrows.filter((arrow) => bytes.includes(arrow))).toEqual([]);
      }

      await page.keyboard.press('q');
      await shows(page, 'keys: off');
    } finally {
      await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
    }
    expect(problems).toEqual([]);
  });
});

test('the list narrows with the split and never scrolls sideways', async ({ page }) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  // A title far longer than the list is wide: its row truncates it.
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: {
      cwd: shop,
      title: 'SHOP-9 A title long enough to run well past the edge of the narrowest list there is',
      cols: 100,
      rows: 30,
    },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/sessions/${session.id}`);
    await shows(page, /fake claude \S+ ready/);
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const split = page.getByRole('separator', { name: 'Resize the sidebar' });
    /** How far the list's panel and the list's own scroller scroll sideways (0: not at all). */
    const sideways = () =>
      nav.evaluate((el) => {
        const body = [...el.children].find((c) => getComputedStyle(c).overflowY === 'auto');
        const panel = el.parentElement;
        if (!body || !panel) throw new Error('no list body');
        return Math.max(body.scrollWidth - body.clientWidth, panel.scrollWidth - panel.clientWidth);
      });
    const width = async () => (await nav.boundingBox())?.width ?? 0;
    const drag = async (by: number) => {
      // Once it takes the pointer (a page's cross-fade covers it a moment after a navigation).
      await split.hover();
      const box = await split.boundingBox();
      if (!box) throw new Error('no split');
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + by, y, { steps: 10 });
      await page.mouse.up();
    };

    expect(await sideways()).toBe(0);
    const start = await width();
    // Narrower, down to the minimum: the rows truncate, nothing scrolls.
    await drag(-400);
    await expect.poll(width).toBeLessThan(start - 40);
    expect(await sideways()).toBe(0);
    // Wider, then narrower again.
    await drag(250);
    await expect.poll(width).toBeGreaterThan(start);
    await drag(-400);
    await expect.poll(width).toBeLessThan(start - 40);
    expect(await sideways()).toBe(0);
    // The width remembered after a reload.
    const narrow = await width();
    await page.reload();
    await expect.poll(width).toBe(narrow);
    expect(await sideways()).toBe(0);
    // A smaller window keeps the list's width.
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect.poll(width).toBe(narrow);
    expect(await sideways()).toBe(0);
    // A double click puts the window's default width back.
    await split.dblclick();
    await expect.poll(width).toBeGreaterThan(narrow);
    expect(await sideways()).toBe(0);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
});

test('the bar holds still as the terminal takes and loses the focus: one click on Chat switches', async ({
  page,
}) => {
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  // Resumed from a transcript, so the bar carries the cache and the context as well: a full bar.
  const resume = 'e2eba7ba-0000-4000-8000-000000000001';
  const folder = join(
    dirname(dirname(shop)),
    'claude',
    'projects',
    shop.replace(/[^A-Za-z0-9-]/g, '-'),
  );
  mkdirSync(folder, { recursive: true });
  const at = (ms: number) => new Date(Date.now() - 10 * 60_000 + ms).toISOString();
  writeFileSync(
    join(folder, `${resume}.jsonl`),
    [
      {
        type: 'user',
        sessionId: resume,
        cwd: shop,
        isSidechain: false,
        timestamp: at(-1000),
        promptSource: 'typed',
        origin: { kind: 'human' },
        message: { role: 'user', content: 'Round the totals once' },
      },
      {
        type: 'api-request',
        sessionId: resume,
        id: `req-${resume}`,
        timestamp: at(0),
        querySource: 'repl_main_thread',
      },
      {
        parentUuid: 'p',
        isSidechain: false,
        message: {
          model: 'claude-opus-5-5',
          id: `msg-${resume}`,
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'Done: the totals are rounded once.' }],
          usage: {
            input_tokens: 4,
            output_tokens: 30,
            cache_read_input_tokens: 570_200,
            cache_creation_input_tokens: 1000,
            cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 },
          },
        },
        requestRef: `req-${resume}`,
        promptCacheRequested: '1h',
        type: 'assistant',
        timestamp: at(20_000),
        sessionId: resume,
        cwd: shop,
      },
    ]
      .map((l) => `${JSON.stringify(l)}\n`)
      .join(''),
  );
  const res = await page.request.post('/api/hosted-sessions', {
    headers,
    data: { cwd: shop, title: 'Coupon totals, rounded once', resume, cols: 100, rows: 30 },
  });
  expect(res.status()).toBe(201);
  const { session } = (await res.json()) as HostedSessionResponse;

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/sessions');
    await page.evaluate(() => localStorage.setItem('vitrine.sessions.pane', 'terminal'));
    await page.goto(`/sessions/${session.id}`);
    await shows(page, /fake claude \S+ ready/);
    const bar = page.locator('[data-terminal-bar]');
    await expect(bar.locator('[data-context-meter]')).toBeVisible({ timeout: 30_000 });
    const input = page.locator('.xterm-helper-textarea');
    /** Every box of the bar that is there focused or not: its parts, the title's lines, the switch's. */
    const boxes = () =>
      bar.evaluate((el) =>
        [
          ...el.children,
          ...el.querySelectorAll(
            '[data-terminal-title] ~ [data-terminal-line], [data-terminal-title]',
          ),
          ...el.querySelectorAll('[data-pane-switch] > *'),
        ].map((part) => {
          const r = part.getBoundingClientRect();
          return `${part.tagName} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
        }),
      );
    const overflow = () => bar.evaluate((el) => el.scrollWidth - el.clientWidth);
    const chat = bar.getByRole('radio', { name: 'Chat' });

    // One real click on Chat, the terminal focused: the chat shows at once.
    await input.focus();
    await expect(bar.getByText('leaves the terminal')).toBeVisible();
    const box = await chat.boundingBox();
    if (!box) throw new Error('no Chat');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(chat).toHaveAttribute('aria-checked', 'true');

    // Back to the terminal. It has the focus, then loses it: nothing in the bar moves, and
    // nothing runs past its end (a control past it would scroll the pane as it takes the focus).
    await bar.getByRole('radio', { name: 'Terminal' }).click();
    await input.focus();
    await expect(bar.getByText('leaves the terminal')).toBeVisible();
    const focused = await boxes();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(bar.getByText('leaves the terminal')).toBeHidden();
    expect(await boxes()).toEqual(focused);
    expect(await overflow()).toBeLessThanOrEqual(0);
  } finally {
    await page.request.delete(`/api/hosted-sessions/${session.id}`, { headers });
  }
});

test('a list of sessions: grouped by project, filtered, ordered, folded, and live', async ({
  page,
  context,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));

  // Sessions through the REST API, in the seeded shop and catalog folders and a new one.
  const { token } = (await (await page.request.get('/api/hosted-sessions/token')).json()) as {
    token: string;
  };
  const headers = { 'X-Vitrine-Token': token };
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const rootOf = (name: string) => {
    const path = projects.find((p) => p.name === name)?.roots[0]?.path;
    if (!path) throw new Error(`no folder for ${name}`);
    return path;
  };
  const shop = rootOf('shop');
  const catalog = rootOf('catalog');
  const start = async (cwd: string, title: string) => {
    const res = await page.request.post('/api/hosted-sessions', {
      headers,
      data: { cwd, title, cols: 100, rows: 30 },
    });
    expect(res.status()).toBe(201);
    return ((await res.json()) as HostedSessionResponse).session;
  };
  const made: HostedSession[] = [];
  made.push(await start(shop, 'Coupon fix'));
  made.push(await start(shop, 'Cart totals'));
  made.push(await start(catalog, 'Search speed'));
  const [coupon, cart] = made;
  if (!coupon || !cart) throw new Error('not started');

  try {
    // The page's former address still leads to it, the session and the search kept.
    await page.goto('/terminals?new=1');
    await expect(page.getByRole('dialog', { name: 'New session' })).toBeVisible();
    await expect(page).toHaveURL(/\/sessions$/);
    await page.keyboard.press('Escape');
    // ?new without a value opens it too, and leaves the address.
    await page.goto('/sessions?new');
    await expect(page.getByRole('dialog', { name: 'New session' })).toBeVisible();
    await expect(page).toHaveURL(/\/sessions$/);
    await page.keyboard.press('Escape');
    await page.goto(`/terminals/${coupon.id}`);
    await expect(page).toHaveURL(new RegExp(`/sessions/${coupon.id}$`));
    await shows(page, /fake claude \S+ ready/);
    const nav = page.getByRole('navigation', { name: 'Sessions running in Vitrine' });
    const headings = nav.locator('[data-group-heading]');
    const row = (title: string) => nav.locator('[data-session-link]', { hasText: title });

    // Grouped by project by default, each heading with its count (in order of activity).
    await expect(headings).toHaveCount(2);
    await expect(headings.filter({ hasText: /^shop, 2 sessions$/ })).toHaveCount(1);
    await expect(headings.filter({ hasText: /^catalog, 1 session$/ })).toHaveCount(1);
    await expect(row('Coupon fix')).toHaveAttribute('data-active', 'true');
    // Ordered by what asks first, rows do not drag.
    await expect(nav.getByRole('button', { name: /^Drag to reorder/ })).toHaveCount(0);

    // A session that is slow to start shows Claude Code's folder trust dialog after its record's
    // last write: its row says so while another terminal is open, first in the list.
    const vendor = join(dirname(shop), 'vendor');
    mkdirSync(vendor, { recursive: true });
    writeFileSync(join(vendor, '.untrusted'), '');
    writeFileSync(join(vendor, '.slow-start'), '3');
    made.push(await start(vendor, 'Vendor import'));
    await expect(row('Vendor import')).toContainText('Asks to trust this folder', {
      timeout: 15_000,
    });
    await expect(headings.first()).toHaveText(/^Needs you, 1 asking now$/);

    // Claude asks a question in a session whose terminal is open in another page only.
    const other = await context.newPage();
    await other.goto(`/sessions/${cart.id}`);
    await shows(other, /fake claude \S+ ready/);
    await other.keyboard.type('ask');
    await other.keyboard.press('Enter');
    // What it asks: its state's words, or the permission as a question once its call is known.
    await expect(row('Cart totals')).toContainText(
      /Asking now · permission to run Bash|(Run|Allow Bash:) .+\?/,
    );
    // The longest wait first; neither stands again under its project.
    await expect(headings.first()).toHaveText(/^Needs you, 2 asking now$/);
    const needs = nav.locator('section[data-group="needs"] [data-session-link]');
    await expect(needs).toHaveText([/Vendor import/, /Cart totals/]);
    await expect(nav.locator('[data-session-link]')).toHaveCount(4);
    // From any page, w goes to the next session that asks.
    await other.goto('/usage');
    await expect(
      other
        .getByRole('navigation', { name: 'Sessions running in Vitrine' })
        .locator('section[data-group="needs"] [data-session-link]'),
    ).toHaveCount(2);
    await other.keyboard.press('w');
    await expect(other).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
    await other.close();

    // The keys go back to the page; / filters by text (here a ticket-less title), Esc clears.
    await page.keyboard.press('Control+Backslash');
    await page.keyboard.press('/');
    await expect(page.getByRole('searchbox', { name: /^Filter by/ })).toBeFocused();
    await page.keyboard.type('cart');
    await expect(nav.locator('[data-session-link]')).toHaveCount(1);
    await expect(row('Cart totals')).toBeVisible();
    await expect(nav.getByText('1 of 4')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nav.locator('[data-session-link]')).toHaveCount(4);

    // What the list shows, in View: what asks the owner, what runs here (all four), everything.
    await showInList(page, 'needs');
    await expect(nav.locator('[data-session-link]')).toHaveCount(2);
    await expect(row('Vendor import')).toBeVisible();
    await expect(row('Cart totals')).toBeVisible();
    await expect(nav.getByText('2 of 4')).toBeVisible();
    await showInList(page, 'running');
    await expect(nav.getByRole('button', { name: 'Remove the filter Running' })).toBeVisible();
    await expect(nav.locator('[data-session-link]')).toHaveCount(4);
    await showInList(page, 'all');
    await expect(nav.locator('[data-list-chips]')).toHaveCount(0);
    await expect(nav.locator('[data-session-link]')).toHaveCount(4);

    // A project filter, shown as a chip that takes it off again.
    await openListFilters(page);
    await page.getByRole('menuitemcheckbox', { name: /^catalog/ }).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(nav.locator('[data-session-link]')).toHaveText([/Search speed/]);
    // The open session is hidden now: said once, beside the one Clear filters.
    await expect(nav.getByText('The open session is hidden by the filters.')).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Clear filters' })).toHaveCount(1);
    // Nothing matches as well: said once, in the list, with the one Clear filters.
    const filterBox = page.getByRole('searchbox', { name: /^Filter by/ });
    await filterBox.fill('no such session');
    await expect(nav.getByText('No session matches the filters.')).toBeVisible();
    await expect(nav.getByText('The open session is hidden by the filters.')).toHaveCount(0);
    await expect(nav.getByRole('button', { name: 'Clear filters' })).toHaveCount(1);
    await filterBox.fill('');
    await nav.getByRole('button', { name: 'Remove the filter catalog' }).click();
    await expect(nav.locator('[data-session-link]')).toHaveCount(4);

    // By name, the groups and their rows go in alphabetical order; not grouped, one list. What
    // needs the owner stays first in both.
    const view = nav.locator('[data-list-view]');
    await view.click();
    await page.getByRole('menuitemradio', { name: 'Name' }).click();
    await page.keyboard.press('Escape');
    // Gone, not fading: a menu that closes takes the focus back, and one opened meanwhile goes with it.
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(headings).toHaveText([/^Needs you/, /^catalog/, /^shop/]);
    await view.click();
    await page.getByRole('menuitemradio', { name: 'None' }).click();
    await page.keyboard.press('Escape');
    await expect(headings).toHaveText([/^Needs you/]);
    await expect(nav.locator('[data-session-link]')).toHaveText([
      /Vendor import/,
      /Cart totals/,
      /Coupon fix/,
      /Search speed/,
    ]);

    // Back to projects, by hand (a second session there that asks nothing): a row drags within its group from the keyboard (dnd-kit: Space,
    // an arrow, Space), the full order goes to the server and stays after a reload.
    made.push(await start(shop, 'Gift notes'));
    await expect(row('Gift notes')).toBeVisible();
    await view.click();
    await page.getByRole('menuitemradio', { name: 'Project' }).click();
    await page.getByRole('menuitemradio', { name: 'By hand' }).click();
    await page.keyboard.press('Escape');
    const shopGroup = nav.locator('section[data-group]').filter({ hasText: /^shop/ });
    const shopOrder = () =>
      shopGroup
        .locator('[data-session-link]')
        .evaluateAll((links) => links.map((l) => l.getAttribute('href')?.split('/').pop()));
    await expect.poll(async () => (await shopOrder()).length).toBe(2);
    const [top, second] = await shopOrder();
    const sent = page.waitForRequest(
      (r) => r.method() === 'PUT' && r.url().endsWith('/api/hosted-sessions/order'),
      { timeout: 10_000 },
    );
    // dnd-kit measures the rows in the frames after a drag starts and after each move.
    const frames = () =>
      page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
    await shopGroup.locator('li').nth(1).hover();
    const handle = shopGroup.getByRole('button', { name: /^Drag to reorder/ }).nth(1);
    await handle.focus();
    await page.keyboard.press('Space');
    await expect(handle).toHaveAttribute('aria-pressed', 'true');
    await frames();
    await page.keyboard.press('ArrowUp');
    await frames();
    await page.keyboard.press('Space');
    const order = await sent;
    expect((order.postDataJSON() as { ids: string[] }).ids).toHaveLength(5);
    await expect.poll(shopOrder).toEqual([second, top]);
    // Leaving before the server answered would take it back.
    expect((await order.response())?.ok()).toBe(true);
    await page.reload();
    await expect.poll(shopOrder).toEqual([second, top]);

    // A folded group stays folded after a reload.
    await headings.filter({ hasText: /^shop/ }).click();
    await expect(headings.filter({ hasText: /^shop/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(row('Coupon fix')).toHaveCount(0);
    await page.reload();
    await expect(headings.filter({ hasText: /^shop/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(row('Gift notes')).toHaveCount(0);
    await expect(row('Cart totals')).toBeVisible();
    await expect(row('Search speed')).toBeVisible();
  } finally {
    for (const s of made) {
      await page.request.delete(`/api/hosted-sessions/${s.id}`, { headers });
    }
  }
  expect(problems).toEqual([]);
});
