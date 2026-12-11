import { describe, expect, test } from 'bun:test';
import type { AskedQuestion, ChatRequest, ChatRequestEnd } from '@shared/types';
import { answersOf, autoSecondsLeft, cardState, endWords, suggestionWords } from './chat-cards';

const q = (question: string, multiSelect: boolean, labels: string[]): AskedQuestion => ({
  question,
  header: null,
  multiSelect,
  options: labels.map((label) => ({ label, description: null })),
  answer: null,
  notes: null,
});

const request = (id: string): ChatRequest => ({
  id,
  sessionId: 's1',
  kind: 'permission',
  tool: 'Bash',
  target: 'rm -rf build',
  detail: null,
  suggestions: [],
  questions: null,
  plan: null,
  mode: 'default',
  at: 1,
  until: 2,
});
const ended = (id: string, how: ChatRequestEnd['how']): ChatRequestEnd => ({
  id,
  kind: 'permission',
  tool: 'Bash',
  target: 'rm -rf build',
  how,
  answer: how === 'answered' ? { kind: 'allow' } : null,
  at: 3,
});

describe('a question card', () => {
  const colour = q('Favourite colour?', false, ['Red', 'Blue']);
  const fruit = q('Which fruits?', true, ['Apple', 'Plum', 'Pear']);

  test('every question answered: a choice, several in the options’ order, the owner’s words', () => {
    expect(
      answersOf(
        [colour, fruit],
        [
          { chosen: ['Blue'], own: '' },
          { chosen: ['Pear', 'Apple'], own: ' quince ' },
        ],
      ),
    ).toEqual({ 'Favourite colour?': 'Blue', 'Which fruits?': 'Apple, Pear, quince' });
    expect(answersOf([colour], [{ chosen: [], own: 'Teal' }])).toEqual({
      'Favourite colour?': 'Teal',
    });
  });

  test('not sent while a question has no answer', () => {
    expect(answersOf([colour, fruit], [{ chosen: ['Red'], own: '' }])).toBeNull();
    expect(answersOf([colour], [{ chosen: [], own: '  ' }])).toBeNull();
    expect(answersOf([], [])).toBeNull();
  });
});

describe('words', () => {
  test('an always choice says what it does and where it is saved', () => {
    expect(
      suggestionWords({
        index: 0,
        type: 'addRules',
        behavior: 'allow',
        rules: ['Bash(npm test *)'],
        directories: [],
        mode: null,
        destination: 'localSettings',
      }),
    ).toEqual({
      label: 'Always allow Bash(npm test *)',
      where: 'saved in this project, for you (.claude/settings.local.json)',
    });
    expect(
      suggestionWords({
        index: 1,
        type: 'addDirectories',
        behavior: null,
        rules: [],
        directories: ['/srv/shop'],
        mode: null,
        destination: 'session',
      }),
    ).toEqual({ label: 'Allow access to /srv/shop', where: 'for this session only' });
    expect(
      suggestionWords({
        index: 2,
        type: 'setMode',
        behavior: null,
        rules: [],
        directories: [],
        mode: 'acceptEdits',
        destination: 'session',
      }).label,
    ).toBe('Switch to accept edits');
  });

  test('how a request ended', () => {
    expect(endWords(ended('r1', 'answered'))).toBe('Allowed once');
    expect(endWords(ended('r1', 'elsewhere'))).toBe('Answered in the terminal');
    expect(
      endWords({ ...ended('r1', 'answered'), answer: { kind: 'approve', mode: 'auto' } }),
    ).toBe('Plan approved, auto mode');
  });
});

describe('which card shows', () => {
  test('the held request; one gone without word while Claude waits is lost; then how it ended', () => {
    expect(cardState(null, { request: request('r1'), ended: null }, true)).toEqual({
      kind: 'request',
      request: request('r1'),
    });
    // The server restarted: no request, no end, Claude still waits on the terminal's dialog.
    expect(cardState(request('r1'), { request: null, ended: null }, true)).toEqual({
      kind: 'lost',
      request: request('r1'),
    });
    expect(
      cardState(request('r1'), { request: null, ended: ended('r1', 'elsewhere') }, true),
    ).toEqual({
      kind: 'ended',
      ended: ended('r1', 'elsewhere'),
    });
    expect(cardState(request('r1'), { request: null, ended: null }, false)).toBeNull();
    expect(cardState(null, null, true)).toBeNull();
  });
});

describe('accepted by itself', () => {
  test('the countdown in whole seconds, and how it ended', () => {
    const counting = { ...request('r1'), auto: { at: 10_000, rule: 'edits' as const } };
    expect(autoSecondsLeft(counting, 0)).toBe(10);
    expect(autoSecondsLeft(counting, 9_100)).toBe(1);
    expect(autoSecondsLeft(counting, 12_000)).toBe(0);
    expect(autoSecondsLeft(request('r1'), 0)).toBeNull();
    expect(endWords({ ...ended('r1', 'auto'), rule: 'edits', answer: { kind: 'allow' } })).toBe(
      'Accepted by itself: file edits and new files are accepted by themselves',
    );
  });
});
