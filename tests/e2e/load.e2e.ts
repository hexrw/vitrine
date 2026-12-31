// This machine's load on the pages: the server reads it from a file the spec writes
// (`machine-load-now` in the seeded server's folder, VITRINE_TEST_LOAD), four readings a second. Quiet, the
// rail has no mark; critical, it has one that opens the numbers, New session says so and still
// starts, and Storage and backup shows the same; quiet again, the mark goes.
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { ProjectsResponse } from '../../src/shared/types.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

/** The file the server's readings come from, beside the seeded projects' folder. */
async function loadFile(page: Page): Promise<string> {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no shop project in the seeded store');
  return join(dirname(dirname(shop)), 'machine-load-now');
}

test('critical: a mark on the rail, a line in New session, the numbers on Storage and backup', async ({
  page,
}) => {
  await page.goto('/sessions');
  const file = await loadFile(page);
  const mark = page.locator('[data-load-mark]');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await expect(mark).toHaveCount(0);
  try {
    writeFileSync(file, JSON.stringify({ load1: 31, load5: 20, memory: 'critical' }));
    await expect(mark).toHaveAccessibleName('This machine is critical: load 31, memory critical');

    await mark.click();
    const view = page.locator('[data-machine-load="critical"]');
    await expect(view).toContainText('load 31 over 1 min, 20 over 5 min');
    await expect(view).toContainText('Nothing starts by itself since');
    await expect(view.locator('[data-load-hour]')).toContainText('highest load 31');
    await page.keyboard.press('Escape');

    await page
      .getByRole('button', { name: /^New session/ })
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: 'New session' });
    await expect(dialog.locator('[data-load-warning]')).toHaveText(
      'This machine is under load (load 31, memory critical): start anyway?',
    );
    await page.keyboard.press('Escape');

    await page.goto('/storage');
    await expect(page.getByRole('region', { name: 'This machine’s load' })).toContainText(
      'Critical since',
    );
  } finally {
    rmSync(file, { force: true });
  }
  await expect(mark).toHaveCount(0);
});

test('Settings has the lines, the hold and the caps in one group', async ({ page }) => {
  await page.goto('/settings?group=load');
  for (const name of [
    'Start nothing by itself while critical',
    'Strained from this load per core',
    'Critical from this load per core',
    'Running sessions that others started',
    'Of these, started by one',
    'Running sessions, yours too',
  ]) {
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  }
});
