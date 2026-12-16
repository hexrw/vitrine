import { describe, expect, test } from 'bun:test';
import type { ProjectSection, SessionSection } from '@shared/types';
import {
  changed,
  costLine,
  draftOf,
  draftProblems,
  inputOf,
  movedOrder,
  owed,
  patchOf,
  sectionLine,
  stateLine,
} from './project-sections';

const plan: ProjectSection = {
  id: 's1',
  projectId: 'p1',
  title: 'Verification notes',
  instructions: 'A video of the change and the steps.',
  version: 'v1',
  file: 'projects/shop/sections/verification-notes.md',
  enabled: true,
  position: 1,
  createdAt: 1,
  updatedAt: 1,
  removedAt: null,
  expected: 'done',
  summaryRequired: true,
  summaryMin: 200,
  summaryMax: 500,
  itemRequired: true,
};

describe('the editor’s draft', () => {
  test('a new section starts empty, always expected, asking for nothing', () => {
    expect(draftOf(null)).toEqual({
      title: '',
      instructions: '',
      expected: 'always',
      summaryRequired: false,
      summaryMin: '',
      summaryMax: '',
      itemRequired: false,
      enabled: true,
    });
  });

  test('what keeps it from saving: no title, a twin, long instructions, a length that is no number or upside down', () => {
    const draft = draftOf(null);
    expect(draftProblems(draft, [])).toEqual({ title: 'a section needs a title' });
    expect(draftProblems({ ...draft, title: 'release notes' }, ['Release notes']).title).toBe(
      'the project already has a section of that title',
    );
    expect(draftProblems({ ...draft, title: 'X', instructions: 'x'.repeat(3_499) }, [])).toEqual(
      {},
    );
    expect(draftProblems({ ...draft, title: 'X', instructions: 'x'.repeat(6_000) }, [])).toEqual(
      {},
    );
    expect(
      draftProblems({ ...draft, title: 'X', instructions: 'x'.repeat(6_001) }, []).instructions,
    ).toBe('instructions take at most 6,000 characters (these have 6,001)');
    const asked = { ...draft, title: 'X', summaryRequired: true };
    expect(draftProblems({ ...draft, title: 'X', summaryMin: 'ten' }, [])).toEqual({});
    expect(draftProblems({ ...asked, summaryMin: 'ten' }, []).length).toBe(
      'a length is a whole number of characters, or empty',
    );
    expect(draftProblems({ ...asked, summaryMin: '500', summaryMax: '200' }, [])).toEqual({
      length: "a summary's shortest length is above its longest",
    });
    expect(draftProblems({ ...asked, summaryMin: '200', summaryMax: '500' }, [])).toEqual({});
  });

  test('adding sends every field; saving sends what changed, instructions with the version read', () => {
    const draft = { ...draftOf(null), title: ' Release notes ', instructions: 'Two lines.' };
    expect(inputOf(draft)).toEqual({
      title: 'Release notes',
      instructions: 'Two lines.',
      enabled: true,
      expected: 'always',
      summaryRequired: false,
      summaryMin: null,
      summaryMax: null,
      itemRequired: false,
    });
    const from = draftOf(plan);
    expect(patchOf(from, plan)).toEqual({});
    expect(changed(from, draftOf(plan))).toBe(false);
    const edited = { ...from, instructions: 'More.', summaryMax: '', enabled: false };
    expect(changed(edited, from)).toBe(true);
    expect(patchOf(edited, plan)).toEqual({
      instructions: 'More.',
      base: 'v1',
      enabled: false,
      summaryMax: null,
    });
  });
});

describe('the list and the page', () => {
  test('the line under a title says when and what', () => {
    expect(sectionLine(plan)).toBe(
      'Expected once the work is done · a summary of 200 to 500 characters and at least one item',
    );
    expect(
      sectionLine({ ...plan, expected: 'always', summaryRequired: false, itemRequired: false }),
    ).toBe('Expected of every session');
  });

  test('moving up and down, not past either end', () => {
    expect(movedOrder(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(movedOrder(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(movedOrder(['a', 'b'], 'a', -1)).toBeNull();
    expect(movedOrder(['a', 'b'], 'b', 1)).toBeNull();
  });

  test('a session’s state in one line, and whether it still owes it', () => {
    const base: SessionSection = {
      ...plan,
      removed: false,
      expectedNow: true,
      state: 'empty',
      missing: ['summary', 'item'],
      summary: null,
      steps: [],
      na: null,
      itemIds: [],
      filledBy: null,
      filledAt: null,
    };
    expect(stateLine(base)).toBe('Empty');
    expect(owed(base)).toBe(true);
    expect(stateLine({ ...base, expectedNow: false })).toBe(
      'Empty · expected once the work is done',
    );
    expect(owed({ ...base, expectedNow: false })).toBe(false);
    expect(stateLine({ ...base, state: 'incomplete', missing: ['summary'] })).toBe(
      'Missing a summary',
    );
    expect(stateLine({ ...base, state: 'na', na: 'Docs only.' })).toBe(
      'Does not apply: Docs only.',
    );
    expect(owed({ ...base, state: 'na', na: 'Docs only.' })).toBe(false);
    expect(stateLine({ ...base, state: 'filled', missing: [] })).toBe('Filled');
  });
});

describe('the editor’s count line', () => {
  test('what the instructions cost each session, in tokens to the nearest 50; long past 2,000 characters', () => {
    expect(costLine(0)).toBeNull();
    expect(costLine(60)).toBe(
      "under 50 tokens, told to each of this project's sessions at its start and after each compaction",
    );
    expect(costLine(1_200)).toBe(
      "about 300 tokens, told to each of this project's sessions at its start and after each compaction",
    );
    expect(costLine(2_000)).not.toContain('long');
    expect(costLine(3_499)).toBe(
      "about 850 tokens, told to each of this project's sessions at its start and after each " +
        "compaction; a long section: sessions are told at most 7,000 characters of this project's " +
        'sections in all, a later one cut past that',
    );
    expect(costLine(6_000)).toContain('about 1,500 tokens');
  });
});
