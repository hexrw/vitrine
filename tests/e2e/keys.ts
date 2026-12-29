// The app's shortcuts, for the specs that press one right after a page has loaded.
import { expect, type Page } from '@playwright/test';

/** Waits until the app's shortcuts answer: their module loads after the first paint. */
export async function keysReady(page: Page): Promise<void> {
  const overlay = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(async () => {
    await page.keyboard.press('?');
    await expect(overlay).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press('Escape');
  await expect(overlay).toBeHidden();
}
