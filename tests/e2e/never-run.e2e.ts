// Settings, Permission prompts: the never-run list, a command tried against it as it is written, a
// line that cannot be one, the list saved and put back; and declining prompts while away, off until
// it is turned on. At a desk and at a phone's width.
import { expect, test } from '@playwright/test';
import { NEVER_RUN } from '../../src/shared/never-run-list.ts';
import type { SettingsResponse } from '../../src/shared/types.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const KEYS = ['neverRun', 'declineUnanswered'];

test.afterEach(async ({ request }) => {
  expect((await request.post('/api/settings/reset', { data: { keys: KEYS } })).ok()).toBe(true);
});

for (const [name, width] of [
  ['at a desk', 1280],
  ['on a phone', 393],
] as const) {
  test(`the never-run list, ${name}`, async ({ page, request }) => {
    const stored = async () =>
      ((await (await request.get('/api/settings')).json()) as SettingsResponse).settings.neverRun;
    await page.setViewportSize({ width, height: 852 });
    await page.goto('/settings?q=Never run');
    const editor = page.locator('[data-never-run]');
    const list = editor.getByRole('textbox', { name: 'Commands never run, one per line' });
    await expect(list).toHaveValue(NEVER_RUN.join('\n'));
    const tried = editor.getByRole('textbox', { name: 'Try a command' });
    const verdict = editor.getByRole('status');

    await tried.fill('sudo rm -rf "$HOME"');
    await expect(verdict).toHaveText('Refused, by the line “rm -r ~”');
    await tried.fill('rm -rf node_modules');
    await expect(verdict).toHaveAttribute('data-never-run-verdict', 'passes');
    await tried.fill('$('.repeat(50));
    await expect(verdict).toHaveText('Refused: too long or nested too deep to be read');

    // A line is tried before it is saved, and one that cannot be a line is not saved.
    await list.fill('terraform destroy\na && b');
    await tried.fill('terraform -chdir=prod destroy');
    await expect(verdict).toHaveText('Refused, by the line “terraform destroy”');
    await expect(editor.getByRole('alert')).toContainText('one command to a line');
    const save = editor.getByRole('button', { name: 'Save the list' });
    await expect(save).toBeDisabled();
    await list.fill('terraform destroy');
    await save.click();
    await expect.poll(stored).toEqual(['terraform destroy']);

    await editor.getByRole('button', { name: 'Use the default list' }).click();
    await save.click();
    await expect.poll(stored).toEqual([...NEVER_RUN]);
    const wider = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(wider).toBeLessThanOrEqual(0);
  });
}

test('declining prompts while away is off, and is turned on by the owner', async ({ page }) => {
  await page.goto('/settings?q=Decline what nobody answers');
  const toggle = page.getByRole('switch', { name: 'Decline what nobody answers' });
  await expect(toggle).not.toBeChecked();
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH' && r.ok(),
  );
  await toggle.click();
  await saved;
  await expect(toggle).toBeChecked();
});
