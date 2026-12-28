import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { SETTING_GROUPS, SETTINGS } from '@shared/settings-registry';
import type { HelperConversation, HelperMessage, HelperState } from '@shared/types';
import { setTimePrefs } from './format';
import { HELPER_TEXT } from './glossary-helper';
import {
  applyEvent,
  backToInput,
  cannotSend,
  cardWhere,
  clockOf,
  endNote,
  HELPER_CORNER,
  helperBottom,
  helperItems,
  money,
  parseEvent,
  releaseOf,
  splitLines,
  stepLabel,
  submitOf,
  suggestionsFor,
  undoable,
} from './helper';

const NOW = new Date(2026, 11, 10, 15, 0).getTime();

// Times by the 24-hour clock and "9 Dec" dates, as the expectations write them; reset after.
beforeEach(() => setTimePrefs({ timeFormat: '24h', dateFormat: 'd MMM yyyy' }));
afterEach(() => setTimePrefs({}));

const message = (fields: Partial<HelperMessage> & { id: string }): HelperMessage => ({
  role: 'helper',
  text: '',
  state: 'done',
  at: NOW,
  steps: [],
  rows: [],
  cards: [],
  changes: [],
  links: [],
  ...fields,
});

const conversation = (fields: Partial<HelperConversation> = {}): HelperConversation => ({
  id: 'c1',
  startedAt: NOW,
  lastAt: NOW,
  start: 'first',
  previous: null,
  messages: [
    message({ id: 'o1', role: 'owner', text: 'what needs me?' }),
    message({ id: 'h1', state: 'answering' }),
  ],
  ...fields,
});

const state = (fields: Partial<HelperState> = {}): HelperState => ({
  enabled: true,
  conversation: conversation(),
  earlier: [],
  answering: 'h1',
  freshNext: false,
  quietMinutes: 15,
  afterQuiet: 'new',
  model: 'haiku',
  today: { costUsd: 0.002, capUsd: 1, messages: 3 },
  limit: null,
  problem: null,
  ...fields,
});

const answer = (s: HelperState | null) => s?.conversation?.messages.at(-1);

describe('what an empty chat offers', () => {
  test('a newcomer’s questions only while no session is known and none runs', () => {
    expect(suggestionsFor(0, 0)).toEqual([
      'How do I start a session?',
      'How do I bring in older sessions?',
      'How do I use Vitrine on my phone?',
      'What can you do?',
    ]);
    for (const [known, hosted] of [
      [1, 0],
      [0, 1],
      [undefined, 0],
      [0, undefined],
    ] as const) {
      expect(suggestionsFor(known, hosted)).toEqual(HELPER_TEXT.suggestions);
    }
  });
});

describe('the stream', () => {
  test('lines split across reads come out whole', () => {
    expect(splitLines('{"t":"ping"}\n{"t":"te')).toEqual({
      lines: ['{"t":"ping"}'],
      rest: '{"t":"te',
    });
    expect(splitLines('xt"}\n\n')).toEqual({ lines: ['xt"}'], rest: '' });
    expect(parseEvent('{"t":"ping"}')).toEqual({ t: 'ping' });
    expect(parseEvent('{"t":"other"}')).toBeNull();
    expect(parseEvent('not json')).toBeNull();
  });

  test('text streams into the answer being written, and only into it', () => {
    let s: HelperState | null = state();
    s = applyEvent(s, { t: 'text', message: 'h1', text: 'Two ' });
    s = applyEvent(s, { t: 'text', message: 'h1', text: 'sessions.' });
    expect(answer(s)?.text).toBe('Two sessions.');
    // A late delta after the answer was stored whole changes nothing.
    s = applyEvent(s, {
      t: 'message',
      message: message({ id: 'h1', text: 'Two sessions.', state: 'done' }),
    });
    s = applyEvent(s, { t: 'text', message: 'h1', text: ' again' });
    expect(answer(s)).toMatchObject({ text: 'Two sessions.', state: 'done' });
    // Text for a message of another conversation is ignored.
    expect(applyEvent(s, { t: 'text', message: 'zz', text: 'x' })).toBe(s);
  });

  test('a message event brings the steps, rows and cards; a state event replaces everything', () => {
    const rows = [
      { id: 's1', title: 'Checkout redesign', path: '/s/s1', state: 'needs-you' as const },
    ];
    let s = applyEvent(state(), {
      t: 'message',
      message: message({
        id: 'h1',
        state: 'answering',
        steps: [{ tool: 'find_sessions', count: 38 }],
        rows,
      }),
    });
    expect(answer(s)?.rows).toEqual(rows);
    const next = state({ conversation: conversation({ id: 'c2', messages: [] }), answering: null });
    s = applyEvent(s, { t: 'state', state: next });
    expect(s).toBe(next);
    expect(applyEvent(null, { t: 'text', message: 'h1', text: 'x' })).toBeNull();
  });
});

describe('what the panel shows', () => {
  test('a first conversation: just its messages', () => {
    const items = helperItems(state());
    expect(items.map((i) => i.kind)).toEqual(['message', 'message']);
    expect(items[1]).toMatchObject({ kind: 'message', answering: true });
  });

  test('after the quiet time: a quiet line saying so, with the earlier conversation', () => {
    const previous = {
      id: 'c0',
      startedAt: NOW - 3_600_000,
      lastAt: NOW - 1_800_000,
      title: 'find the cart',
      messages: 2,
    };
    const quiet = helperItems(state({ conversation: conversation({ start: 'quiet', previous }) }));
    expect(quiet[0]).toEqual({
      kind: 'start',
      text: 'New conversation after 15 quiet minutes',
      previous,
    });
    const summary = helperItems(
      state({ conversation: conversation({ start: 'summary', previous }) }),
    );
    expect(summary[0]).toMatchObject({
      text: 'New conversation after 15 quiet minutes, with a summary of the earlier one',
    });
    const fresh = helperItems(
      state({
        conversation: conversation({ start: 'new', previous, messages: [] }),
        answering: null,
      }),
    );
    expect(fresh).toEqual([{ kind: 'start', text: 'New conversation', previous }]);
  });

  test('once the quiet time has passed, the next message is said to start afresh', () => {
    const items = helperItems(state({ freshNext: true, answering: null }));
    expect(items.at(-1)).toEqual({
      kind: 'fresh',
      text: 'Quiet for over 15 minutes: your next message starts a new conversation.',
      conversation: 'c1',
    });
    const summary = helperItems(state({ freshNext: true, afterQuiet: 'summary', answering: null }));
    expect(summary.at(-1)).toMatchObject({
      text: expect.stringContaining('with a summary of this one'),
    });
  });

  test('how an answer ended: cut off by a restart, stopped, failed with its words', () => {
    expect(endNote(message({ id: 'a', state: 'cut' }))).toEqual({
      kind: 'cut',
      text: 'Cut off when the server restarted. Ask again.',
    });
    expect(endNote(message({ id: 'a', state: 'stopped' }))?.kind).toBe('stopped');
    expect(
      endNote(
        message({ id: 'a', state: 'failed', error: 'It took longer than 90 s and was stopped.' }),
      ),
    ).toEqual({
      kind: 'failed',
      text: 'It took longer than 90 s and was stopped.',
    });
    expect(endNote(message({ id: 'a', state: 'done' }))).toBeNull();
  });

  test('Undo while a change still stands; an undo line has none of its own', () => {
    const change = {
      key: 'theme',
      label: 'Theme',
      before: 'system',
      after: 'dark',
      beforeText: 'System',
      afterText: 'Dark',
    };
    expect(undoable(message({ id: 'a', changes: [change] }))).toBe(true);
    expect(undoable(message({ id: 'a', changes: [{ ...change, undone: true }] }))).toBe(false);
    expect(undoable(message({ id: 'a', changes: [{ ...change, revert: true }] }))).toBe(false);
    expect(undoable(message({ id: 'a' }))).toBe(false);
  });

  test('a tool in one quiet line', () => {
    expect(stepLabel({ tool: 'find_sessions', count: 38 })).toBe('Looked through 38 sessions');
    expect(stepLabel({ tool: 'find_sessions', count: 1, subject: 'cart rounding' })).toBe(
      'Searched sessions for “cart rounding”: 1 match',
    );
    expect(stepLabel({ tool: 'change_settings', count: 2 })).toBe('Changed 2 settings');
    expect(stepLabel({ tool: 'list_inbox', count: 3 })).toBe('Read the Inbox: 3 notifications');
    expect(stepLabel({ tool: 'search_guide', count: 2, subject: 'pair a device' })).toBe(
      'Searched the guide for “pair a device”: 2 pages',
    );
    expect(stepLabel({ tool: 'read_guide', subject: 'Pair a phone or another device' })).toBe(
      'Read the guide: “Pair a phone or another device”',
    );
    expect(stepLabel({ tool: 'mark_inbox', count: 1, subject: 'dismiss' })).toBe(
      'Dismissed 1 notification',
    );
    expect(stepLabel({ tool: 'change_settings', count: 0, failed: true })).toBe(
      'Changed 0 settings (refused)',
    );
    expect(stepLabel({ tool: 'something_new' })).toBe('Used something_new');
  });
});

describe('a proposed session’s card', () => {
  test('says where New session will start it', () => {
    const repo = '/Users/me/Work/shop';
    expect(cardWhere({ kind: 'new', folder: repo, worktree: null }, null)).toBe(
      `A new worktree in ${repo}`,
    );
    expect(
      cardWhere(
        { kind: 'worktree', folder: repo, worktree: `${repo}/.claude/worktrees/prj-1` },
        null,
      ),
    ).toBe(`${repo}/.claude/worktrees/prj-1`);
    expect(cardWhere({ kind: 'folder', folder: repo, worktree: null }, `${repo}/docs`)).toBe(repo);
    // From an older server: the folder it gave.
    expect(cardWhere(undefined, `${repo}/docs`)).toBe(`${repo}/docs`);
    expect(cardWhere(null, null)).toBe('');
  });
});

describe('sending', () => {
  test('nothing goes while it answers, past the day’s limit, or at the usage limit', () => {
    expect(cannotSend(state(), 'hi', NOW)).toBe('');
    const idle = state({ answering: null });
    expect(cannotSend(idle, '  ', NOW)).toBe('');
    expect(cannotSend(idle, 'hi', NOW)).toBeNull();
    expect(cannotSend({ ...idle, today: { costUsd: 1, capUsd: 1, messages: 9 } }, 'hi', NOW)).toBe(
      "Today's limit of $1.00 is used up; the helper answers again tomorrow.",
    );
    const resets = new Date(2026, 11, 10, 18, 0).getTime();
    expect(cannotSend({ ...idle, limit: { status: 'reached', resetsAt: resets } }, 'hi', NOW)).toBe(
      'Your Claude usage limit is reached; it resets at 18:00.',
    );
    expect(
      cannotSend({ ...idle, limit: { status: 'reached', resetsAt: resets } }, 'hi', resets + 1),
    ).toBeNull();
    expect(cannotSend({ ...idle, problem: 'No claude command was found.' }, 'hi', NOW)).toBe(
      'No claude command was found.',
    );
  });

  test('a message written while it answers waits on the page, one at a time, and goes when the answer ends', () => {
    const answering = state();
    const idle = state({ answering: null });
    expect(submitOf(idle, '  hi  ', null, NOW)).toEqual({ kind: 'send', text: 'hi' });
    expect(submitOf(idle, ' ', null, NOW)).toEqual({ kind: 'keep', why: null });
    // While it answers: kept to send later; a second one is not taken.
    expect(submitOf(answering, 'and the oldest?', null, NOW)).toEqual({
      kind: 'wait',
      text: 'and the oldest?',
    });
    expect(submitOf(answering, 'more', 'and the oldest?', NOW)).toEqual({
      kind: 'keep',
      why: 'One message is already waiting; edit or withdraw it first.',
    });
    // Past the day's limit nothing goes, and it says why.
    const spent = { ...idle, today: { costUsd: 1, capUsd: 1, messages: 9 } };
    expect(submitOf(spent, 'hi', null, NOW)).toEqual({
      kind: 'keep',
      why: "Today's limit of $1.00 is used up; the helper answers again tomorrow.",
    });

    // The answer ends: the waiting message goes; while it answers it still waits.
    expect(releaseOf(answering, 'and the oldest?', NOW)).toBeNull();
    expect(releaseOf(idle, null, NOW)).toBeNull();
    expect(releaseOf(idle, 'and the oldest?', NOW)).toEqual({
      kind: 'send',
      text: 'and the oldest?',
    });
    // It cannot go (the day's limit reached by that answer): back to the input, unsent.
    expect(releaseOf(spent, 'and the oldest?', NOW)).toEqual({
      kind: 'back',
      text: 'and the oldest?',
    });

    // Edit, Stop or Esc put it back in the input, before anything typed since.
    expect(backToInput('', 'and the oldest?')).toBe('and the oldest?');
    expect(backToInput('  ', 'and the oldest?')).toBe('and the oldest?');
    expect(backToInput('also this', 'and the oldest?')).toBe('and the oldest?\nalso this');
  });

  test('times and money as the panel says them', () => {
    // By the clock and date-format settings, as every other time.
    const today = new Date(2026, 11, 10, 9, 5).getTime();
    const before = new Date(2026, 11, 9, 14, 5).getTime();
    try {
      setTimePrefs({ timeFormat: '24h', dateFormat: 'd MMM yyyy' });
      expect(clockOf(today, NOW)).toBe('09:05');
      expect(clockOf(before, NOW)).toBe('9 Dec, 14:05');
      setTimePrefs({ timeFormat: '12h', dateFormat: 'yyyy-MM-dd' });
      expect(clockOf(today, NOW)).toBe('9:05 AM');
      expect(clockOf(before, NOW)).toBe('2026-12-09, 2:05 PM');
    } finally {
      setTimePrefs({});
    }
    expect(money(0.002)).toBe('<$0.01');
    expect(money(0)).toBe('$0.00');
    expect(money(1)).toBe('$1.00');
  });
});

describe('the daily cost line’s tooltip', () => {
  test('names the cap and where it is changed, in the Settings page’s own words', () => {
    const group = SETTING_GROUPS.find((g) => g.id === 'helper')?.label;
    const label = SETTINGS.find((d) => d.key === 'helperDailyBudgetUsd')?.label;
    const hint = HELPER_TEXT.todayHint('$1.00');
    expect(hint).toContain('$1.00 a day');
    expect(hint).toContain(`Settings, ${group}, ${label}`);
  });
});

describe('where the panel stands', () => {
  test('over a message box at the window’s foot, else at the corner; never past the middle', () => {
    expect(helperBottom(900, null)).toBe(HELPER_CORNER);
    expect(helperBottom(900, { top: 811, bottom: 851 })).toBe(97);
    // A box in the middle of a page covers nothing at the corner.
    expect(helperBottom(900, { top: 289, bottom: 329 })).toBe(HELPER_CORNER);
    expect(helperBottom(900, { top: 200, bottom: 851 })).toBe(450);
  });
});
