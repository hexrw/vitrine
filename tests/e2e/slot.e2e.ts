// The heavy slot on the Sessions page against the seeded store (seed.ts): two slots, the cart's
// session holding slot 1, the search's slot 2, the checkout's waiting. The bar says how many are
// held; the panel lists each slot and the queue; the owner lowers the count (nobody is stopped),
// releases one hold from its slot, asked once more first, puts the count back to automatic and
// releases the other.
import { expect, test } from '@playwright/test';
import { SESSIONS } from './fixture.ts';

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
