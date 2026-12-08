import { describe, expect, test } from 'bun:test';
import type { SkillSource, SkillSummary } from '@shared/types';
import {
  DEFAULT_SKILL_VIEW,
  filterSkills,
  groupSkills,
  hasSkillFilters,
  hintTally,
  kindCounts,
  listingBySource,
  NO_SKILL_FILTERS,
  parseSkillView,
  type SkillView,
  skillViewWord,
  sortSkills,
  sourceChoices,
  stepSkill,
  visibleSkillIds,
} from './skills-list';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 12);

const SOURCES: SkillSource[] = [
  { key: 'plugin:helper@market', kind: 'plugin', name: 'helper', path: '/p/helper' },
  { key: 'project:p2', kind: 'project', name: 'shop', path: '/work/shop' },
  { key: 'personal', kind: 'personal', name: null, path: '/claude/skills' },
  { key: 'project:p1', kind: 'project', name: 'garden', path: '/work/garden' },
  { key: 'managed', kind: 'managed', name: null, path: '/managed/skills' },
];

function skill(id: string, fields: Partial<SkillSummary> = {}): SkillSummary {
  return {
    id,
    name: id,
    invocation: id,
    format: 'skill',
    source: 'personal',
    description: `What ${id} does`,
    whenToUse: null,
    fallback: null,
    listingChars: 20,
    model: true,
    user: true,
    path: `/claude/skills/${id}`,
    target: null,
    vitrine: false,
    changedAt: null,
    bytes: 100,
    uses: 0,
    lastUsedAt: null,
    sessions: 0,
    problems: [],
    ...fields,
  };
}

const SKILLS: SkillSummary[] = [
  skill('review', { uses: 5, lastUsedAt: NOW - DAY, changedAt: NOW - 30 * DAY }),
  skill('deploy', {
    description: 'Ships the shop to production',
    uses: 9,
    lastUsedAt: NOW - 5 * DAY,
    changedAt: NOW - DAY,
    problems: [{ kind: 'duplicate', others: ['x'], wins: true }],
  }),
  skill('explain', {
    invocation: 'helper:explain',
    source: 'plugin:helper@market',
    off: true,
    listingChars: 50,
    uses: 1,
    lastUsedAt: NOW - 2 * DAY,
  }),
  skill('ship', {
    source: 'project:p2',
    listingChars: 30,
    problems: [{ kind: 'unused', lastAt: null }],
  }),
  skill('Water', { source: 'project:p1', description: null, fallback: 'Keeps the beds wet' }),
  skill('policy', {
    source: 'managed',
    off: true,
    listingChars: 0,
    problems: [{ kind: 'noDescription' }, { kind: 'missingFile', path: 'gone.md' }],
  }),
];

const ids = (list: readonly SkillSummary[]) => list.map((s) => s.id);

describe('grouping', () => {
  test('by source, in Claude Code’s order: managed, personal, then projects and plugins by name', () => {
    const groups = groupSkills(sortSkills(SKILLS, 'name'), 'source', SOURCES, []);
    expect(groups.map((g) => [g.key, g.label, ids(g.skills)])).toEqual([
      ['managed', 'Managed', ['policy']],
      ['personal', 'Personal', ['deploy', 'review']],
      ['project:p1', 'garden', ['Water']],
      ['project:p2', 'shop', ['ship']],
      ['plugin:helper@market', 'helper', ['explain']],
    ]);
    expect(groups.map((g) => g.hints)).toEqual([1, 1, 0, 1, 0]);
  });

  test('a folded group keeps its heading and leaves the keys’ path', () => {
    const groups = groupSkills(sortSkills(SKILLS, 'name'), 'source', SOURCES, ['personal']);
    expect(groups.find((g) => g.key === 'personal')?.collapsed).toBe(true);
    expect(visibleSkillIds(groups)).toEqual(['policy', 'Water', 'ship', 'explain']);
  });

  test('one list: a single group that never folds; nothing at all: no group', () => {
    const groups = groupSkills(sortSkills(SKILLS, 'name'), 'none', SOURCES, ['all']);
    expect(groups.map((g) => [g.key, g.collapsed, g.skills.length])).toEqual([['all', false, 6]]);
    expect(groupSkills([], 'none', SOURCES, [])).toEqual([]);
    expect(groupSkills([], 'source', SOURCES, [])).toEqual([]);
  });

  test('the sources offered to filter by, with their counts, empty ones left out', () => {
    expect(sourceChoices(SKILLS.slice(0, 3), SOURCES).map((c) => [c.label, c.count])).toEqual([
      ['Personal', 2],
      ['helper', 1],
    ]);
    expect(kindCounts(SKILLS, SOURCES)).toEqual([
      { kind: 'managed', skills: 1, sources: 1 },
      { kind: 'personal', skills: 2, sources: 1 },
      { kind: 'project', skills: 2, sources: 2 },
      { kind: 'plugin', skills: 1, sources: 1 },
    ]);
  });
});

describe('filtering and searching', () => {
  test('by source, and only those with hints', () => {
    expect(
      ids(filterSkills(SKILLS, { ...NO_SKILL_FILTERS, sources: ['personal', 'managed'] })),
    ).toEqual(['review', 'deploy', 'policy']);
    expect(ids(filterSkills(SKILLS, { ...NO_SKILL_FILTERS, hints: true }))).toEqual([
      'deploy',
      'ship',
      'policy',
    ]);
  });

  test('only those turned off, by their own switch or their plugin’s', () => {
    expect(ids(filterSkills(SKILLS, { ...NO_SKILL_FILTERS, off: true }))).toEqual([
      'explain',
      'policy',
    ]);
    expect(
      ids(filterSkills(SKILLS, { ...NO_SKILL_FILTERS, off: true, sources: ['managed'] })),
    ).toEqual(['policy']);
    expect(hasSkillFilters({ ...NO_SKILL_FILTERS, off: true })).toBe(true);
  });

  test('every word is found in the name, the start command or the description', () => {
    const find = (query: string) => ids(filterSkills(SKILLS, { ...NO_SKILL_FILTERS, query }));
    expect(find('SHIP production')).toEqual(['deploy']);
    expect(find('helper:')).toEqual(['explain']);
    // With no description, the first line Claude reads instead.
    expect(find('beds')).toEqual(['Water']);
    expect(find('ship nothing')).toEqual([]);
  });

  test('the server’s hits in the skills’ text join the ones found here', () => {
    const filters = { ...NO_SKILL_FILTERS, query: 'checklist' };
    expect(ids(filterSkills(SKILLS, filters))).toEqual([]);
    expect(ids(filterSkills(SKILLS, filters, new Set(['review', 'gone'])))).toEqual(['review']);
    // The other filters still hold.
    expect(
      ids(filterSkills(SKILLS, { ...filters, sources: ['managed'] }, new Set(['review']))),
    ).toEqual([]);
  });
});

describe('order', () => {
  test('by name, ignoring case', () => {
    expect(ids(sortSkills(SKILLS, 'name'))).toEqual([
      'deploy',
      'explain',
      'policy',
      'review',
      'ship',
      'Water',
    ]);
  });

  test('last used and most used, the unused last by name; last changed', () => {
    expect(ids(sortSkills(SKILLS, 'used'))).toEqual([
      'review',
      'explain',
      'deploy',
      'policy',
      'ship',
      'Water',
    ]);
    expect(ids(sortSkills(SKILLS, 'uses'))).toEqual([
      'deploy',
      'review',
      'explain',
      'policy',
      'ship',
      'Water',
    ]);
    expect(ids(sortSkills(SKILLS, 'changed')).slice(0, 2)).toEqual(['deploy', 'review']);
  });
});

describe('keys', () => {
  test('j and k move through the open groups, wrapping; from nowhere they start at an end', () => {
    const list = ['a', 'b', 'c'];
    expect(stepSkill(list, 'a', 1)).toBe('b');
    expect(stepSkill(list, 'c', 1)).toBe('a');
    expect(stepSkill(list, 'a', -1)).toBe('c');
    expect(stepSkill(list, null, 1)).toBe('a');
    expect(stepSkill(list, 'gone', -1)).toBe('c');
    expect(stepSkill([], 'a', 1)).toBeNull();
  });
});

describe('the summary', () => {
  test('hints by kind, and the listing every session carries by source, projects aside', () => {
    expect(hintTally(SKILLS)).toEqual({
      skills: 3,
      byKind: { duplicate: 1, unused: 1, noDescription: 1, missingFile: 1 },
    });
    expect(listingBySource(SKILLS, SOURCES)).toEqual([
      { key: 'plugin:helper@market', label: 'helper', chars: 50 },
      { key: 'personal', label: 'Personal', chars: 40 },
    ]);
  });
});

describe('remembering the view', () => {
  test('what was stored comes back; anything unknown falls back to the default', () => {
    const view: SkillView = {
      group: 'none',
      order: 'uses',
      filters: { sources: ['personal'], query: 'deploy', hints: true, off: true },
      collapsed: ['managed'],
    };
    expect(parseSkillView(skillViewWord(view))).toEqual(view);
    expect(parseSkillView(null)).toEqual(DEFAULT_SKILL_VIEW);
    expect(parseSkillView('not json')).toEqual(DEFAULT_SKILL_VIEW);
    expect(
      parseSkillView(JSON.stringify({ group: 'tree', order: 'size', filters: { hints: 'yes' } })),
    ).toEqual(DEFAULT_SKILL_VIEW);
  });
});
