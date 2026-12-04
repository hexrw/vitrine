import { describe, expect, test } from 'bun:test';
import type { ActivityFacts } from '@shared/types';
import { overviewSummary } from './overview';

const facts = (fields: Partial<ActivityFacts>) => ({
  firstPrompt: null,
  recap: null,
  lastMessage: null,
  ...fields,
});

describe('overviewSummary', () => {
  test('the session’s own summary comes first', () => {
    expect(
      overviewSummary('Adds the lightbox', facts({ recap: 'Where it is', firstPrompt: 'Do it' })),
    ).toEqual({ text: 'Adds the lightbox', source: 'session' });
  });

  test('without one: Claude Code’s recap, then the latest report, then the first prompt', () => {
    const all = facts({
      recap: 'Recap here',
      lastMessage: '## Done\n\nThe **report**.',
      firstPrompt: 'Fix the lightbox width',
    });
    expect(overviewSummary(null, all)).toEqual({ text: 'Recap here', source: 'recap' });
    expect(overviewSummary('  ', { ...all, recap: null })).toEqual({
      text: 'Done\n\nThe report.',
      source: 'report',
    });
    expect(overviewSummary(null, { ...all, recap: null, lastMessage: null })).toEqual({
      text: 'Fix the lightbox width',
      source: 'prompt',
    });
  });

  test('nothing to say: null, also while the transcript is not read', () => {
    expect(overviewSummary(null, facts({}))).toBeNull();
    expect(overviewSummary(null, null)).toBeNull();
  });
});
