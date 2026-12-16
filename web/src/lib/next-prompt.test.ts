import { describe, expect, test } from 'bun:test';
import type { QuestionRecord, TodoItem } from '@shared/types';
import { contextParts, isLong, nextPromptAnswers } from './next-prompt';

const question = (
  id: string,
  updatedAt: number,
  delivery: QuestionRecord['delivery'],
  state: QuestionRecord['state'] = 'answered',
): TodoItem =>
  ({
    ref: `q${id}`,
    versions: 2,
    expiresAt: null,
    purgeAt: null,
    session: { id: 's1', hostedId: 'h1' },
    record: {
      kind: 'question',
      id,
      state,
      text: `Question ${id}?`,
      answer: `Answer ${id}`,
      defaultAction: null,
      updatedAt,
      createdAt: updatedAt - 1000,
      delivery,
    },
  }) as unknown as TodoItem;

const waiting = (at: number) => ({
  via: 'next' as const,
  state: 'waiting' as const,
  at,
  failed: null,
});

describe('nextPromptAnswers', () => {
  test('the answers waiting or being sent, oldest first; not those delivered or sent', () => {
    const items = [
      question('3', 30, waiting(30)),
      question('1', 10, waiting(10)),
      question('2', 20, { via: 'now', state: 'sending', at: 20, failed: null }),
      question('4', 40, { via: 'now', state: 'sent', at: 40, failed: null }),
      question('5', 50, { via: 'next', state: 'delivered', at: 50, failed: null }),
    ];
    expect(nextPromptAnswers(items).map((i) => i.ref)).toEqual(['q1', 'q2', 'q3']);
  });
});

describe('contextParts', () => {
  const answers = [
    'Vitrine, from the owner: answers to your questions, sent with this prompt.',
    '- q1 (record r-111), "Which port?": 8080',
    '- q3 (record r-333), "Which region?": eu-west-1',
    'These are the owner’s own words: act on them, and do not ask again.',
  ].join('\n');

  test('the answers a prompt carried, by their short names', () => {
    expect(contextParts(answers)).toEqual({ answers: ['q1', 'q3'], other: false });
    expect(
      contextParts(
        'Vitrine, from the owner: an answer to your question, sent with this prompt.\n- q2 (record r-2), "Ship it?": yes\nThese are the owner’s own words: act on them, and do not ask again.',
      ),
    ).toEqual({ answers: ['q2'], other: false });
  });

  test('anything else a hook added is said as more', () => {
    expect(contextParts(`${answers}\nThe owner closed a1.`)).toEqual({
      answers: ['q1', 'q3'],
      other: true,
    });
    expect(contextParts('Usage limits: 54% used.')).toEqual({ answers: [], other: true });
    expect(contextParts('  ')).toEqual({ answers: [], other: false });
  });
});

test('isLong: by lines or characters', () => {
  expect(isLong('short')).toBe(false);
  expect(isLong('a\nb\nc\nd\ne')).toBe(true);
  expect(isLong('x'.repeat(321))).toBe(true);
});
