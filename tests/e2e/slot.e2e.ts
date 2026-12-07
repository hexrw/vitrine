// The heavy slot on the Sessions page against the seeded store (seed.ts): the cart's session
// holds it and the checkout's waits. The bar says who holds it; its panel lists the queue, and
// the owner releases the hold from there, asked once more first.
import { expect, test } from '@playwright/test';
import { SESSIONS } from './fixture.ts';

test('the heavy slot: who holds it, who waits, released from the page', async ({ page }) => {
  await page.goto('/sessions');
  const indicator = page.getByRole('button', {
    name: `Heavy slot: Held by ${SESSIONS.cart.name}`,
    exact: false,
  });
  await expect(indicator).toBeVisible();
  await indicator.click();
  const panel = page.locator('[data-slot-panel]');
  await expect(panel.getByRole('link', { name: SESSIONS.cart.name })).toBeVisible();
  await expect(
    panel
      .getByRole('region', { name: 'Waiting' })
      .getByRole('link', { name: SESSIONS.checkout.name }),
  ).toBeVisible();

  await panel.getByRole('button', { name: 'Release', exact: true }).click();
  const ask = panel.getByRole('group', { name: 'Release this hold?' });
  await expect(ask).toContainText('The next session waiting gets the slot.');
  await ask.getByRole('button', { name: 'Release', exact: true }).click();

  await expect(page.getByText(`Released ${SESSIONS.cart.name}’s hold`)).toBeVisible();
  await expect(panel.getByText('Nobody holds it.')).toBeVisible();
  await expect(panel.getByText(`You released ${SESSIONS.cart.name}’s hold`)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('button', { name: /^Heavy slot: Slot free, 1 waiting$/ }),
  ).toBeVisible();
});
