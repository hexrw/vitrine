import { describe, expect, test } from 'bun:test';
import { outsideQueue, queueView, withoutWithdrawn } from './chat-queue';
import type { SentPrompt } from './conversation';

const first = { uuid: 'u1', text: 'Then run the tests' };
const second = { uuid: 'u2', text: 'And write the notes' };
const sent = (id: number, text: string, state: SentPrompt['state'] = 'sent'): SentPrompt => ({
  id,
  text,
  at: id,
  queued: true,
  state,
});

describe('the messages that wait, above the box', () => {
  test('none for a session in a terminal, or with nothing waiting', () => {
    expect(queueView(undefined)).toBeNull();
    expect(queueView(null)).toBeNull();
    expect(queueView({})).toBeNull();
    expect(queueView({ queuedCount: 0 })).toBeNull();
    expect(queueView({ queued: [], queuedCount: 0 })).toBeNull();
  });

  test('listed: one row each, the next one first', () => {
    expect(queueView({ queued: [first, second], queuedCount: 2 })).toEqual({
      kind: 'rows',
      rows: [
        { message: first, asking: false, refused: null },
        { message: second, asking: false, refused: null },
      ],
    });
  });

  test('only counted: how many, in words', () => {
    expect(queueView({ queuedCount: 1 })).toEqual({
      kind: 'count',
      words: '1 message waits its turn',
    });
    expect(queueView({ queuedCount: 3 })).toEqual({
      kind: 'count',
      words: '3 messages wait their turn',
    });
  });

  test('Withdraw: asked, taken back at once, or refused with the server’s words', () => {
    const queued = [first, second];
    expect(queueView({ queued }, { u1: { state: 'asking' } })).toMatchObject({
      rows: [{ asking: true, refused: null }, { asking: false }],
    });
    expect(queueView({ queued }, { u1: { state: 'withdrawn' } })).toMatchObject({
      rows: [{ message: second }],
    });
    expect(queueView({ queued: [first] }, { u1: { state: 'withdrawn' } })).toBeNull();
    const why = 'Claude has read it already.';
    expect(queueView({ queued }, { u1: { state: 'refused', why } })).toMatchObject({
      rows: [{ message: first, asking: false, refused: why }, { refused: null }],
    });
    // Read meanwhile: the state no longer lists it, and its words go with it.
    expect(queueView({ queued: [second] }, { u1: { state: 'refused', why } })).toMatchObject({
      rows: [{ message: second, refused: null }],
    });
  });
});

describe('a prompt sent from here shows once', () => {
  test('in its row above the box, not in the conversation too', () => {
    const list = [sent(1, 'Fix the header'), sent(2, 'Then run  the tests ')];
    const view = queueView({ queued: [first] });
    expect(outsideQueue(list, view).map((s) => s.id)).toEqual([1]);
    expect(outsideQueue(list, null)).toEqual(list);
    expect(outsideQueue(list, queueView({ queuedCount: 1 }))).toEqual(list);
  });

  test('one row stands for one prompt, and never for one that failed', () => {
    const view = queueView({ queued: [first] });
    expect(outsideQueue([sent(1, first.text), sent(2, first.text)], view)).toHaveLength(1);
    expect(outsideQueue([sent(1, first.text, 'failed')], view)).toHaveLength(1);
  });

  test('one with images waits by the words that went with them', () => {
    const list = [{ ...sent(1, `${first.text} @/x/shot.png`), says: first.text }];
    expect(outsideQueue(list, queueView({ queued: [first] }))).toEqual([]);
    expect(withoutWithdrawn(list, first.text)).toEqual([]);
  });

  test('taken back: the newest with its words goes', () => {
    const list = [sent(1, first.text), sent(2, second.text), sent(3, first.text)];
    expect(withoutWithdrawn(list, first.text).map((s) => s.id)).toEqual([1, 2]);
    expect(withoutWithdrawn(list, 'Something else')).toEqual(list);
    const failed = [sent(1, first.text, 'failed')];
    expect(withoutWithdrawn(failed, first.text)).toEqual(failed);
  });
});
