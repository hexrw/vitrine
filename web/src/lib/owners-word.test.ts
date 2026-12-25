import { describe, expect, test } from 'bun:test';
import { checkStateWords, humanActionWords, onlyRecorded } from './owners-word';

describe('the owner’s word, and the session’s record of it', () => {
  test('a check: theirs once said on the page, else what the session recorded', () => {
    expect(onlyRecorded({ category: 'checked', createdBy: 'agent' })).toBe(true);
    expect(onlyRecorded({ category: 'checked', createdBy: 'owner' })).toBe(false);
    expect(humanActionWords({ category: 'checked', createdBy: 'agent' })).toBe(
      'The session recorded that you checked it',
    );
    expect(humanActionWords({ category: 'checked', createdBy: 'owner' })).toBe(
      'Checked it yourself',
    );
  });

  test('what else they did keeps its words', () => {
    expect(onlyRecorded({ category: 'approved', createdBy: 'agent' })).toBe(false);
    expect(humanActionWords({ category: 'approved', createdBy: 'agent' })).toBe('Approved');
  });

  test('the card: the same, and an older server says nothing of who', () => {
    expect(checkStateWords({ state: 'checked', recorded: true })).toBe(
      'Recorded as checked by you',
    );
    expect(checkStateWords({ state: 'checked' })).toBe('Checked by you');
    expect(checkStateWords({ state: 'verified' })).toBe('Verified');
  });
});
