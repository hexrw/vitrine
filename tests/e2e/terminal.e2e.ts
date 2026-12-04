// The browser terminal against the e2e server's session daemon, whose terminals run a fake claude
// (tests/sessions-env.ts: it echoes what is typed and answers each line with "reply: <line>").
// One journey: start a session from the dialog, see its output, type into it, reload and get the
// screen back, copy and paste, stop and resume it, remove it.
//
// WebGL is off here, so xterm draws with its DOM renderer and the screen can be read as text
// (the WebGL renderer and its fallback are the same terminal otherwise).
import { expect, type Page, test } from '@playwright/test';

test.use({
  launchOptions: { args: ['--disable-webgl', '--disable-webgl2'] },
  permissions: ['clipboard-read', 'clipboard-write'],
});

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

test('a session in a browser terminal: start, type, reload, copy, paste, stop, resume, remove', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));

  await page.goto('/');
  await page.getByRole('link', { name: 'Terminals', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Terminals' })).toBeVisible();
  await expect(page.getByText('No session runs in Vitrine yet')).toBeVisible();

  // herdr is not there on this server: the import says so.
  await page.getByRole('button', { name: 'Import from herdr' }).first().click();
  await expect(page.getByRole('dialog').getByText('herdr could not be asked')).toBeVisible();
  await page.keyboard.press('Escape');

  // Start one from the dialog, in a folder it suggests (the seeded shop repository).
  await page.getByRole('button', { name: 'New session' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^shop/ }).first().click();
  await expect(dialog.getByRole('textbox', { name: 'Folder' })).toHaveValue(/\/work\/shop$/);
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Coupon fix in a terminal');
  await dialog.getByRole('textbox', { name: 'First prompt' }).fill('look at the cart');
  await dialog.getByRole('button', { name: 'Start session' }).click();
  await expect(page).toHaveURL(/\/terminals\/[0-9a-f-]{36}$/);
  const row = page.getByRole('navigation', { name: 'Sessions in terminals' });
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
  const rows = () => page.locator('.xterm-rows > div').count();
  const inPage = await rows();
  await page.keyboard.press('f');
  await expect(page.getByRole('button', { name: 'Leave full window' })).toBeVisible();
  await expect.poll(rows).toBeGreaterThan(inPage);
  await page.keyboard.press('Control+Backslash');
  await page.keyboard.press('f');
  await expect(page.getByRole('button', { name: 'Full window' })).toBeVisible();
  await expect.poll(rows).toBe(inPage);
  await expect(page.getByText('Fit to this window')).toHaveCount(0);

  // Stop, then resume: claude starts again in the same terminal.
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByText('Stopped: this is its last screen')).toBeVisible();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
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
  await expect(page).toHaveURL(/\/terminals$/);
  await expect(page.getByText('No session runs in Vitrine yet')).toBeVisible();

  expect(problems).toEqual([]);
});
