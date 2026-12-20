import { describe, expect, test } from 'bun:test';
import type {
  ImproveApplyTo,
  ImproveChange,
  ImproveRunEntry,
  ImproveStatus,
  SuggestionEntry,
} from '@shared/types';
import { DECIDE, IMPROVE } from './glossary-improvements';
import {
  applyPlan,
  applyRequest,
  applyState,
  batchHead,
  canUndo,
  canWithdraw,
  changeLines,
  changeText,
  decisionWords,
  detailFields,
  draftTargetWords,
  filterChoices,
  improvementMenu,
  improvementRow,
  improvementTabs,
  type Names,
  NO_FILTERS,
  nextWaiting,
  resultLine,
  reviewAbout,
  reviewBlocked,
  reviewerLines,
  reviewerRun,
  sessionSuggestions,
  shownSuggestions,
  targetWords,
  verdictCounts,
  verdictLine,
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

describe('a batch and its change cards', () => {
  const draft = { target: 'global', heading: 'Tests', text: '- Run one file.', tokens: 6 };

  test('the head: changes to decide, then by target in words', () => {
    expect(
      batchHead({
        waiting: 3,
        byTarget: [
          { target: 'global', count: 2 },
          { target: 'skill', count: 1 },
        ],
      }),
    ).toEqual({ title: '3 changes to decide', targets: '2 Global instructions, 1 Skill' });
    expect(batchHead({ waiting: 0, byTarget: [] }).title).toBe(DECIDE.allDecided);
  });

  test('verdict counts in the verdicts’ order, and the verdict line', () => {
    expect(verdictCounts({ reject: 1, accept: 3 })).toBe('3 accepted, 1 rejected');
    expect(verdictLine(entry({ verdict: 'accept', verdictReason: 'Covers a gap.' }))).toBe(
      'Reviewer: Accepted. Covers a gap.',
    );
    expect(verdictLine(entry())).toBeNull();
  });

  test('a change as removed then added lines; an addition has only added ones', () => {
    expect(changeLines('- Never run the suite.\n', '- Run it when asked.\n- Say so.')).toEqual([
      { kind: 'removed', text: '- Never run the suite.' },
      { kind: 'added', text: '- Run it when asked.' },
      { kind: 'added', text: '- Say so.' },
    ]);
    expect(changeLines(null, '- One.')).toEqual([{ kind: 'added', text: '- One.' }]);
  });

  test('the text shown and copied: the approved text once approved, else the draft', () => {
    expect(changeText(entry({ draft }))).toBe(draft.text);
    expect(changeText(entry({ draft, approvedText: 'Mine.' }))).toBe('Mine.');
    expect(changeText(entry())).toBe('Run one test file per command.');
    expect(draftTargetWords('rules:testing.md')).toBe('Rules: testing.md');
    expect(draftTargetWords('global')).toBe('Global instructions');
    expect(draftTargetWords('local')).toBe('local');
  });

  test('where a decision stands, and which can be undone', () => {
    expect(decisionWords(entry({ state: 'proposed' }))).toBeNull();
    expect(decisionWords(entry({ state: 'approved', edited: true }))).toBe(DECIDE.approvedEdited);
    // Applied: the line names the owner's approval and its time; the apply has its own line.
    expect(decisionWords(entry({ state: 'applied', decidedAt: 5 }))).toBe(DECIDE.approved);
    expect(
      decisionWords(
        entry({
          state: 'rejected',
          decidedAt: 5,
          rejectedQuick: 'not-now',
          rejectedReason: 'Later.',
        }),
      ),
    ).toBe('Rejected: Not now. Later.');
    // The reviewer's own rejection is no decision of the owner's.
    expect(decisionWords(entry({ state: 'rejected', decidedAt: null }))).toBeNull();
    expect(canUndo({ state: 'approved', decidedAt: 5 })).toBe(true);
    expect(canUndo({ state: 'rejected', decidedAt: null })).toBe(false);
    expect(canUndo({ state: 'applied', decidedAt: 5 })).toBe(false);
  });

  test('after a decision the focus goes to the next change waiting, else the one before', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(nextWaiting(ids, new Set(['a', 'c', 'd']), 'a')).toBe('c');
    expect(nextWaiting(ids, new Set(['a', 'b']), 'd')).toBe('b');
    expect(nextWaiting(ids, new Set(['b']), 'b')).toBeNull();
  });
});

describe('the reviewer’s panel', () => {
  const run = (over: Partial<ImproveRunEntry> = {}): ImproveRunEntry => ({
    id: 'ir-00000001',
    mode: 'review',
    trigger: 'schedule',
    startedAt: 10,
    suggestions: 12,
    verdicts: 9,
    toolCalls: 14,
    costUsd: 0.84,
    outcome: 'done',
    ...over,
  });
  const status = (over: Partial<ImproveStatus> = {}): ImproveStatus => ({
    improvements: true,
    reviewer: true,
    waiting: 4,
    runs: [run()],
    week: { from: 0, runs: 1, runsCap: 4, usd: 0.84, usdCap: 5 },
    hold: { reason: 'few', why: '4 wait, 12 start a batch', at: 5 },
    caps: {
      model: 'claude-opus-5-5',
      batchMin: 12,
      maxWaitDays: 4,
      waitMin: 3,
      minHours: 12,
      runsPerWeek: 4,
      runUsd: 1.5,
      budgetWeekUsd: 5,
      runAt: null,
      turns: 12,
      toolCalls: 20,
      batchMax: 20,
    },
    now: 100,
    ...over,
  });

  test('on or off, what waits, the week against its caps, the last hold', () => {
    expect(reviewerLines(status())).toEqual({
      on: true,
      state: DECIDE.on,
      waiting: '4 suggestions wait for a batch',
      week: 'This week: 1 of 4 batches, $0.84 of $5.00',
      hold: { reason: DECIDE.holdReason.few, why: '4 wait, 12 start a batch', at: 5 },
    });
    expect(reviewerLines(status({ reviewer: false })).state).toBe(DECIDE.off);
  });

  test('a run’s row: who started it, its outcome, verdicts and cost', () => {
    expect(reviewerRun(run())).toEqual({
      id: 'ir-00000001',
      at: 10,
      by: 'itself',
      outcome: 'Done',
      why: null,
      verdicts: '9 for 12',
      cost: '$0.84',
    });
    expect(reviewerRun(run({ trigger: 'owner', costUsd: null })).cost).toBe('');
  });

  test('Review now names one run’s cap, and says why it cannot start', () => {
    expect(reviewAbout(status())).toContain('$1.50');
    expect(reviewAbout(status())).toContain('up to 20');
    expect(reviewBlocked(status())).toBeNull();
    expect(reviewBlocked(status({ reviewer: false }))).toBe(DECIDE.reviewOff);
    expect(reviewBlocked(status({ running: run({ outcome: 'running' }) }))).toBe(DECIDE.running);
    expect(reviewBlocked(status({ waiting: 0 }))).toBe(DECIDE.nothingWaits);
  });
});

describe('applying', () => {
  const change = (
    id: string,
    state: SuggestionEntry['state'],
    applyTo: ImproveApplyTo | null,
    applied: ImproveChange['applied'] = null,
  ): ImproveChange => ({
    suggestion: entry({ id, state }),
    merged: [],
    flags: [],
    sessions: [],
    applyTo,
    applied,
  });
  const FILE: ImproveApplyTo = {
    how: 'file',
    label: 'Global instructions',
    path: '~/.claude/CLAUDE.md',
  };

  test('the confirmation lists each file to be written, the cards and the copies apart', () => {
    const plan = applyPlan([
      change('sg-1', 'approved', { ...FILE, tick: true }),
      change('sg-2', 'approved', { how: 'section', label: 'Section: Decisions in shop' }),
      change('sg-3', 'approved', { how: 'card', label: 'CLAUDE.md in shop', why: 'a repo' }),
      change('sg-4', 'approved', { how: 'copy', label: 'A hook', why: 'never' }),
      change('sg-5', 'proposed', FILE),
      change('sg-6', 'applied', FILE),
    ]);
    expect(plan.write).toEqual([
      { id: 'sg-1', label: 'Global instructions', path: '~/.claude/CLAUDE.md', tick: true },
      { id: 'sg-2', label: 'Section: Decisions in shop', path: null, tick: false },
    ]);
    expect(plan.cards.map((e) => e.id)).toEqual(['sg-3']);
    expect(plan.copy.map((e) => e.id)).toEqual(['sg-4']);
    // Only the written ones are sent; a change needing the tick is agreed only once ticked.
    expect(applyRequest(plan, new Set())).toEqual({ ids: ['sg-1', 'sg-2'], agree: [] });
    expect(applyRequest(plan, new Set(['sg-1', 'sg-3']))).toEqual({
      ids: ['sg-1', 'sg-2'],
      agree: ['sg-1'],
    });
  });

  test('the card’s states: off keeps the sentence, then ready, card, copy, applied, undone', () => {
    expect(applyState(change('a', 'approved', FILE), false)).toEqual({ kind: 'off' });
    expect(applyState(change('a', 'approved', null), true)).toEqual({ kind: 'off' });
    expect(applyState(change('a', 'approved', FILE), true)).toEqual({
      kind: 'ready',
      target: '~/.claude/CLAUDE.md',
    });
    expect(
      applyState(change('a', 'approved', { how: 'card', label: 'x', why: 'A repo.' }), true),
    ).toEqual({ kind: 'card', why: 'A repo.' });
    expect(
      applyState(change('a', 'approved', { how: 'refused', label: 'x', why: 'Gone.' }), true),
    ).toEqual({ kind: 'refused', why: 'Gone.' });
    const applied = {
      id: 'ia-1',
      batch: 'ab-1',
      suggestionId: 'a',
      kind: 'global',
      target: 'Global instructions',
      path: '~/.claude/CLAUDE.md',
      at: 5,
    };
    expect(applyState(change('a', 'applied', FILE, applied), true)).toEqual({
      kind: 'applied',
      at: 5,
      target: '~/.claude/CLAUDE.md',
    });
    expect(
      applyState(
        change('a', 'approved', FILE, { ...applied, undoneAt: 9, undoneHow: 'restored' }),
        true,
      ),
    ).toEqual({ kind: 'undone', at: 9, how: DECIDE.undoneHow.restored });
    expect(applyState(change('a', 'proposed', FILE), true)).toBeNull();
  });

  test('each result in words', () => {
    expect(resultLine({ outcome: 'applied' })).toBe('Applied');
    expect(
      resultLine({ outcome: 'refused', why: 'The file changed since this was drafted.' }),
    ).toBe('Refused: The file changed since this was drafted.');
  });
});
