import { describe, expect, test } from 'bun:test';
import type { SuggestionEntry } from '@shared/types';
import { IMPROVE } from './glossary-improvements';
import {
  canWithdraw,
  detailFields,
  filterChoices,
  improvementMenu,
  improvementRow,
  improvementTabs,
  type Names,
  NO_FILTERS,
  sessionSuggestions,
  shownSuggestions,
  targetWords,
} from './improvements';

const entry = (over: Partial<SuggestionEntry> = {}): SuggestionEntry => ({
  id: 'sg-00000001',
  source: 'session',
  sessionId: 's1',
  projectId: 'p1',
  target: 'project',
  scope: null,
  text: 'Run one test file per command.',
  what: 'Ran the whole folder',
  why: 'Every session runs tests',
  from: ['owner'],
  state: 'new',
  stateAt: 10,
  stateBy: 'session',
  createdAt: 10,
  ...over,
});

const ENTRIES: SuggestionEntry[] = [
  entry({ id: 'sg-a', createdAt: 50 }),
  entry({ id: 'sg-b', target: 'skill', scope: 'review', text: 'Name the file.', createdAt: 40 }),
  entry({ id: 'sg-c', sessionId: 's2', projectId: 'p2', duplicateOf: 'sg-a', createdAt: 30 }),
  entry({ id: 'sg-d', state: 'withdrawn', stateBy: 'owner', createdAt: 20 }),
  entry({
    id: 'sg-e',
    source: 'vitrine',
    sessionId: null,
    target: 'global',
    from: ['repeat'],
    text: 'Keep answers short.',
    createdAt: 60,
  }),
];

const NAMES: Names = {
  sessions: new Map([
    ['s1', 'Fix the cart'],
    ['s2', 'Add a gift message'],
  ]),
  projects: new Map([
    ['p1', 'shop'],
    ['p2', 'docs'],
  ]),
};

describe('the tabs', () => {
  test('one per state that has suggestions, New always, then All; each with its count', () => {
    expect(improvementTabs(ENTRIES, 'new')).toEqual([
      { tab: 'new', label: IMPROVE.state.new, count: 4 },
      { tab: 'withdrawn', label: IMPROVE.state.withdrawn, count: 1 },
      { tab: 'all', label: IMPROVE.all, count: 5 },
    ]);
  });

  test('the tab in view stays even when emptied', () => {
    const tabs = improvementTabs([entry()], 'parked').map((t) => t.tab);
    expect(tabs).toEqual(['new', 'parked', 'all']);
  });
});

describe('the list', () => {
  test('the tab’s suggestions, newest first', () => {
    expect(shownSuggestions(ENTRIES, 'new', NO_FILTERS, NAMES).map((e) => e.id)).toEqual([
      'sg-e',
      'sg-a',
      'sg-b',
      'sg-c',
    ]);
    expect(shownSuggestions(ENTRIES, 'all', NO_FILTERS, NAMES)).toHaveLength(5);
  });

  test('the filters narrow it by target, project, session and source', () => {
    const ids = (f: Partial<typeof NO_FILTERS>) =>
      shownSuggestions(ENTRIES, 'all', { ...NO_FILTERS, ...f }, NAMES).map((e) => e.id);
    expect(ids({ target: 'skill' })).toEqual(['sg-b']);
    expect(ids({ project: 'p2' })).toEqual(['sg-c']);
    expect(ids({ session: 's1' })).toEqual(['sg-a', 'sg-b', 'sg-d']);
    expect(ids({ source: 'vitrine' })).toEqual(['sg-e']);
    expect(ids({ source: 'session', target: 'project', session: 's2' })).toEqual(['sg-c']);
  });

  test('the search finds every word in the change, what happened, the target and the session', () => {
    const ids = (q: string) =>
      shownSuggestions(ENTRIES, 'all', { ...NO_FILTERS, q }, NAMES).map((e) => e.id);
    expect(ids('name FILE')).toEqual(['sg-b']);
    expect(ids('review')).toEqual(['sg-b']);
    expect(ids('gift')).toEqual(['sg-c']);
    expect(ids('gift review')).toEqual([]);
    expect(ids('  ')).toHaveLength(5);
  });

  test('the filters offer only what the suggestions hold, by name', () => {
    const choices = filterChoices(ENTRIES, NAMES);
    expect(choices.target).toEqual([
      { value: 'global', label: IMPROVE.target.global },
      { value: 'project', label: IMPROVE.target.project },
      { value: 'skill', label: IMPROVE.target.skill },
    ]);
    expect(choices.project).toEqual([
      { value: 'p2', label: 'docs' },
      { value: 'p1', label: 'shop' },
    ]);
    expect(choices.session.map((c) => c.label)).toEqual(['Add a gift message', 'Fix the cart']);
    expect(choices.source.map((c) => c.value)).toEqual(['session', 'vitrine']);
  });
});

describe('a row', () => {
  test('the change in one line, its target in words, where it came from, the session, when', () => {
    const row = improvementRow(
      entry({ text: 'Run one test\n  file per command.', target: 'rules', scope: 'src/**' }),
      NAMES,
    );
    expect(row.change).toBe('Run one test file per command.');
    expect(row.target).toBe(`${IMPROVE.target.rules}: src/**`);
    expect(row.from).toBe(`${IMPROVE.source.session}, from ${IMPROVE.origin.owner}`);
    expect(row.session).toEqual({ id: 's1', name: 'Fix the cart' });
    expect(row.project).toEqual({ id: 'p1', name: 'shop' });
    expect(row.when).toBe(10);
    expect(row.state).toBe(IMPROVE.state.new);
  });

  test('Vitrine’s own has no session; a duplicate links to the first; an unknown session its id', () => {
    const own = improvementRow(ENTRIES[4] as SuggestionEntry, NAMES);
    expect(own.session).toBeNull();
    expect(own.from).toBe(`${IMPROVE.source.vitrine}, from ${IMPROVE.origin.repeat}`);
    expect(improvementRow(ENTRIES[2] as SuggestionEntry, NAMES).duplicateOf).toBe('sg-a');
    const stranger = improvementRow(entry({ sessionId: 'abcdef1234567' }), NAMES);
    expect(stranger.session?.name).toBe(IMPROVE.sessionShort('abcdef1234567'));
  });

  test('its target in words, with and without a scope', () => {
    expect(targetWords('global', null)).toBe(IMPROVE.target.global);
    expect(targetWords('skill', 'review')).toBe(`${IMPROVE.target.skill}: review`);
  });

  test('its details: the evidence it has, in order, none it lacks', () => {
    const fields = detailFields(entry({ cmd: 'bun test tests', replaces: null, branch: 'main' }));
    expect(fields.map((f) => f.label)).toEqual([
      IMPROVE.field.what,
      IMPROVE.field.why,
      IMPROVE.field.from,
      IMPROVE.field.cmd,
      IMPROVE.field.branch,
      IMPROVE.field.id,
    ]);
    expect(fields.find((f) => f.label === IMPROVE.field.cmd)?.code).toBe(true);
  });
});

describe('a session’s block', () => {
  test('only its own, newest first, with how many in each state', () => {
    const block = sessionSuggestions(ENTRIES, 's1');
    expect(block.entries.map((e) => e.id)).toEqual(['sg-a', 'sg-b', 'sg-d']);
    expect(block.line).toBe('2 new, 1 withdrawn');
    expect(sessionSuggestions(ENTRIES, 'nobody').entries).toEqual([]);
  });
});

describe('a row’s actions', () => {
  test('Withdraw from new and parked; shown disabled once reviewed; gone once withdrawn', () => {
    expect(canWithdraw('new')).toBe(true);
    expect(canWithdraw('parked')).toBe(true);
    const withdraw = (state: SuggestionEntry['state']) =>
      improvementMenu(entry({ state }), { open: false }).find((e) => e.id === 'withdraw');
    expect(withdraw('new')?.disabled).toBeNull();
    expect(withdraw('parked')?.disabled).toBeNull();
    expect(withdraw('proposed')?.disabled).toBe(IMPROVE.cannotWithdraw);
    expect(withdraw('withdrawn')).toBeUndefined();
  });

  test('details, its session, the first one for a duplicate, copy; Withdraw last', () => {
    const ids = improvementMenu(entry({ duplicateOf: 'sg-a' }), { open: true }).map((e) => e.id);
    expect(ids).toEqual(['open', 'session', 'first', 'copy', 'withdraw']);
    const open = improvementMenu(entry(), { open: true })[0];
    expect(open?.label).toBe(IMPROVE.hideDetails);
    expect(open?.name).toBe(IMPROVE.showDetails);
    // On its own session's page the session entry would lead back to where it is; the first
    // one of a duplicate is the page's.
    const own = improvementMenu(entry({ source: 'vitrine', sessionId: null }), { open: false });
    expect(own.map((e) => e.id)).toEqual(['open', 'copy', 'withdraw']);
    const here = improvementMenu(entry({ duplicateOf: 'sg-a' }), {
      open: false,
      onSessionPage: true,
    });
    expect(here.map((e) => e.id)).toEqual(['open', 'copy', 'withdraw']);
  });
});
