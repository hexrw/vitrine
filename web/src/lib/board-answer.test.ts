import { describe, expect, test } from 'bun:test';
import type { BoardEntry } from './board';
import { answerOnCard } from './board-answer';

/** A card as the answer reads it; only what it looks at is filled in. */
const card = (over: Record<string, unknown> = {}): BoardEntry =>
  ({
    kind: 'session',
    key: 's:c1',
    status: 'idle',
    openQuestions: 0,
    needs: null,
    session: { id: 'c1', status: 'idle', openQuestions: 0 },
    ...over,
  }) as unknown as BoardEntry;

describe('which session a card’s Answer answers', () => {
  test('a session with an open question it recorded, or a question dialog open', () => {
    expect(answerOnCard(card({ openQuestions: 1 }))).toBe('c1');
    expect(
      answerOnCard(
        card({ status: 'waiting', needs: { kind: 'question', text: 'Which?', since: null } }),
      ),
    ).toBe('c1');
  });

  test('nothing to answer here: none open, or a permission or a plan, which its terminal takes', () => {
    expect(answerOnCard(card())).toBeNull();
    for (const kind of ['permission', 'plan', 'input', 'dialog'] as const) {
      expect(
        answerOnCard(card({ status: 'waiting', needs: { kind, text: 'x', since: null } })),
      ).toBeNull();
    }
  });

  test('a ticket: the session of it that asks', () => {
    const ticket = card({
      kind: 'ticket',
      key: 't:PRJ-1',
      openQuestions: 1,
      sessions: [
        { id: 'a', status: 'idle', openQuestions: 0 },
        { id: 'b', status: 'idle', openQuestions: 1 },
      ],
    });
    expect(answerOnCard(ticket)).toBe('b');
  });
});
