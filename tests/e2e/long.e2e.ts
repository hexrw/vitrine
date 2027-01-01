// A long-living session (docs/long-living.md) from its row's menu to its page: made long-living with
// what it is for, its mark in the list, a proposal of the session's own kept in To do and one on the
// page, the charter and a lesson edited there, all of it at a phone's width with nothing cut off, and
// made short-living with everything kept. Its card has the gold edge meanwhile, the list's filter finds
// it, its page's header changes its type, and New session offers the two with what each means. What the
// session does by itself is done with its command.
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type { ProjectsResponse } from '../../src/shared/types.ts';
import { startThread } from './hosted.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

const TITLE = 'Keep the shop up';
const PURPOSE = 'Keep the shop’s tests green through the winter';

/** `vitrine <args>` as the session itself runs it, on the e2e store. */
async function asSession(page: Page, session: string) {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  return (args: string[]) =>
    promisify(execFile)(
      join(process.cwd(), 'scripts', 'pinned-bun'),
      [join(process.cwd(), 'src', 'cli', 'main.ts'), ...args],
      {
        cwd: shop,
        env: {
          PATH: process.env.PATH ?? '',
          ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
          HOME: root,
          VITRINE_HOME: join(root, 'vitrine'),
          CLAUDE_CONFIG_DIR: join(root, 'claude'),
          CLAUDE_CODE_SESSION_ID: session,
          VITRINE_PROVIDER_SYNC: 'off',
          VITRINE_CLASSIFIER_MODEL: 'off',
        },
      },
    );
}

const memory = (page: Page) => page.getByRole('region', { name: 'Memory' });

test('a session is made long-living, its proposals kept, its lesson edited, and made short-living again', async ({
  page,
}) => {
  // A dozen runs of the command, each a start of its own.
  test.setTimeout(120_000);
  const { head, cleanup } = await startThread(page, 'a10ea11e', TITLE, []);
  try {
    const run = await asSession(page, head.claude);

    await test.step('from its row’s menu, with what it is for', async () => {
      await page.goto('/sessions');
      const row = page.locator(`[data-session-row="${head.hosted}"]`);
      await expect(row.getByRole('img', { name: 'Long-living' })).toHaveCount(0);
      // At rest its second line is what it said last, a moment after it started.
      await expect(row).toContainText('Laid out.');
      const before = await row.boundingBox();
      await row.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'On its own' }).click();
      await page.getByRole('menuitem', { name: 'Make long-living…' }).click();
      const dialog = page.getByRole('dialog', { name: `Make “${TITLE}” long-living` });
      await dialog.getByLabel('What is it for?').fill(PURPOSE);
      await dialog.getByRole('button', { name: 'Make long-living' }).click();
      await expect(dialog).toBeHidden();
      await expect(row.getByRole('img', { name: 'Long-living' })).toBeVisible();
      // The mark takes no line of its own.
      expect((await row.boundingBox())?.height).toBe(before?.height);
    });

    await test.step('its card has the gold edge, in light and dark, and the filter finds it', async () => {
      const row = page.locator(`[data-session-row="${head.hosted}"]`);
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        const [edge, gold] = await row.evaluate((el) => {
          const probe = document.createElement('i');
          probe.style.color = 'var(--gold)';
          el.append(probe);
          const colour = getComputedStyle(probe).color;
          probe.remove();
          return [getComputedStyle(el).boxShadow, colour];
        });
        expect(edge).toContain(gold);
      }
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(page.locator('[data-session-row][data-long="true"]')).toHaveCount(1);
      await page.getByRole('button', { name: 'View', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Filters' }).click();
      await page.getByRole('menuitemcheckbox', { name: /^Long-living/ }).click();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-session-row]')).toHaveCount(1);
      await expect(row).toBeVisible();
      await page.getByRole('button', { name: 'Remove the filter Long-living' }).click();
      await expect(page.getByRole('button', { name: 'View', exact: true })).toBeVisible();
    });

    await test.step('the session proposes: words the owner typed, and its bounds', async () => {
      await run(['charter', 'propose', '--words', 'Lay out the cart']);
      await run(['charter', 'propose', '--bounds', 'Only the shop folder.']);
      // Nothing it can do makes either part of the charter.
      await expect(run(['charter', 'set', '--bounds', 'Everything'])).rejects.toThrow(
        /only the owner changes/,
      );
    });

    await test.step('one is kept in To do', async () => {
      await page.goto('/todo');
      await page.getByText('Your words, for its charter').first().click();
      const kept = page.waitForResponse((r) => r.url().endsWith('/long/charter'));
      await page.getByRole('button', { name: 'Keep', exact: true }).click();
      expect((await kept).status()).toBe(200);
      await expect(page.getByText('Your words, for its charter')).toHaveCount(0);
    });

    await test.step('the other on its page, and the purpose is edited in place', async () => {
      await page.goto(`/s/${head.claude}`);
      await expect(memory(page)).toContainText(PURPOSE);
      await expect(memory(page)).toContainText('“Lay out the cart”');
      await memory(page).getByRole('button', { name: 'Keep', exact: true }).click();
      await expect(memory(page).getByRole('list', { name: 'It proposes' })).toHaveCount(0);
      await expect(memory(page).locator('[data-long-proposal]')).toHaveCount(0);
      await expect(memory(page).locator('[data-long-part="bounds"]')).toContainText(
        'Only the shop folder.',
      );
      await memory(page).getByRole('button', { name: 'Edit: What it is for' }).click();
      const field = memory(page).getByRole('textbox', { name: 'What it is for' });
      await expect(field).toHaveValue(PURPOSE);
      await field.fill(`${PURPOSE} and spring`);
      await memory(page).getByRole('button', { name: 'Save' }).click();
      await expect(memory(page).locator('[data-long-part="purpose"]')).toContainText('and spring');
    });

    await test.step('a lesson is written, edited, dropped and still there', async () => {
      await memory(page)
        .getByRole('tab', { name: /Playbook/ })
        .click();
      await memory(page).getByRole('button', { name: 'Add a lesson' }).click();
      await memory(page).getByLabel('The rule').fill('Run one test file at a time');
      await memory(page).getByRole('button', { name: 'Save' }).click();
      const lesson = memory(page).locator('[data-long-lesson="l1"]');
      await expect(lesson).toContainText('pinned');
      await lesson.getByRole('button', { name: /l1/ }).click();
      await page.getByRole('menuitem', { name: 'Edit' }).click();
      await memory(page)
        .getByLabel('The rule')
        .fill('Run one test file at a time, on a fresh build');
      await memory(page).getByRole('button', { name: 'Save' }).click();
      await expect(lesson).toContainText('on a fresh build');
      await lesson.getByRole('button', { name: /l1/ }).click();
      await page.getByRole('menuitem', { name: 'Drop' }).click();
      await expect(lesson).toHaveCount(0);
      await memory(page).getByRole('button', { name: 'Show 1 dropped' }).click();
      await expect(lesson).toContainText('dropped');
    });

    await test.step('a lesson of the session’s own is taken back, which its look back shows', async () => {
      await run(['verify', 'The cart adds up', '--how', 'test', '--result', 'passed']);
      await run([
        ...['lesson', 'add', 'Read the price list before the cart'],
        ...['--happened', 'the cart was built on old prices', '--proof', 'v1'],
      ]);
      const lesson = memory(page).locator('[data-long-lesson="l2"]');
      await expect(lesson).toContainText('Read the price list');
      await lesson.getByRole('button', { name: /l2/ }).click();
      await expect(page.getByRole('menuitem', { name: 'Suggest for every session' })).toBeVisible();
      await page.getByRole('menuitem', { name: 'Drop' }).click();
      await expect(lesson).toContainText('dropped');
      const { stdout } = await run(['lesson', 'look']);
      expect(stdout).toContain('the owner took your lesson l2 back');
    });

    await test.step('a lesson it proposes for the project is shared, and no longer', async () => {
      await run([
        ...['lesson', 'add', 'Warm the cache before a load test'],
        ...['--happened', 'the first numbers were all wrong', '--proof', 'v1'],
      ]);
      await run(['lesson', 'again', 'l3', '--proof', 'v1']);
      await run(['lesson', 'propose', 'l3', '--why', 'Every session here tests under load.']);
      const lesson = memory(page).locator('[data-long-lesson="l3"]');
      const asked = lesson.locator('[data-long-share]');
      // What is asked stands over the session's reason, not in place of it.
      await expect(asked).toContainText('Share with the project’s other long-living sessions?');
      await expect(asked).toContainText('Every session here tests under load.');
      await asked.getByRole('button', { name: 'Share: l3', exact: true }).click();
      await expect(asked).toHaveCount(0);
      await expect(lesson).toContainText('shared with the project');
      await lesson.getByRole('button', { name: /l3/ }).click();
      await page.getByRole('menuitem', { name: 'Stop sharing' }).click();
      await expect(lesson).not.toContainText('shared with the project');
      // Turned down once, the session may not ask again.
      await expect(run(['lesson', 'propose', 'l3'])).rejects.toThrow();
    });

    await test.step('Getting better? has its eight numbers, and says when it is too little to tell', async () => {
      const score = page.locator('[data-long-score]');
      await expect(score.locator('[data-long-direction]')).toContainText('Too little to tell');
      await expect(score.locator('[data-long-number]')).toHaveCount(3);
      await score.getByRole('button', { name: '5 more numbers' }).click();
      await expect(score.locator('[data-long-number]')).toHaveCount(8);
      const idle = score.getByRole('button', { name: 'Idle with work left' });
      await idle.click();
      await expect(idle).toHaveAttribute('aria-expanded', 'true');
      await expect(score).toContainText('quiet hours or the budget is not counted');
    });

    await test.step('Next: a step of the owner’s stands beside the session’s, and closes', async () => {
      const next = page.locator('[data-long-next]');
      await run(['next', 'add', 'Lay out the receipt']);
      await expect(next.locator('[data-long-step="n1"]')).toContainText('Lay out the receipt');
      await next.getByRole('button', { name: 'Add a step' }).click();
      await next.getByLabel('The step').fill('Look at it on a phone');
      await next.getByRole('button', { name: 'Add', exact: true }).click();
      const mine = next.locator('[data-long-step="n2"]');
      await expect(mine).toContainText('yours');
      await mine.getByRole('button', { name: /n2/ }).click();
      await page.getByRole('menuitem', { name: 'Do this first' }).click();
      await expect(next.locator('[data-long-step]').first()).toContainText('Look at it on a phone');
      await mine.getByRole('button', { name: /n2/ }).click();
      await page.getByRole('menuitem', { name: 'Done' }).click();
      await expect(mine).toHaveCount(0);
      await next.getByRole('button', { name: 'Show the last one closed' }).click();
      await expect(next.locator('[data-long-closed="n2"]')).toContainText('done');
    });

    await test.step('Pause and Go on; a tick is kept', async () => {
      const next = page.locator('[data-long-next]');
      await next.getByRole('button', { name: 'Pause', exact: true }).click();
      await expect(next.locator('[data-long-today]')).toContainText('Paused');
      await expect(run(['session', 'mode', '--go-on'])).rejects.toThrow(/only the owner changes/);
      await next.getByRole('button', { name: 'Go on', exact: true }).click();
      await expect(next.locator('[data-long-today]')).not.toContainText('Paused');
      await next.getByText('What it may do alone').click();
      const merge = next.getByRole('switch', { name: 'Merge pull requests' });
      await expect(merge).not.toBeChecked();
      await merge.click();
      await expect(merge).toBeChecked();
      await page.reload();
      await next.getByText('What it may do alone').click();
      await expect(merge).toBeChecked();
    });

    await test.step('at a phone’s width, in dark, nothing is wider than the screen', async () => {
      const next = page.locator('[data-long-next]');
      await page.setViewportSize({ width: 393, height: 852 });
      await page.emulateMedia({ colorScheme: 'dark' });
      for (const tab of ['Charter', 'Playbook', 'State']) {
        await memory(page)
          .getByRole('tab', { name: new RegExp(tab) })
          .click();
        const box = await memory(page).boundingBox();
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(393);
        expect(
          await memory(page).evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(0);
      }
      expect(await next.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      const score = page.locator('[data-long-score]');
      expect(await score.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      const table = await score.getByRole('table').boundingBox();
      expect((table?.x ?? 0) + (table?.width ?? 0)).toBeLessThanOrEqual(393);
      await page.emulateMedia({ colorScheme: 'light' });
      await page.setViewportSize({ width: 1280, height: 800 });
    });

    await test.step('short-living again, in its page’s header: the memory stays there', async () => {
      await page.getByRole('button', { name: 'Session type: Long-living' }).click();
      await expect(page.getByRole('menuitemradio', { name: /^Long-living/ })).toBeChecked();
      await page.getByRole('menuitemradio', { name: /^Short-living/ }).click();
      await expect(page.getByRole('button', { name: 'Session type: Short-living' })).toBeVisible();
      await expect(memory(page)).toContainText('Short-living now');
      await memory(page)
        .getByRole('tab', { name: /Charter/ })
        .click();
      await expect(memory(page)).toContainText('and spring');
    });
  } finally {
    await cleanup();
  }
});

test('New session offers the two types with what each means; short-living stands unless chosen', async ({
  page,
}) => {
  await page.goto('/sessions?new=1');
  const dialog = page.getByRole('dialog');
  const type = dialog.getByRole('combobox', { name: 'Session type' });
  await expect(type).toContainText('Short-living');
  await expect(dialog.getByTestId('start-type')).toContainText('For one piece of work');
  await expect(dialog.getByLabel('What is it for?')).toHaveCount(0);
  await type.click();
  await expect(page.getByRole('option', { name: /Short-living/ })).toContainText(
    'one piece of work',
  );
  await page.getByRole('option', { name: /Long-living/ }).click();
  await expect(type).toContainText('Long-living');
  await expect(dialog.getByTestId('start-type')).toContainText('a memory of its own');
  await expect(dialog.getByLabel('What is it for?')).toBeVisible();
});
