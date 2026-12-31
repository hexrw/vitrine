// Changing an answer the owner gave (docs/questions.md, "Changing an answer"), once per place: the
// list on a session's page, the answered card in its chat, To do's Closed view, and a session's
// page at 390 px. The seeded cart session is not one Vitrine runs, so a changed answer waits for
// its next prompt; each test withdraws its own, and the answer before it stands again.
import { expect, type Locator, type Page, test } from '@playwright/test';
import type { GivenAnswersResponse, RecordResponse } from '../../src/shared/types.ts';
import { SESSIONS } from './fixture.ts';
import { hostedHeaders } from './hosted.ts';
import { resetState } from './reset.ts';
import { openTodo } from './todo-frame.ts';

test.beforeAll(resetState);

/** The question of Claude Code's own card in the seeded transcript, answered "Keep it". */
const ASKED = 'Keep the old cart endpoint for one release?';
const SEND = /^Send with the next prompt/;

const given = async (page: Page) => {
  const res = await page.request.get(
    `/api/hosted-sessions/answers/given?session=${SESSIONS.cart.id}`,
    { headers: await hostedHeaders(page) },
  );
  return ((await res.json()) as GivenAnswersResponse).items;
};

/** Withdraws every changed answer that waits: the one before it stands again. */
test.afterEach(async ({ page }) => {
  const headers = await hostedHeaders(page);
  for (const { id, question } of await given(page)) {
    if (question.change && question.delivery?.state === 'waiting') {
      await page.request.delete(`/api/hosted-sessions/answers/${id}`, { headers });
    }
  }
});

const block = (page: Page): Locator => page.locator('[data-session-answered]');

async function openList(page: Page): Promise<Locator> {
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await block(page)
    .getByRole('button', { name: /^You answered/ })
    .click();
  // The session's record holds the same question; this is Claude Code's own card.
  return block(page)
    .locator('li[data-given]')
    .filter({ hasText: ASKED })
    .filter({ hasText: 'Question card' });
}

/** The form holds the answer that stands and sends no answer twice; then another one is given. */
async function change(place: Locator, before: string, after: string, why: string): Promise<void> {
  await place.getByRole('button', { name: /^Change answer/ }).click();
  const field = place.getByRole('textbox', { name: /^Your answer/ });
  await expect(field).toHaveValue(before);
  await expect(place.getByRole('button', { name: SEND })).toBeDisabled();
  await field.fill(after);
  await place.getByLabel('Why (optional)').fill(why);
  await place.getByRole('button', { name: SEND }).click();
}

test('on the session’s page: the list, the question’s form, both answers kept', async ({
  page,
}) => {
  const row = await openList(page);
  await expect(row).toContainText('Keep it');
  await change(row, 'Keep it', 'Drop it now', 'Nobody calls it any more');
  await expect(row).toContainText('Changed');
  await expect(row).toContainText('Before: Keep it');
  await expect(row).toContainText('Nobody calls it any more');
  await expect(page.locator('[data-waiting-answers]')).toContainText('Drop it now');
  const [one] = (await given(page)).filter((g) => g.kind === 'dialog');
  expect(one?.question).toMatchObject({ answer: 'Drop it now', earlier: [{ answer: 'Keep it' }] });
});

test('in the chat: Change answer under the answered card', async ({ page }) => {
  await page.goto(`/s/${SESSIONS.cart.id}`);
  await page
    .getByRole('tablist', { name: 'On this page' })
    .getByRole('tab', { name: /^Conversation/ })
    .click();
  // A session Vitrine does not run: its conversation is read once it is asked for.
  const chat = page.getByRole('region', { name: 'Conversation' });
  await chat.getByRole('button', { name: 'Show' }).click();
  const card = chat.locator('[data-chat-call][data-tool="question"]').first();
  const button = card.getByRole('button', { name: `Change answer: ${ASKED}` });
  // The chat follows its end until it has heard that it was scrolled, and a scroll by script is
  // heard a frame late: Jump to the end is the sign that the card stays where it is.
  await expect(async () => {
    await button.scrollIntoViewIfNeeded();
    await expect(chat.getByRole('button', { name: 'Jump to the end' })).toBeVisible({
      timeout: 500,
    });
    await expect(button).toBeInViewport({ timeout: 500 });
  }).toPass();
  // What says that it opens stays in place in a chat that follows its end.
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  const form = card.locator('[data-change-answer]');
  await form.getByRole('button', { name: 'Drop it now' }).click();
  await form.getByRole('button', { name: SEND }).click();
  await expect(card.getByText('Changed: Drop it now')).toBeVisible();
});

test('on To do’s Closed view: the detail has it, and the line’s menu', async ({ page }) => {
  const headers = await hostedHeaders(page);
  const made = await page.request.post(`/api/sessions/${SESSIONS.cart.id}/records`, {
    data: { kind: 'question', text: 'Which port should the cart use?' },
  });
  const { record } = (await made.json()) as RecordResponse;
  // Answered in the chat, so the session knows it.
  await page.request.patch(`/api/records/${record.id}`, {
    data: { state: 'answered', answer: '8080' },
  });
  await page.goto('/todo?view=closed');
  const detail = await openTodo(page, 'Which port should the cart use?');
  await change(detail, '8080', '9090', 'The proxy has 8080');
  await expect(detail).toContainText('Before: 8080');
  await expect(detail).toContainText('The session has not heard this answer yet');
  await page.request.delete(`/api/hosted-sessions/answers/${record.id}`, { headers });
  // Withdrawn elsewhere: an open page asks for the list again at most every 10 s.
  await page.reload();
  await openTodo(page, 'Which port should the cart use?');
  await expect(detail.getByRole('button', { name: /^Change answer/ })).toBeVisible();
  await page
    .locator('li[data-todo]')
    .filter({ hasText: 'Which port should the cart use?' })
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Change answer' }).click();
  await expect(detail.locator('[data-change-answer]')).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the list and the form fit the width', async ({ page }) => {
    const row = await openList(page);
    await row.getByRole('button', { name: /^Change answer/ }).click();
    await expect(row.getByRole('textbox', { name: /^Your answer/ })).toHaveValue('Keep it');
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(wide).toBe(false);
  });
});
