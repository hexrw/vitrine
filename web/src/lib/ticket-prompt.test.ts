import { describe, expect, test } from 'bun:test';
import { TICKET_START_TEMPLATE, ticketStartPrompt } from '@shared/ticket-start';
import {
  promptFollows,
  promptIsTickets,
  promptOnPick,
  promptOpened,
  promptOwn,
  promptRequest,
  promptTyped,
  ticketPrompt,
} from './ticket-prompt';

const on = { ticketStartsWork: true, ticketStartPrompt: TICKET_START_TEMPLATE };
const gift = {
  key: 'PRJ-1',
  title: 'Gift cards',
  url: 'https://example.atlassian.net/browse/PRJ-1',
};
const refund = { key: 'PRJ-2', title: 'Refund rounding', url: null };

describe('the First prompt field with a ticket', () => {
  test('a ticket picked: the field holds its prompt, said by the line under it', () => {
    const made = ticketPrompt(gift, on);
    expect(made).toBe(ticketStartPrompt(gift));
    const field = promptFollows(promptOpened(null), made);
    expect(field).toEqual({ text: made ?? '', edited: false });
    expect(promptIsTickets(field, made)).toBe(true);
    // Not typed: Enter still opens the session already in the ticket's worktree.
    expect(promptOwn(field)).toBe('');
    // The server makes the same prompt from the ticket: no text is sent for it.
    expect(promptRequest(field, gift)).toEqual({ prompt: null, ticket: gift });
  });

  test('no ticket, the switch off or the settings not read: nothing shows', () => {
    expect(ticketPrompt(null, on)).toBeNull();
    expect(ticketPrompt(gift, { ...on, ticketStartsWork: false })).toBeNull();
    expect(ticketPrompt(gift, undefined)).toBeNull();
    const field = promptFollows(promptOpened(null), null);
    expect(field.text).toBe('');
    expect(promptRequest(field, null)).toEqual({ prompt: null });
  });

  test('another ticket replaces it only while unchanged; clearing the ticket removes it', () => {
    let field = promptFollows(promptOpened(null), ticketPrompt(gift, on));
    field = promptFollows(promptOnPick(field), ticketPrompt(refund, on));
    expect(field.text).toBe(ticketStartPrompt(refund) ?? '-');
    field = promptFollows(promptOnPick(field), null);
    expect(field).toEqual({ text: '', edited: false });
    // Changed by the person: it stays through another ticket and none.
    let own = promptTyped(`${ticketPrompt(gift, on)} Start with the tests.`);
    own = promptFollows(promptOnPick(own), ticketPrompt(refund, on));
    expect(own.text).toEndWith('Start with the tests.');
    expect(promptFollows(own, null)).toBe(own);
    expect(promptIsTickets(own, ticketPrompt(refund, on))).toBe(false);
    expect(promptRequest(own, refund).prompt).toBe(own.text);
  });

  test('cleared by hand: none is sent and the session waits; another ticket fills it again', () => {
    const cleared = promptTyped('');
    expect(promptFollows(cleared, ticketPrompt(gift, on))).toBe(cleared);
    expect(promptRequest(cleared, gift)).toEqual({ prompt: null, ticket: gift, startWork: false });
    expect(promptFollows(promptOnPick(cleared), ticketPrompt(refund, on)).text).toBe(
      ticketStartPrompt(refund) ?? '-',
    );
  });

  test('a typed prompt, a recent one or the helper’s wins, sent as typed', () => {
    const typed = promptTyped('  look at the cart \n');
    expect(promptRequest(typed, null)).toEqual({ prompt: 'look at the cart' });
    expect(promptRequest(typed, gift)).toEqual({ prompt: 'look at the cart', ticket: gift });
    expect(promptOwn(typed)).toBe('  look at the cart \n');
    const helper = promptOpened('Fix the rounding of refunds.');
    expect(promptFollows(helper, ticketPrompt(gift, on))).toBe(helper);
    // A ticket without a title or link: null sent, so the server fills nothing the field lacked.
    expect(promptRequest(promptOpened(null), { key: 'PRJ-3' })).toEqual({
      prompt: null,
      ticket: { key: 'PRJ-3', title: null, url: null },
    });
  });
});
