// The Vault page (docs/vault.md, "The page") on the e2e server with the `vault` setting on for this
// spec: first-time setup and the recovery key's checkbox; an entry with RFC 6238's test secret
// shows a six-digit code and its countdown; a revealed password hides itself again; search; a
// project vault and Move; Delete; Lock now leaves no name on the page, and Unlock brings them back;
// Import entries; Add mailbox at a preset domain and its sheet.
// The vault's file lives in the e2e server's own data folder, so a second run of this spec against
// the same server finds it set up (Locked, not First time).
import { expect, type Page, test } from '@playwright/test';
import { BW_SECRETS } from '../bw-stub.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

// RFC 6238's test secret, the ASCII "12345678901234567890", as base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const MASTER = 'correct horse battery staple';
const PASSWORD = 'hunter2-example';

const setVault = (page: Page, on: boolean) =>
  page.request.patch('/api/settings', { data: { vault: on } });

test.afterAll(async ({ request }) => {
  await request.patch('/api/settings', { data: { vault: false } });
});

test('set up, an entry with a 2FA code, reveal, search, move, delete, lock and unlock', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  expect((await setVault(page, true)).ok()).toBe(true);

  await page.goto('/vault');

  // First time: the master password twice, with its strength.
  const setup = page.locator('[data-vault-setup]');
  await setup.getByLabel('Master password', { exact: true }).fill(MASTER);
  await expect(page.locator('[data-vault-strength]')).toHaveAttribute(
    'data-vault-strength',
    'strong',
  );
  await setup.getByLabel('Master password again').fill(MASTER);
  await setup.getByRole('button', { name: 'Set up the vault' }).click();

  // The recovery key, shown once: nothing goes on until "I have stored it" is ticked.
  await expect(page.locator('[data-vault-recovery-key]')).toHaveText(
    /^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/,
  );
  const go = page.getByRole('button', { name: 'Open the vault' });
  await expect(go).toBeDisabled();
  await page.getByLabel('I have stored it').check();
  await go.click();
  await expect(page.locator('[data-vault-recovery-key]')).toHaveCount(0);
  await expect(page.locator('[data-vault-tab="global"]')).toBeVisible();

  // New entry with a password and the RFC's 2FA secret; a second one without either.
  const add = async (name: string, site: string, extra: () => Promise<void> = async () => {}) => {
    await page.getByRole('button', { name: 'New entry' }).first().click();
    const form = page.locator('[data-vault-entry-form]');
    await form.getByLabel('Name', { exact: true }).fill(name);
    await form.getByLabel('Site').fill(site);
    await extra();
    await form.getByRole('button', { name: 'Add entry' }).click();
    await expect(page.locator('[data-vault-entry-dialog]')).toBeHidden();
  };
  await add('Example shop', 'shop.example.com', async () => {
    const form = page.locator('[data-vault-entry-form]');
    await form.getByLabel('User name').fill('me@example.com');
    await form.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await form.getByLabel('2FA secret').fill(RFC_SECRET);
    await expect(page.locator('[data-vault-totp-problem]')).toHaveCount(0);
  });
  await add('Mail', 'mail.example.com');
  const rows = page.locator('[data-vault-row]');
  await expect(rows).toHaveCount(2);
  const shopRow = rows.filter({ hasText: 'Example shop' });
  await expect(shopRow.locator('[data-vault-has-2fa]')).toBeVisible();

  // Its sheet: a six-digit code with its countdown, the password as dots.
  await shopRow.getByRole('button', { name: 'Example shop', exact: true }).click();
  const sheet = page.locator('[data-vault-entry-sheet]');
  await expect(sheet.locator('[data-vault-code]')).toHaveText(/^\d{3} \d{3}$/);
  const left = Number(
    await sheet.locator('[data-vault-code-left]').getAttribute('data-vault-code-left'),
  );
  expect(left).toBeGreaterThanOrEqual(0);
  expect(left).toBeLessThanOrEqual(30);
  await expect(sheet.locator('[data-vault-code-ring]')).toBeVisible();
  const secret = sheet.locator('[data-vault-secret="password"]');
  await expect(secret).not.toContainText(PASSWORD);

  // Reveal shows it and says when it hides; it hides by itself after 30 seconds.
  await sheet.getByRole('button', { name: 'Reveal Password' }).click();
  await expect(secret).toHaveText(PASSWORD);
  await expect(sheet.locator('[data-vault-hides-in]')).toContainText('Hides again in');
  await expect(secret).not.toContainText(PASSWORD, { timeout: 40_000 });

  // Revealed again, then the sheet closed: reopened, it shows dots.
  await sheet.getByRole('button', { name: 'Reveal Password' }).click();
  await expect(secret).toHaveText(PASSWORD);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await shopRow.getByRole('button', { name: 'Example shop', exact: true }).click();
  await expect(page.locator('[data-vault-secret="password"]')).not.toContainText(PASSWORD);
  await page.keyboard.press('Escape');

  // Search by name or site, any case.
  const search = page.locator('[data-vault-search]');
  await search.fill('MAIL.EXAMPLE');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Mail');
  await search.fill('nothing here');
  await expect(page.getByText('No entry’s name or site holds “nothing here”.')).toBeVisible();
  await search.fill('');
  await expect(rows).toHaveCount(2);

  // A vault for the project shop, then Example shop moved into it from its row's menu.
  await page.getByRole('button', { name: 'New vault for a project…' }).click();
  const made = page.locator('[data-vault-new-vault]');
  await made.getByLabel('Project').click();
  await page.getByRole('option', { name: 'shop', exact: true }).click();
  await expect(made.getByLabel('Name')).toHaveValue('shop');
  await made.getByRole('button', { name: 'Make the vault' }).click();
  await expect(made).toBeHidden();
  const shopTab = page.locator('[data-vault-tabs] [role="tab"]').filter({ hasText: 'shop' });
  await expect(shopTab).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-vault-tab="global"]').click();
  await shopRow.getByRole('button', { name: 'Example shop: more' }).click();
  await page.getByRole('menuitem', { name: 'Move to' }).click();
  await page.getByRole('menuitem', { name: 'shop', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await shopTab.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Example shop');

  // Delete, with a confirm.
  await rows.getByRole('button', { name: 'Example shop: more' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByText('No entries in this vault yet.')).toBeVisible();

  // Lock now: one field, and no name or count anywhere on the page.
  await page.getByRole('button', { name: 'Lock the vault' }).click();
  const locked = page.locator('[data-vault-locked]');
  await expect(locked).toBeVisible();
  // The toasts naming an entry leave as the vault locks: within their 200 ms way out, well
  // before the 4 s after which they would close by themselves.
  for (const name of ['Mail', 'Example shop', 'mail.example.com', 'Global']) {
    await expect(page.locator('body')).not.toContainText(name, { timeout: 2000 });
  }
  await expect(page.locator('[data-vault-row], [data-vault-tabs], [data-vault-count]')).toHaveCount(
    0,
  );

  // A wrong password is refused; the right one opens it again.
  await locked.getByLabel('Master password or recovery key').fill('not the password');
  await locked.getByRole('button', { name: 'Unlock' }).click();
  await expect(locked.getByRole('alert')).toContainText('does not open the vault');
  await locked.getByLabel('Master password or recovery key').fill(MASTER);
  await locked.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.locator('[data-vault-tab="global"]')).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Mail');

  // Import entries: a three-row CSV read in the page, its preview, then the three entries.
  const run = Date.now().toString(36);
  const names = [`Staging admin ${run}`, `Wiki ${run}`, `Tracker ${run}`];
  await page.getByRole('button', { name: 'Import entries' }).click();
  const importing = page.locator('[data-vault-import-dialog]');
  await importing.locator('[data-vault-import-file]').setInputFiles({
    name: 'logins.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      `name,url,username,password,totp\n${names[0]},https://staging.example.com,admin,pw-one,${RFC_SECRET}\n` +
        `${names[1]},https://wiki.example.com,me,pw-two,\n${names[2]},https://tracker.example.com,me,"pw,three",\n`,
    ),
  });
  await expect(importing.locator('[data-vault-import-count]')).toHaveAttribute(
    'data-vault-import-count',
    '3',
  );
  await importing.locator('[data-vault-import-submit]').click();
  await expect(importing).toBeHidden();
  await expect(rows).toHaveCount(4);
  for (const name of names) await expect(rows.filter({ hasText: name })).toHaveCount(1);

  // Add mailbox at a preset domain: the preset's server, no server field, Global's sentence. Test
  // is enabled but not pressed: the e2e server reaches no mail server (tests/vault-mailbox-test
  // covers it). The row says Mailbox; its sheet shows the server and that sessions never get the
  // password.
  const box = `inbox-${run}@fastmail.com`;
  await page.getByRole('button', { name: 'Add mailbox' }).first().click();
  const boxForm = page.locator('[data-vault-mailbox-form]');
  await boxForm.locator('[data-vault-mailbox-address]').fill(box);
  await expect(boxForm.locator('[data-vault-mailbox-server]')).toContainText('imap.fastmail.com');
  await expect(boxForm.locator('[data-vault-mailbox-host]')).toHaveCount(0);
  await expect(boxForm.locator('[data-vault-mailbox-scope]')).toContainText('Every session');
  await boxForm.locator('[data-vault-mailbox-password]').fill('app-pass-e2e');
  await expect(boxForm.locator('[data-vault-mailbox-test]')).toBeEnabled();
  await boxForm.locator('[data-vault-mailbox-save]').click();
  await expect(page.locator('[data-vault-mailbox-dialog]')).toBeHidden();
  const boxRow = rows.filter({ hasText: box });
  await expect(boxRow.locator('[data-vault-kind="mailbox"]')).toBeVisible();
  await boxRow.getByRole('button', { name: box, exact: true }).click();
  await expect(sheet.locator('[data-vault-server]')).toHaveText('imap.fastmail.com:993');
  await expect(sheet.locator('[data-vault-password-stays]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // Locked again from the page's key, for the next spec.
  await page.locator('body').press('l');
  await expect(page.locator('[data-vault-locked]')).toBeVisible();
  expect(problems).toEqual([]);
});

// The case above set the vault up and left it locked; from the seed (a retry, or this case alone) it
// is set up and locked here. The e2e server puts a fake bw on PATH (tests/e2e/server.ts,
// tests/fake-bw.ts).
test('a Vaultwarden access: add, Test, its entries listed read-only', async ({ page }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  expect((await setVault(page, true)).ok()).toBe(true);
  await page.goto('/vault');
  const locked = page.locator('[data-vault-locked]');
  const setup = page.locator('[data-vault-setup]');
  await expect(locked.or(setup)).toBeVisible();
  if (await setup.isVisible()) {
    await setup.getByLabel('Master password', { exact: true }).fill(MASTER);
    await setup.getByLabel('Master password again').fill(MASTER);
    await setup.getByRole('button', { name: 'Set up the vault' }).click();
    await page.getByLabel('I have stored it').check();
    await page.getByRole('button', { name: 'Open the vault' }).click();
    await expect(page.locator('[data-vault-tab="global"]')).toBeVisible();
    await page.locator('body').press('l');
  }
  await expect(locked).toBeVisible();
  await locked.getByLabel(/master password/i).fill(MASTER);
  await locked.getByRole('button', { name: /unlock/i }).click();
  const part = page.locator('[data-vaultwarden]');
  await expect(part).toBeVisible();

  await part.locator('[data-vaultwarden-add]').click();
  const form = page.locator('[data-vaultwarden-dialog]');
  await form.locator('[data-vaultwarden-field="name"]').fill('Home server');
  await form.locator('[data-vaultwarden-field="url"]').fill('https://vault.example.com');
  await form.locator('[data-vaultwarden-field="clientId"]').fill(BW_SECRETS.clientId);
  await form.locator('[data-vaultwarden-field="clientSecret"]').fill(BW_SECRETS.clientSecret);
  await form.locator('[data-vaultwarden-field="password"]').fill(BW_SECRETS.password);
  await form.locator('[data-vaultwarden-save]').click();
  await expect(form).toBeHidden();

  // Adding runs Test: reached, with its counts.
  const row = part.locator('[data-vaultwarden-access="Home server"]');
  await expect(row.locator('[data-vaultwarden-said]')).toHaveText(
    'Reached: 2 items, 1 with a one-time code.',
    { timeout: 30_000 },
  );
  await row.locator('[data-vaultwarden-test]').click();
  await expect(row.locator('[data-vaultwarden-sync]')).toContainText('2 items');

  await row.locator('[data-vaultwarden-show]').click();
  const entries = row.locator('[data-vaultwarden-entry]');
  await expect(entries).toHaveCount(2);
  const staging = row.locator('[data-vaultwarden-entry="Staging admin"]');
  await expect(staging).toContainText('https://staging.example.com');
  await expect(staging.locator('[data-vault-store="vaultwarden"]')).toHaveText(
    'Kept in Vaultwarden',
  );
  // Read-only: no Reveal, no Copy, no Edit on its entries.
  await expect(staging.getByRole('button')).toHaveCount(0);
  const html = await page.content();
  for (const secret of Object.values(BW_SECRETS)) expect(html).not.toContain(secret);

  await page.locator('body').press('l');
  await expect(page.locator('[data-vault-locked]')).toBeVisible();
  expect(problems).toEqual([]);
});
