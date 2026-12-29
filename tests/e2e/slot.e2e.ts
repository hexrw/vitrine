// The heavy slot on the rail against the seeded store (seed.ts): two slots, the cart's
// session holding slot 1, the search's slot 2, the checkout's waiting. The mark says how many
// are held; the panel lists each slot and the queue; the owner lowers the count (nobody is stopped),
// releases one hold from its slot, asked once more first, puts the count back to automatic and
// releases the other.
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page, test } from '@playwright/test';
import type { ProjectsResponse } from '../../src/shared/types.ts';
import { moreEntry } from './column.ts';
import { SESSIONS } from './fixture.ts';
import { resetState } from './reset.ts';

test.beforeAll(resetState);

test('the heavy slot: two held, the count changed, each hold released from its slot', async ({
  page,
}) => {
  await page.goto('/sessions');
  const indicator = page.getByRole('button', { name: /^Heavy slots: 2 of 2 held: / });
  await expect(indicator).toBeVisible();
  await expect(indicator).toHaveAccessibleName(
    new RegExp(`${SESSIONS.cart.name} for .*; ${SESSIONS.search.name} for .*, 1 waiting$`),
  );
  await indicator.click();
  const panel = page.locator('[data-slot-panel]');
  const slot1 = panel.getByRole('listitem', { name: 'Slot 1' });
  const slot2 = panel.getByRole('listitem', { name: 'Slot 2' });
  await expect(slot1.getByRole('link', { name: SESSIONS.cart.name })).toBeVisible();
  await expect(slot2.getByRole('link', { name: SESSIONS.search.name })).toBeVisible();
  await expect(
    panel
      .getByRole('region', { name: 'Waiting' })
      .getByRole('link', { name: SESSIONS.checkout.name }),
  ).toBeVisible();

  // The count: set by hand to 2; lowered to 1 while two hold, which stops nobody.
  const count = panel.getByRole('combobox', { name: 'At once' });
  await expect(count).toHaveText('2');
  await expect(panel.getByText('Set by hand; automatic would give 1 here.')).toBeVisible();
  await expect(panel.getByText(/on a small machine that is how memory runs out/i)).toBeVisible();
  await count.click();
  await page.getByRole('option', { name: '1', exact: true }).click();
  await expect(page.getByText('Heavy commands at once: 1')).toBeVisible();
  await expect(count).toHaveText('1');
  await expect(
    panel.getByText('2 sessions hold one, more than 1: nobody is stopped', { exact: false }),
  ).toBeVisible();
  await expect(slot2.getByRole('link', { name: SESSIONS.search.name })).toBeVisible();

  // Slot 1's hold released, from its own slot.
  await slot1.getByRole('button', { name: 'Release', exact: true }).click();
  const ask = slot1.getByRole('group', { name: 'Release this hold?' });
  await expect(ask).toContainText('The next session waiting gets the slot.');
  await ask.getByRole('button', { name: 'Release', exact: true }).click();
  await expect(
    page.getByText(`Released ${SESSIONS.cart.name}’s hold`, { exact: true }),
  ).toBeVisible();
  // One hold, one slot: the panel reads as a single slot again.
  await expect(
    panel
      .getByRole('region', { name: 'Holds it' })
      .getByRole('link', { name: SESSIONS.search.name }),
  ).toBeVisible();

  // Back to automatic: one slot on the machine the e2e server stands for.
  await count.click();
  await page.getByRole('option', { name: 'Automatic (1)' }).click();
  await expect(page.getByText('Heavy commands at once: Automatic (1)')).toBeVisible();

  await panel.getByRole('button', { name: 'Release', exact: true }).click();
  await panel
    .getByRole('group', { name: 'Release this hold?' })
    .getByRole('button', { name: 'Release', exact: true })
    .click();
  await expect(panel.getByText('Nobody holds it.')).toBeVisible();
  await expect(panel.getByText(`You released ${SESSIONS.search.name}’s hold`)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('button', { name: /^Heavy slot: Slot free, 1 waiting$/ }),
  ).toBeVisible();
});

/** `vitrine slot ...` as another process runs it (the hook, a terminal), on the e2e store. */
async function slotCommand(page: Page) {
  const { projects } = (await (await page.request.get('/api/projects')).json()) as ProjectsResponse;
  const shop = projects.find((p) => p.name === 'shop')?.roots[0]?.path;
  if (!shop) throw new Error('no folder for shop');
  const root = dirname(dirname(shop));
  return (args: string[]) =>
    promisify(execFile)(
      join(process.cwd(), 'scripts', 'pinned-bun'),
      [join(process.cwd(), 'src', 'cli', 'main.ts'), 'slot', ...args],
      {
        cwd: shop,
        env: {
          PATH: process.env.PATH ?? '',
          ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
          HOME: root,
          VITRINE_HOME: join(root, 'vitrine'),
          CLAUDE_CONFIG_DIR: join(root, 'claude'),
          VITRINE_PROVIDER_SYNC: 'off',
          VITRINE_SLOT_MACHINE: '16,4,6',
        },
      },
    );
}

test('a hold taken and released by another process shows within 2 s, with who holds it', async ({
  page,
}) => {
  const slot = await slotCommand(page);
  // Two slots, both free, and nobody waits: the seed's waiter has its turn and lets go.
  await slot(['release', '--force']);
  await slot(['count', '2']);
  await slot(['acquire', '--no-wait', '--session', SESSIONS.checkout.id]);
  await slot(['release', '--session', SESSIONS.checkout.id]);
  // The plan's limits are asked for once the rest of the page stands, which can be after the slot
  // shows: that first answer is waited for, so it is not taken for one the hold asked for.
  const limits = page.waitForResponse('**/api/usage/limits');
  await page.goto('/sessions');
  // Nobody holds one and nobody waits: the rail has no mark, and its More leads to the panel.
  const mark = page.locator('[data-slot-indicator]');
  await limits;
  await expect(mark).toHaveCount(0);
  await (await moreEntry(page, 'slot')).click();
  await expect(page.getByRole('button', { name: /^Heavy slots: 2 slots free/ })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'At once' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(mark).toHaveCount(0);

  // What the page asks while the hold comes to show: the slot alone. A change of the slot that
  // had the page ask every answer again queued the slot's own behind the board's on a busy server.
  // The slot may be asked twice: the command queues, then takes, and on a slow machine the
  // server's change poll can fall between the two writes.
  const asked: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/api/') && path !== '/api/events' && path !== '/api/calls/now') {
      asked.push(path);
    }
  });
  await slot(['acquire', '--no-wait', '--session', SESSIONS.invoices.id]);
  await expect(
    page.getByRole('button', {
      name: new RegExp(`^Heavy slots: 1 of 2 held: ${SESSIONS.invoices.name} for `),
    }),
  ).toBeVisible({ timeout: 2000 });
  expect(new Set(asked)).toEqual(new Set(['/api/hosted-sessions/slot']));

  await slot(['release', '--session', SESSIONS.invoices.id]);
  await expect(mark).toHaveCount(0, { timeout: 2000 });
  await slot(['count', 'auto']);
});
