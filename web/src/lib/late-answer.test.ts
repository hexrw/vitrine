import { describe, expect, test } from 'bun:test';
import type { QuestionRecord } from '@shared/types';
import { answerPlan } from './answers';
import { ANSWER, LATE } from './glossary-todo';
import { ownNotes, standing, wentOnWords } from './late-answer';

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;
const q = (over: Partial<QuestionRecord> = {}) =>
  ({ createdAt: NOW - 6 * HOUR, ...over }) as QuestionRecord;
const note = (text: string) => ({ text, at: NOW - HOUR });

describe('how a question stands before it is answered', () => {
  test('nothing while an answer comes in time, by the owner’s own minutes', () => {
    const fresh = q({ createdAt: NOW - 10 * 60_000 });
    expect(standing(fresh, null, NOW)).toBeNull();
    expect(standing(fresh, null, NOW, 5)).toStartWith('Asked ');
  });

  test('when it was asked, what the session went on with, its compactions, what it gets', () => {
    const all = q({
      wentOn: note('Kept it\nunder the items.'),
      compactions: 2,
      remember: note('x'),
    });
    expect(standing(all, null, NOW)).toEndWith(
      'ago; the session went on with: Kept it under the items; it was compacted twice since and gets your answer with its own notes.',
    );
    expect(standing(q({ compactions: 1 }), null, NOW)).toEndWith(
      'ago; the session was compacted once since and gets your answer with the whole question and what it did since.',
    );
    expect(standing(q({ remember: note('x') }), null, NOW)).toEndWith(
      'ago; the session gets your answer with its own notes.',
    );
  });

  test('a session whose folder is gone is promised nothing, and its answer is kept on the card', () => {
    const gone = { hostedId: 'h', hostedState: 'sleeping', gone: 'folder' } as const;
    expect(standing(q({ compactions: 1, remember: note('x') }), gone, NOW)).not.toContain('gets');
    const plan = answerPlan(gone, NOW);
    expect(plan.buttons.map((b) => [b.via, b.label])).toEqual([['next', ANSWER.keep]]);
    expect(plan.note).toBe(ANSWER.lost);
  });

  test('a long account is cut in the line and whole in the fold', () => {
    const long = q({ wentOn: note('w'.repeat(900)), remember: note('Branch a') });
    expect(wentOnWords(long)).toHaveLength(240);
    expect(ownNotes(long).map((n) => [n.label, n.text.length])).toEqual([
      [null, 8],
      [LATE.row, 900],
    ]);
    expect(ownNotes(q())).toEqual([]);
  });
});
