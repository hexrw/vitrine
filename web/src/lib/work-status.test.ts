import { describe, expect, test } from 'bun:test';
import type { CiState, PullRequestState, ReviewState, StateCategory } from '@shared/types';
import {
  linkStrength,
  NO_TITLE,
  pullRequestChips,
  pullRequestLabel,
  pullRequestSentence,
  type StatusChip,
  syncProblem,
  titleOf,
  workItemChips,
  workItemSentence,
  worstChip,
} from './work-status';

const pr = (
  state: PullRequestState | null,
  ciState: CiState | null = null,
  reviewState: ReviewState | null = null,
) => ({ state, ciState, reviewState });

const labels = (chips: StatusChip[]) => chips.map((c) => c.label);
const tones = (chips: StatusChip[]) => chips.map((c) => c.tone);

describe('pullRequestChips', () => {
  test('says nothing before the provider sync has read the pull request', () => {
    expect(pullRequestChips(pr(null))).toEqual([]);
  });

  test('tones each state by where it stands', () => {
    const states: PullRequestState[] = ['open', 'draft', 'merged', 'closed'];
    expect(states.map((s) => pullRequestChips(pr(s))[0])).toEqual([
      { key: 'state', label: 'Open', tone: 'accent' },
      { key: 'state', label: 'Draft', tone: 'neutral' },
      { key: 'state', label: 'Merged', tone: 'done' },
      { key: 'state', label: 'Closed', tone: 'neutral' },
    ]);
  });

  test('adds CI and review in that order', () => {
    const chips = pullRequestChips(pr('open', 'failed', 'approved'));
    expect(labels(chips)).toEqual(['Open', 'CI failed', 'Approved']);
    expect(tones(chips)).toEqual(['accent', 'bad', 'good']);
  });

  test('one chip alone: how it ended, else what wants the owner first', () => {
    const one = (...of: Parameters<typeof pr>) => labels(worstChip(pr(...of)));
    expect(one('open', 'failed', 'approved')).toEqual(['CI failed']);
    expect(one('open', 'passed', 'changes_requested')).toEqual(['Changes requested']);
    expect(one('open', 'passed', 'review_required')).toEqual(['Review needed']);
    expect(one('open', 'passed', 'approved')).toEqual(['Open']);
    expect(one('merged', 'failed', 'approved')).toEqual(['Merged']);
    expect(one('closed', 'failed')).toEqual(['Closed']);
    expect(one(null)).toEqual([]);
  });

  test('tones every CI state', () => {
    const ci: CiState[] = ['pending', 'running', 'passed', 'failed', 'canceled'];
    expect(ci.map((c) => pullRequestChips(pr('open', c))[1])).toEqual([
      { key: 'ci', label: 'CI pending', tone: 'neutral' },
      { key: 'ci', label: 'CI running', tone: 'accent' },
      { key: 'ci', label: 'CI passed', tone: 'good' },
      { key: 'ci', label: 'CI failed', tone: 'bad' },
      { key: 'ci', label: 'CI canceled', tone: 'neutral' },
    ]);
  });

  test('tones every review state', () => {
    const reviews: ReviewState[] = ['approved', 'changes_requested', 'review_required'];
    expect(reviews.map((r) => pullRequestChips(pr('open', null, r))[1])).toEqual([
      { key: 'review', label: 'Approved', tone: 'good' },
      { key: 'review', label: 'Changes requested', tone: 'bad' },
      { key: 'review', label: 'Review needed', tone: 'neutral' },
    ]);
  });

  test('drops the review once the pull request is merged or closed', () => {
    expect(labels(pullRequestChips(pr('merged', 'passed', 'review_required')))).toEqual([
      'Merged',
      'CI passed',
    ]);
    expect(labels(pullRequestChips(pr('closed', null, 'changes_requested')))).toEqual(['Closed']);
  });

  test('keeps CI and review when the state is not known yet', () => {
    expect(labels(pullRequestChips(pr(null, 'running', 'approved')))).toEqual([
      'CI running',
      'Approved',
    ]);
  });
});

describe('workItemChips', () => {
  test('shows the tracker’s own word, toned by its category', () => {
    const categories: StateCategory[] = ['todo', 'in_progress', 'done'];
    expect(
      categories.map(
        (c) => workItemChips({ state: 'Some state', stateCategory: c, type: null })[0]?.tone,
      ),
    ).toEqual(['neutral', 'accent', 'good']);
    expect(workItemChips({ state: 'In Review', stateCategory: 'in_progress', type: null })).toEqual(
      [{ key: 'state', label: 'In Review', tone: 'accent' }],
    );
  });

  test('a state without a category is neutral', () => {
    expect(workItemChips({ state: 'opened', stateCategory: null, type: null })).toEqual([
      { key: 'state', label: 'Opened', tone: 'neutral' },
    ]);
  });

  test('adds the type after the state', () => {
    expect(workItemChips({ state: 'Done', stateCategory: 'done', type: 'Bug' })).toEqual([
      { key: 'state', label: 'Done', tone: 'good' },
      { key: 'type', label: 'Bug', tone: 'outline' },
    ]);
  });

  test('starts the tracker’s word with a capital, as every other chip does', () => {
    expect(labels(workItemChips({ state: 'closed', stateCategory: 'done' }))).toEqual(['Closed']);
    expect(labels(workItemChips({ state: 'in progress', stateCategory: 'in_progress' }))).toEqual([
      'In progress',
    ]);
    expect(labels(workItemChips({ state: 'In Review', stateCategory: 'in_progress' }))).toEqual([
      'In Review',
    ]);
  });

  test('says nothing before the sync has read it', () => {
    expect(workItemChips({ state: null, stateCategory: null, type: null })).toEqual([]);
    expect(workItemChips({ state: '  ', stateCategory: null })).toEqual([]);
  });
});

describe('titleOf', () => {
  test('is the title, trimmed, or null when there is none', () => {
    expect(titleOf({ title: '  Fix the cart ' })).toBe('Fix the cart');
    expect(titleOf({ title: null })).toBeNull();
    expect(titleOf({ title: '' })).toBeNull();
    expect(NO_TITLE).toBe('No title yet');
  });
});

describe('syncProblem', () => {
  test('is the last sync error, or null when the last read worked', () => {
    expect(syncProblem({ syncError: 'HTTP 404: Not Found' })).toBe('HTTP 404: Not Found');
    expect(syncProblem({ syncError: null })).toBeNull();
    expect(syncProblem({})).toBeNull();
    expect(syncProblem({ syncError: ' ' })).toBeNull();
  });
});

describe('pullRequestLabel', () => {
  test('numbers a GitHub pull request with # and a GitLab merge request with !', () => {
    expect(pullRequestLabel({ forge: 'github', number: 12 })).toBe('#12');
    expect(pullRequestLabel({ forge: 'gitlab', number: 7 })).toBe('!7');
  });
});

describe('sentences for screen readers and tooltips', () => {
  test('a pull request in words', () => {
    expect(
      pullRequestSentence({
        forge: 'github',
        number: 12,
        state: 'open',
        ciState: 'failed',
        reviewState: null,
      }),
    ).toBe('Pull request #12: Open, CI failed');
    expect(
      pullRequestSentence({
        forge: 'gitlab',
        number: 3,
        state: null,
        ciState: null,
        reviewState: null,
      }),
    ).toBe('Merge request !3');
  });

  test('a work item in words', () => {
    expect(workItemSentence({ key: 'PRJ-12', state: 'In Progress', type: 'Bug' })).toBe(
      'PRJ-12: In Progress, Bug',
    );
    expect(workItemSentence({ key: 'PRJ-12', state: null, type: null })).toBe('PRJ-12');
  });
});

describe('linkStrength', () => {
  test('the session’s own ticket is its main work', () => {
    expect(linkStrength({ main: true, created: false, source: 'transcript' })).toBe('main');
    expect(linkStrength({ main: true, created: false, source: 'session' })).toBe('main');
  });

  test('a key only seen in the transcript is a mention', () => {
    expect(linkStrength({ main: false, created: false, source: 'transcript' })).toBe('mention');
  });

  test('any other link is more than a mention', () => {
    for (const source of ['session', 'item', 'title', 'owner', 'agent', 'provider'] as const) {
      expect(linkStrength({ main: false, created: false, source })).toBe('linked');
    }
    expect(linkStrength({ main: false, created: true, source: 'transcript' })).toBe('linked');
  });
});
