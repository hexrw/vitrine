import { describe, expect, test } from 'bun:test';
import type { AskedQuestion, ChatItem, ChatRequest, ChatRequestEnd } from '@shared/types';
import {
  answeredWords,
  answersOf,
  askedParts,
  autoSecondsLeft,
  cardFoot,
  cardHeading,
  cardHint,
  cardKeyLine,
  cardNotes,
  cardReason,
  cardState,
  carefulStep,
  changesNothing,
  editLine,
  endedAnswered,
  endWords,
  fallbackName,
  goneWords,
  keysGoTo,
  NOTE_MS,
  noteSince,
  noteStays,
  OTHER,
  offeredSuggestions,
  otherOpen,
  outsideSandbox,
  permissionKey,
  picked,
  pickedIn,
  planAsks,
  planModes,
  refusalLines,
  refusedPrompt,
  shellFacts,
  suggestionWords,
  unreadPart,
} from './chat-cards';
import { CARD } from './glossary-chat';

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

  test('Something else is a row: it opens the field, and put away its words do not count', () => {
    const none = { chosen: [], own: '' };
    expect(otherOpen(none)).toBe(false);
    const open = picked(colour, { chosen: ['Red'], own: '' }, [OTHER]);
    expect(open).toEqual({ chosen: [], own: '', other: true });
    expect(pickedIn(open)).toEqual([OTHER]);
    const written = { ...open, own: 'Teal' };
    expect(answersOf([colour], [written])).toEqual({ 'Favourite colour?': 'Teal' });
    const away = picked(colour, written, ['Blue']);
    expect(away).toEqual({ chosen: ['Blue'], own: 'Teal', other: false });
    expect(answersOf([colour], [away])).toEqual({ 'Favourite colour?': 'Blue' });
    // Several: beside the others, in the same answer.
    const both = picked(fruit, { chosen: [], own: 'quince' }, ['Plum', OTHER]);
    expect(answersOf([fruit], [both])).toEqual({ 'Which fruits?': 'Plum, quince' });
    expect(answersOf([fruit], [picked(fruit, both, ['Plum'])])).toEqual({
      'Which fruits?': 'Plum',
    });
  });

  test('the keys go to the question in focus, stay with one of several answers, else to the first without one', () => {
    const one = { question: 'Colour?', multiSelect: false, options: [{ label: 'Red' }] };
    const many = { question: 'Fruits?', multiSelect: true, options: [{ label: 'Plum' }] };
    const asked = [one, many, one] as unknown as AskedQuestion[];
    const none = { chosen: [], own: '' };
    const red = { chosen: ['Red'], own: '' };
    const plum = { chosen: ['Plum'], own: '' };
    expect(keysGoTo(asked, [none, none, none], -1, -1)).toBe(0);
    expect(keysGoTo(asked, [none, none, none], 2, -1)).toBe(2);
    expect(keysGoTo(asked, [red, none, none], -1, 0)).toBe(1);
    // Another key may add a second fruit: it is no answer to the next question.
    expect(keysGoTo(asked, [red, plum, none], -1, 1)).toBe(1);
    expect(keysGoTo(asked, [red, plum, none], 2, 1)).toBe(2);
    // All answered: where the last one went, not back to the first.
    expect(keysGoTo(asked, [red, plum, red], -1, 2)).toBe(2);
  });

  test('says how many have an answer and which are left', () => {
    const named = [
      { ...colour, header: 'Colour' },
      { ...fruit, header: 'Fruits' },
    ];
    const none = { chosen: [], own: '' };
    const red = { chosen: ['Red'], own: '' };
    expect(answeredWords(named, [none, none])).toBe('0 of 2 answered, left: Colour, Fruits');
    expect(answeredWords(named, [red, none])).toBe('1 of 2 answered, left: Fruits');
    expect(answeredWords(named, [red, { chosen: ['Plum'], own: '' }])).toBe('2 of 2 answered');
    expect(answeredWords([colour, fruit], [red, none])).toBe('1 of 2 answered');
    expect(answeredWords([colour], [none])).toBe('Choose an answer first');
    expect(answeredWords([colour], [red])).toBeNull();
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

  test('a paired device is offered only what leaves the session asking', () => {
    expect(planModes(false)).toEqual(['auto', 'acceptEdits', 'default']);
    expect(planModes(true)).toEqual(['default']);
    const none = { behavior: null, rules: [], directories: [], destination: 'session' };
    const mode = { ...none, index: 0, type: 'setMode', mode: 'acceptEdits' };
    const plan = { ...none, index: 1, type: 'setMode', mode: 'plan' };
    const folder = { ...none, index: 2, type: 'addDirectories', directories: ['/srv'], mode: null };
    expect(offeredSuggestions([mode, plan, folder], false)).toEqual([mode, plan, folder]);
    expect(offeredSuggestions([mode, plan, folder], true)).toEqual([plan, folder]);
  });

  test('how a request ended', () => {
    expect(endWords(ended('r1', 'answered'))).toBe('Allowed once');
    expect(endWords(ended('r1', 'elsewhere'))).toBe('Answered in the terminal');
    expect(
      endWords({ ...ended('r1', 'answered'), answer: { kind: 'approve', mode: 'auto' } }),
    ).toBe('Plan approved, auto mode');
    const no = { ...ended('r1', 'answered'), answer: { kind: 'deny', message: null } as const };
    expect(endWords(no)).toBe('Denied');
    expect(endWords({ ...no, kind: 'question' })).toBe('Skipped');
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

describe('the line that says how the last request ended', () => {
  const end = { at: 100_000 };
  const at = { since: 100_200, now: 101_000, sentAt: null, promptAt: null };

  test('stands for a few seconds from when the page heard of it', () => {
    expect(noteSince(end, 100_200)).toBe(100_200);
    expect(noteStays(end, at)).toBe(true);
    expect(noteStays(end, { ...at, now: 100_200 + NOTE_MS - 1 })).toBe(true);
    expect(noteStays(end, { ...at, now: 100_200 + NOTE_MS })).toBe(false);
  });

  test('goes with the next prompt, sent here or read in the transcript', () => {
    expect(noteStays(end, { ...at, sentAt: 100_900 })).toBe(false);
    expect(noteStays(end, { ...at, promptAt: 100_900 })).toBe(false);
    // The prompt the request came from was before it.
    expect(noteStays(end, { ...at, sentAt: 90_000, promptAt: 90_100 })).toBe(true);
  });

  test('an old one is no news to a page just opened; another clock a little off does not hide one', () => {
    const now = 130_000;
    expect(noteStays(end, { ...at, since: noteSince(end, now), now })).toBe(false);
    for (const off of [90_000, 110_000]) {
      expect(noteStays(end, { ...at, since: noteSince(end, off), now: off + 1000 })).toBe(true);
    }
  });
});

describe('what is read before the key allows', () => {
  const edit = { diff: '@@ -1,1 +1,1 @@\n-a\n+b', added: 1, removed: 1 };
  const none = { target: false, edit: false, detail: false };

  test('a command, a diff and an input by one rule: each to its end, in the order they stand', () => {
    const card = { ...request('r1'), edit, detail: '{ "dry": true }' };
    expect(askedParts(card)).toEqual(['target', 'edit', 'detail']);
    expect(unreadPart(card, none)).toBe('target');
    expect(unreadPart(card, { ...none, target: true })).toBe('edit');
    expect(unreadPart(card, { ...none, target: true, edit: true })).toBe('detail');
    expect(unreadPart(card, { target: true, edit: true, detail: true })).toBeNull();
    // Without an edit (another tool, an older server) nothing waits for one.
    expect(askedParts(request('r1'))).toEqual(['target']);
    expect(unreadPart(request('r1'), { ...none, target: true })).toBeNull();
  });

  test('the line over the diff: a file written whole claims nothing removed', () => {
    expect(editLine(edit)).toBe('1 added, 1 removed');
    expect(editLine({ ...edit, removed: 0, whole: true })).toBe('The whole file, 1 line');
    expect(editLine({ ...edit, added: 12, whole: true })).toBe('The whole file, 12 lines');
  });

  test('an edit that changes nothing has no diff to read, so the key does not wait for one', () => {
    const same = { diff: '', added: 0, removed: 0 };
    expect(changesNothing(same)).toBe(true);
    expect(changesNothing(edit)).toBe(false);
    expect(askedParts({ ...request('r1'), edit: same })).toEqual(['target']);
  });
});

describe('a shell command’s options', () => {
  const bash = (over: Partial<ChatRequest>): ChatRequest => ({ ...request('r1'), ...over });

  test('a card over other work allows nothing before it was read, and never what it does not hold', () => {
    expect(carefulStep(bash({}), true)).toBe('read');
    expect(carefulStep(bash({}), false)).toBe('allow');
    expect(carefulStep(bash({ cut: true }), false)).toBe('open');
    expect(carefulStep(bash({ shell: { unsandboxed: true } }), false)).toBe('open');
    expect(carefulStep(bash({ shell: { background: true } }), false)).toBe('allow');
  });

  test('the key allows a command, reads on first, and never allows one outside the sandbox', () => {
    expect(permissionKey(bash({}), false)).toBe('allow');
    expect(permissionKey(bash({ shell: { background: true, timeoutMs: 1000 } }), false)).toBe(
      'allow',
    );
    expect(permissionKey(bash({}), true)).toBe('read');
    const outside = bash({ shell: { unsandboxed: true } });
    expect(permissionKey(outside, true)).toBe('read');
    expect(permissionKey(outside, false)).toBe('click');
  });

  test('no key on a card that leads with Deny or does not hold it all', () => {
    for (const over of [{ defaultToNo: true }, { cut: true }]) {
      expect(permissionKey(bash(over), false)).toBe('none');
      expect(permissionKey(bash({ ...over, shell: { unsandboxed: true } }), true)).toBe('none');
    }
  });

  test('the line under the message box says what the key does, or to click', () => {
    expect(cardKeyLine('⌘Enter', { action: 'Allow once', click: false })).toBe(
      '⌘Enter presses Allow once while nothing is written',
    );
    expect(cardKeyLine('⌘Enter', { action: 'Allow once', click: true })).toBe(
      'Click Allow once: ⌘Enter does not allow a command outside the sandbox',
    );
  });

  test('outside the sandbox only when the server says so', () => {
    expect(outsideSandbox(bash({ shell: { unsandboxed: true } }))).toBe(true);
    expect(outsideSandbox(bash({ shell: { background: true } }))).toBe(false);
    expect(outsideSandbox(bash({ shell: null }))).toBe(false);
    expect(outsideSandbox(bash({}))).toBe(false);
  });

  test('the background and the time limit, never shorter than it is', () => {
    const facts = (shell: ChatRequest['shell']) => shellFacts(bash({ shell }));
    expect(facts({ background: true, timeoutMs: 600_000 })).toEqual([
      'in the background',
      'up to 10 min',
    ]);
    expect(facts({ timeoutMs: 45_000 })).toEqual(['up to 45 s']);
    expect(facts({ timeoutMs: 90_500 })).toEqual(['up to 1 min 31 s']);
    expect(facts({ timeoutMs: 3_900_000 })).toEqual(['up to 1 h 5 min']);
    expect(facts({ unsandboxed: true })).toEqual([]);
    expect(facts(undefined)).toEqual([]);
  });
});

describe('the permissions a plan asks for', () => {
  test('each by its tool and what it would do; none for a plan that asks for nothing', () => {
    const plan: ChatRequest = { ...request('p1'), kind: 'plan', tool: 'ExitPlanMode' };
    const asksFor = [
      { tool: 'Bash', prompt: 'run the tests' },
      { tool: 'Bash', prompt: 'install dependencies' },
    ];
    expect(planAsks({ ...plan, asksFor })).toEqual([
      'Bash: run the tests',
      'Bash: install dependencies',
    ]);
    expect(planAsks(plan)).toEqual([]);
  });

  test('said as what the plan asks, never as what approving gives', () => {
    expect(CARD.planAsks).toBe('The plan asks for these permissions:');
    expect(CARD.planAsksHint).toContain('Claude Code decides');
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

describe('a request of the Agent SDK', () => {
  const sdk = (over: Partial<ChatRequest> = {}): ChatRequest => ({
    ...request('r1'),
    source: 'sdk',
    title: 'Claude wants to delete the build folder',
    ...over,
  });
  const over = (
    how: ChatRequestEnd['how'],
    more: Partial<ChatRequestEnd> = {},
  ): ChatRequestEnd => ({ ...ended('r1', how), source: 'sdk', ...more });

  test('a command’s short reason stands after its heading; an input written out does not', () => {
    const asked = (detail: string | null, more: object = {}) =>
      cardReason({ ...request('r1'), detail, ...more });
    expect(asked('Start the queue and measure 50 uploads')).toBe(
      'Start the queue and measure 50 uploads',
    );
    expect(asked(null)).toBeNull();
    expect(asked('{ "command": "ls" }')).toBeNull();
    expect(asked('First\nsecond')).toBeNull();
    expect(asked('x'.repeat(201))).toBeNull();
    // Only its start is held, or another tool's input: read in a box of its own.
    expect(asked('List it', { cut: true })).toBeNull();
    expect(asked('List it', { tool: 'WebFetch' })).toBeNull();
  });

  test('its heading is the server’s; a hook’s is made from the tool', () => {
    expect(cardHeading(sdk())).toBe('Claude wants to delete the build folder');
    expect(cardHeading(sdk({ title: null }))).toBe('Run a command?');
    expect(cardHeading(request('r1'))).toBe('Run a command?');
    expect(cardHeading({ ...request('r1'), kind: 'plan' })).toBe(
      'Claude has a plan for you to approve',
    );
    const asked = { ...request('r1'), kind: 'question' as const, questions: [q('A?', false, [])] };
    expect(cardHeading(asked)).toBe('Claude asks you');
  });

  test('what the SDK says of it, once each; nothing for a hook’s', () => {
    expect(
      cardNotes(
        sdk({
          description: 'Frees 200 MB',
          decisionReason: 'The path is outside the project',
          blockedPath: '/Users/me/old',
          matchedAskRule: { source: 'userSettings', toolName: 'Bash', ruleContent: 'rm *' },
        }),
      ),
    ).toEqual([
      'Frees 200 MB',
      'Why it asks: The path is outside the project',
      'For the path /Users/me/old',
      'Your own rule asks first: Bash(rm *)',
    ]);
    // Said on the card already: the command, or Claude's own description of it.
    expect(
      cardNotes(sdk({ detail: 'Clean up', description: 'Clean up', blockedPath: 'rm -rf build' })),
    ).toEqual([]);
    expect(cardNotes(sdk({ title: 'Bash: Clean up', description: 'Clean up' }))).toEqual([]);
    expect(cardNotes(request('r1'))).toEqual([]);
  });

  test('the last line: 1 of N, never the terminal', () => {
    expect(cardFoot(sdk(), 3)).toStartWith('1 of 3');
    for (const pending of [undefined, 0, 1]) expect(cardFoot(sdk(), pending)).toBeNull();
    expect(cardFoot(request('r1'), 3)).toBeNull();
    // A hook's says so in its heading's tooltip.
    expect(cardHint(request('r1'))).toContain('The terminal shows the same question');
    expect(cardHint(sdk())).toBeUndefined();
  });

  test('how it ended, by how and why', () => {
    const table: [ChatRequestEnd, string][] = [
      [over('answered'), 'Allowed once'],
      [
        over('auto', { rule: 'edits', answer: { kind: 'allow' } }),
        'Accepted by itself: file edits',
      ],
      // The server's words come first.
      [over('elsewhere', { why: 'The turn was interrupted' }), 'The turn was interrupted'],
      [over('elsewhere', { why: 'Answered on another page' }), 'Answered on another page'],
      [over('lost', { why: 'The session was stopped' }), 'The session was stopped'],
      // Without them, none that names a terminal or a time that ran out.
      [over('elsewhere'), 'Answered on another page'],
      [over('expired'), 'The turn was interrupted'],
      [over('lost'), 'Cut off by a restart'],
    ];
    for (const [end, words] of table) {
      expect(endWords(end)).toStartWith(words);
      expect(endWords(end)).not.toMatch(/terminal|in time/);
    }
    // A hook's keep theirs.
    expect(endWords(ended('r1', 'expired'))).toContain('the terminal still asks');
    expect(endWords(ended('r1', 'lost'))).toBe('Vitrine restarted: answer in the terminal');
  });

  test('a check only for one that was answered', () => {
    expect(endedAnswered(over('answered'))).toBe(true);
    expect(endedAnswered(over('auto'))).toBe(true);
    for (const how of ['elsewhere', 'expired', 'lost'] as const) {
      expect(endedAnswered(over(how))).toBe(false);
      expect(endedAnswered(ended('r1', how))).toBe(true);
    }
  });

  test('answered too late: how it ended, else that Claude no longer waits', () => {
    expect(goneWords(sdk(), over('lost'))).toBe('Cut off by a restart');
    expect(goneWords(sdk(), null)).toBe('Claude no longer waits on this.');
    expect(goneWords(request('r1'), over('lost'))).toBe('Already answered.');
  });

  test('never lost: gone without a word, no card stays', () => {
    expect(cardState(sdk(), { request: null, ended: null }, true)).toBeNull();
    expect(cardState(sdk(), { request: null, ended: over('lost') }, true)).toEqual({
      kind: 'ended',
      ended: over('lost'),
    });
  });

  test('one kept for a person has no countdown, whatever else it carries', () => {
    const auto = { at: 10_000, rule: 'everything' as const };
    expect(autoSecondsLeft(sdk({ auto }), 0)).toBe(10);
    expect(autoSecondsLeft(sdk({ auto, autoNever: 'needs a deliberate answer' }), 0)).toBeNull();
    expect(autoSecondsLeft(sdk(), 0)).toBeNull();
  });
});

describe('an MCP server’s question', () => {
  const asked: ChatRequest = {
    ...request('mcp'),
    kind: 'elicitation',
    source: 'sdk',
    tool: 'maps',
    target: null,
    elicitation: { mode: 'form', message: 'Where?', url: null, fields: [], schema: null },
  };

  test('names the server in its heading, or under one of the server’s own', () => {
    expect(cardHeading(asked)).toBe('maps asks you for input');
    expect(cardNotes(asked)).toEqual([]);
    const titled = { ...asked, title: 'Choose a city' };
    expect(cardHeading(titled)).toBe('Choose a city');
    expect(cardNotes(titled)).toEqual(['From the MCP server maps']);
  });

  test('ends in the words of what was pressed, or the server’s when nobody did', () => {
    const ended: ChatRequestEnd = {
      id: 'mcp',
      kind: 'elicitation',
      tool: 'maps',
      target: null,
      how: 'answered',
      answer: { kind: 'elicit', action: 'accept' },
      at: 1,
      source: 'sdk',
    };
    expect(endWords(ended)).toBe('Sent');
    expect(endWords({ ...ended, answer: { kind: 'elicit', action: 'decline' } })).toBe('Declined');
    const late = { ...ended, how: 'expired', answer: null, why: 'Nobody answered' } as const;
    expect(endWords(late)).toBe('Nobody answered');
    expect(endedAnswered(late)).toBe(false);
  });
});

describe('a model that refused', () => {
  const refusal = {
    model: 'claude-opus-5-6',
    fallback: 'claude-sonnet-5-6',
    category: 'bio',
    guidance: 'Say what it is for.',
    notice: '{model} has limits on this.',
    learnMore: null,
  };
  const card = {
    id: 'r1',
    sessionId: 's1',
    kind: 'refusal',
    tool: 'claude-opus-5-6',
    source: 'sdk',
    refusal,
  } as unknown as ChatRequest;

  test('its heading, its lines and the model that would answer, by their names', () => {
    expect(cardHeading(card)).toBe('Opus 5.6 refused to answer');
    expect(refusalLines(refusal)).toEqual([
      'Opus 5.6 has limits on this.',
      'What it refused: bio',
      'Say what it is for.',
    ]);
    expect(fallbackName(refusal)).toBe('Sonnet 5.6');
    const bare = { ...refusal, fallback: null, category: null, guidance: null, notice: null };
    expect(refusalLines(bare)).toEqual([]);
    expect(fallbackName(bare)).toBe('another model');
  });

  test('how it ended, in words', () => {
    const ended = (over: object) =>
      endWords({ id: 'r1', kind: 'refusal', source: 'sdk', at: 1, ...over } as ChatRequestEnd);
    expect(ended({ how: 'answered', answer: { kind: 'refusal', choice: 'fallback' } })).toBe(
      'Another model answers',
    );
    expect(ended({ how: 'expired', answer: null, why: 'Nobody chose in time' })).toBe(
      'Nobody chose in time',
    );
  });

  test('the prompt it was about: the owner’s last, not one that waits nor another session’s', () => {
    const said = (text: string, over: object = {}) =>
      ({ kind: 'prompt', id: text, text, at: 10, queued: false, ...over }) as unknown as ChatItem;
    const items = [
      said('first'),
      said('refused'),
      said('from a session', { sentBy: { by: 'session' } }),
      said('waits', { queued: true }),
    ];
    expect(refusedPrompt(items)).toBe('refused');
    // Sent a moment ago, and not in the transcript yet.
    expect(refusedPrompt(items, [{ text: 'newer', at: 11, queued: false }])).toBe('newer');
    expect(refusedPrompt(items, [{ text: 'next', at: 11, queued: true }])).toBe('refused');
    expect(refusedPrompt([])).toBeNull();
  });
});
