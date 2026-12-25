import { describe, expect, test } from 'bun:test';
import type { SessionSender, SessionSendRecord } from '@shared/types';
import { interleave } from './self-compact';
import { senderLine, sentEntries } from './session-sends';

const cart: SessionSender = { by: 'session', sessionId: 's-cart', title: 'Fix the cart' };
const self: SessionSender = { by: 'self', sessionId: 's-docs', title: 'Write the docs' };
const nobody: SessionSender = { by: 'session', sessionId: null, title: null };

const sent = (
  id: string,
  at: number,
  part: Partial<SessionSendRecord> = {},
): SessionSendRecord => ({ id, at, via: 'prompt', from: cart, keys: null, ...part });

describe('the line above a prompt a session sent', () => {
  test('names the session and its page', () => {
    expect(senderLine(cart)).toEqual({
      words: 'Sent by the session',
      title: 'Fix the cart',
      page: 's-cart',
    });
  });

  test('one that is gone keeps its title without a page; one never known has neither', () => {
    expect(senderLine({ ...cart, sessionId: null })).toEqual({
      words: 'Sent by the session',
      title: 'Fix the cart',
      page: null,
    });
    expect(senderLine(nobody)).toEqual({
      words: 'Sent by another session',
      title: null,
      page: null,
    });
  });

  test('the session itself is said without a name', () => {
    expect(senderLine(self)).toEqual({
      words: 'Sent by this session itself',
      title: null,
      page: null,
    });
  });
});

describe('the sends in the Activity', () => {
  test('keys by their names, a typed character only counted, with the way to the sender', () => {
    const entries = sentEntries([
      sent('c', 30, { via: 'keys', keys: ['Enter', 'Escape'] }),
      sent('b', 20, { via: 'keys', keys: ['', '', 'Enter'] }),
      sent('a', 10),
    ]);
    expect(entries.map((e) => [e.kind, e.title, e.detail, e.sender])).toEqual([
      ['sent', '“Fix the cart” pressed Enter, Escape', 'by a command', 's-cart'],
      ['sent', '“Fix the cart” pressed 2 character keys, Enter', 'by a command', 's-cart'],
      ['sent', '“Fix the cart” sent a prompt', 'by a command', 's-cart'],
    ]);
    const rows = interleave([{ at: 15 }], (n) => n.at, entries);
    expect(rows.map((r) => (r.entry ? r.entry.at : r.node?.at))).toEqual([30, 20, 15, 10]);
  });

  test('a session started, with a prompt and without, an answer, the session itself, a sender nobody knows', () => {
    const entries = sentEntries([
      sent('a', 4, { via: 'new' }),
      sent('s', 4, { via: 'start' }),
      sent('b', 3, { via: 'answer' }),
      sent('c', 2, { from: self }),
      sent('d', 1, { from: nobody }),
    ]);
    expect(entries.map((e) => [e.title, e.sender])).toEqual([
      ['“Fix the cart” started it with a prompt', 's-cart'],
      ['“Fix the cart” started it', 's-cart'],
      ['“Fix the cart” sent an answer to its question', 's-cart'],
      ['This session itself sent a prompt', null],
      ['Another session sent a prompt', null],
    ]);
  });

  test('a session that stopped it, and one that archived it', () => {
    const entries = sentEntries([
      sent('b', 2, { via: 'archive' }),
      sent('a', 1, { via: 'stop', from: nobody }),
    ]);
    expect(entries.map((e) => [e.title, e.detail, e.sender])).toEqual([
      ['“Fix the cart” archived it', 'by a command', 's-cart'],
      ['Another session stopped it', 'by a command', null],
    ]);
  });

  test('a session that renamed it, woke it and brought it back', () => {
    const titles = sentEntries([
      sent('a', 1, { via: 'rename' }),
      sent('b', 2, { via: 'wake' }),
      sent('c', 3, { via: 'unarchive' }),
    ]).map((e) => e.title);
    expect(titles).toEqual([
      '“Fix the cart” renamed it',
      '“Fix the cart” woke it',
      '“Fix the cart” brought it back',
    ]);
  });

  test('an older server sends none', () => {
    expect(sentEntries(undefined)).toEqual([]);
  });
});
