import { describe, expect, test } from 'bun:test';
import type { GivenAnswer, QuestionRecord } from '@shared/types';
import { askedRecords, changePlan, filterGiven, firstValues, givenWhere } from './change-answer';
import { ANSWER, CHANGE, DEFAULTS, GIVEN } from './glossary-todo';
import { composeAnswer } from './question-card';
import { todoMenu } from './todo-menu';

const NOW = 1_800_000_000_000;

const question = (more: Partial<QuestionRecord> = {}): QuestionRecord => ({
  id: 'r1',
  sessionId: 's1',
  kind: 'question',
  state: 'answered',
  text: 'Which port?',
  evidence: [],
  position: 1,
  createdBy: 'agent',
  updatedBy: 'owner',
  createdAt: NOW,
  updatedAt: NOW,
  closedAt: NOW,
  defaultAction: null,
  answer: '8080',
  options: [],
  ...more,
});

describe('what the form holds first', () => {
  test('one answer: in the field, an option or the owner’s own words', () => {
    expect(firstValues(question({ options: ['8080', '9090'] }))).toEqual({
      text: '8080',
      picked: [],
    });
    expect(firstValues(question({ answer: null }))).toEqual({ text: '', picked: [] });
  });

  test('several picks and own words: as the box composed them, commas in an option included', () => {
    const options = ['Red', 'Red, dark', 'Blue; pale', 'Green'];
    const several = (answer: string) => firstValues(question({ options, multiple: true, answer }));
    for (const [picked, own] of [
      [['Red', 'Green'], ''],
      [['Blue; pale', 'Green'], 'and a dash of white'],
      [['Green'], 'one\ntwo'],
      [[], 'none of them'],
    ] as const) {
      expect(several(composeAnswer(options, picked, own))).toEqual({
        text: own,
        picked: [...picked],
      });
    }
  });

  test('options only: the option picked, and nothing of what it no longer offers', () => {
    const only = { options: ['Yes', 'No'], freeText: false };
    expect(firstValues(question({ ...only, answer: 'No' }))).toEqual({ text: '', picked: ['No'] });
    expect(firstValues(question({ ...only, answer: 'Maybe' }))).toEqual({ text: '', picked: [] });
  });
});

describe('telling the session', () => {
  const warm = { lifetimeMs: 3_600_000, expiresAt: NOW + 60_000 } as never;
  const ways = (target: Parameters<typeof changePlan>[0]) =>
    changePlan(target, NOW).buttons.map((b) => [b.label, b.via, b.primary]);

  test('it runs with a warm cache: now, or with the next prompt', () => {
    expect(ways({ hostedId: 'h', hostedState: 'running', cache: warm })).toEqual([
      [CHANGE.now, 'now', true],
      [ANSWER.next, 'next', false],
    ]);
  });

  test('asleep, exited or archived: it waits, and waking it is a choice, warm cache or not', () => {
    const waits = [
      [ANSWER.next, 'next', true],
      [CHANGE.wake, 'now', false],
    ];
    for (const cache of [warm, null]) {
      expect(ways({ hostedId: 'h', hostedState: 'sleeping', cache })).toEqual(waits);
      expect(ways({ hostedId: 'h', hostedState: 'exited', cache })).toEqual(waits);
      expect(ways({ hostedId: 'h', hostedState: 'running', archived: true, cache })).toEqual(waits);
    }
    const note = changePlan({ hostedId: 'h', hostedState: 'sleeping', cache: warm }, NOW).note;
    expect(note).toContain(CHANGE.asleep);
  });

  test('not run by Vitrine, or in another terminal: the next prompt only', () => {
    expect(ways({ hostedId: null })).toEqual([[ANSWER.next, 'next', true]]);
    expect(ways({ hostedId: 'h', hostedState: 'sleeping', liveElsewhere: true })).toEqual([
      [ANSWER.next, 'next', true],
    ]);
  });
});

describe('the list', () => {
  const given = (
    id: string,
    more: Partial<QuestionRecord>,
    kind: GivenAnswer['kind'] = 'question',
  ) =>
    ({ id, kind, ref: 'q1', question: question(more), at: NOW, fixed: null, call: null }) as const;
  const items: GivenAnswer[] = [
    given('a', {
      text: 'Which port?',
      answer: '9090',
      earlier: [{ answer: '8080', at: 1, from: 'page' }],
    }),
    given('b', { text: 'Which colour?', answer: 'red' }),
    given('c', { text: 'Bash: rm -r build', answer: 'Allowed' }, 'permission'),
  ];
  const found = (query: string) => filterGiven(items, query).map((i) => i.id);

  test('every word, in the question, the answer, an earlier one or the kind', () => {
    expect(found('')).toEqual(['a', 'b', 'c']);
    expect(found('which RED')).toEqual(['b']);
    expect(found('8080')).toEqual(['a']);
    expect(found('permission')).toEqual(['c']);
    expect(found('which blue')).toEqual([]);
  });

  test('where an answer was given', () => {
    expect(givenWhere(question({ answerFrom: 'phone' }))).toBe(GIVEN.from.phone);
    expect(givenWhere(question({ settledBy: 'chat' }))).toBe(GIVEN.chat);
    expect(givenWhere(question({ answer: DEFAULTS.answer('keep it'), answerFrom: 'page' }))).toBe(
      GIVEN.byDefault,
    );
    expect(givenWhere(question())).toBeNull();
  });
});

test('the records a call of ask_owner names', () => {
  const output =
    'q3 (record 0193c2d4-5e6f), "Port?": the owner answered: 1\nq3 (record 0193c2d4-5e6f)';
  expect(askedRecords(output)).toEqual(['0193c2d4-5e6f']);
  expect(askedRecords(null)).toEqual([]);
});

test('the menu of an answered question offers the change, or says why not; others do not', () => {
  const entry = (record: QuestionRecord, fixed: GivenAnswer['fixed'] = null) =>
    todoMenu(
      { record, session: { hostedId: null }, fixed },
      { view: 'closed', selected: false, history: false, busy: false },
    ).find((e) => e.id === 'change');
  expect(entry(question())).toMatchObject({ label: CHANGE.name, disabled: null });
  expect(entry(question(), 'folder')?.disabled).toBe(CHANGE.fixed.folder);
  expect(entry(question({ state: 'dropped' }))).toBeUndefined();
});
