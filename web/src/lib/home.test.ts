import { describe, expect, test } from 'bun:test';
import type {
  HostedSession,
  Milestone,
  SessionCard,
  TodoBlocker,
  TodoDialog,
  TodoItem,
} from '@shared/types';
import { marksOf } from './card-mark';
import {
  type HomeTodo,
  holdsUp,
  homeMark,
  homeShows,
  lineTitle,
  type NeedsCard,
  needsCards,
  needsLines,
  newItems,
  sinceOf,
  stoppedOrDue,
  todoSecond,
  WALL_CAP,
  WALL_DAYS,
  type WallItem,
  wallRange,
  wallTiles,
} from './home';
import { needsYou } from './needs-you';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 18, 15, 0).getTime();

describe('needs you', () => {
  const item = (id: string) => ({ record: { id, state: 'open' } }) as unknown as TodoItem;
  const dialog = (session: string) => ({ session: { id: session } }) as unknown as TodoDialog;

  test('Claude Code’s dialogs first, then the items in To do’s order', () => {
    const cards = needsCards({ items: [item('q2'), item('a1')], dialogs: [dialog('s1')] });
    expect(cards.map((c) => c.key)).toEqual(['dialog-s1', 'q2', 'a1']);
    expect(cards.map((c) => c.kind)).toEqual(['dialog', 'item', 'item']);
  });

  test('what blocks a session stands above everything, and its line holds the session up', () => {
    const blocker = { id: 'b1', what: 'merging', by: 'rule', guard: null, why: null, since: NOW };
    const entry = { blocker, session: { id: 's2' } } as unknown as TodoBlocker;
    const cards = needsCards({ items: [item('a1')], dialogs: [dialog('s1')], blockers: [entry] });
    expect(cards.map((c) => c.key)).toEqual(['blocker-b1', 'dialog-s1', 'a1']);
    const first = needsLines(cards.slice(0, 1), [], [])[0];
    expect(first).toMatchObject({
      what: 'Blocked',
      text: 'merging: a permission rule refused',
      session: 's2',
      at: NOW,
    });
    expect(first && holdsUp(first)).toBe(true);
  });

  test('a question its session went on without is not among them', () => {
    const wentOn = { text: 'Took blue', at: NOW };
    const quiet = { record: { id: 'q9', kind: 'question', state: 'open', wentOn } };
    const cards = needsCards({ items: [quiet as unknown as TodoItem, item('a1')], dialogs: [] });
    expect(cards.map((c) => c.key)).toEqual(['a1']);
  });

  test('the home pane, not the intro, whenever something needs the owner, whoever runs it', () => {
    // An open question of a session Vitrine does not run, and no session run by Vitrine.
    const elsewhere = needsCards({ items: [item('q-terminal')], dialogs: [] });
    expect(homeShows(0, elsewhere.length)).toBe(true);
    expect(homeShows(0, needsCards({ items: [], dialogs: [dialog('s1')] }).length)).toBe(true);
    // Nothing needs the owner: the intro only when Vitrine runs no session.
    expect(homeShows(0, 0)).toBe(false);
    expect(homeShows(3, 0)).toBe(true);
    // The list not loaded yet: the home pane, as before.
    expect(homeShows(null, 0)).toBe(true);
    expect(homeShows(0, needsCards(undefined).length)).toBe(false);
  });

  test('nothing loaded yet, or an older server without dialogs', () => {
    expect(needsCards(undefined)).toEqual([]);
    expect(needsCards({ items: [item('a1')] }).map((c) => c.key)).toEqual(['a1']);
  });
});

describe('what waits, one line each', () => {
  const MIN = 60_000;
  const dialog = (over: object) =>
    ({
      kind: 'dialog',
      key: 'dialog-s1',
      dialog: {
        session: { id: 's1', hostedId: 'h1' },
        kind: 'permission',
        waitingFor: 'permission to run Bash',
        asking: null,
        tool: null,
        action: null,
        since: NOW - MIN,
        ...over,
      },
    }) as unknown as NeedsCard;
  const item = (record: object) =>
    ({
      kind: 'item',
      key: 'r1',
      item: {
        session: { id: 's2' },
        record: { id: 'r1', state: 'open', updatedAt: NOW - MIN, ...record },
      },
    }) as unknown as NeedsCard;
  const hosted = (id: string, over: object) =>
    ({
      id,
      state: 'running',
      archivedAt: null,
      exitReason: null,
      ...over,
    }) as unknown as HostedSession;
  const card = (id: string, over: object = {}) => ({ id, ...over }) as unknown as SessionCard;
  const words = (cards: NeedsCard[]) => needsLines(cards, [], []).map((l) => [l.what, l.text]);

  test('a dialog says what it asks: the command, else Claude’s words, or the question', () => {
    expect(words([dialog({ tool: 'Bash', action: 'git push' })])).toEqual([
      ['Permission', 'Bash, git push'],
    ]);
    expect(words([dialog({})])).toEqual([['Permission', 'run Bash']]);
    const asking = { questions: [{ question: 'Which branch?' }, { question: 'And when?' }] };
    expect(words([dialog({ kind: 'question', asking })])).toEqual([['Question', 'Which branch?']]);
    expect(words([dialog({ kind: 'other', waitingFor: null })])).toEqual([['Waits for you', null]]);
    const refused = 'Opus 5.6 refused to answer';
    expect(words([dialog({ kind: 'other', waitingFor: refused })])).toEqual([
      ['Waits for you', refused],
    ]);
  });

  test('an item says its kind and its text, since its last change, and opens its card', () => {
    const question = item({ kind: 'question', text: 'Keep it?' });
    const [line] = needsLines([question], [], []);
    expect(line).toMatchObject({ what: 'Question', text: 'Keep it?', at: NOW - MIN });
    expect(line?.card).toBe(question);
    expect(line?.hosted).toBeNull();
    expect(words([item({ kind: 'action', actionKind: 'comment', text: 'Reply' })])[0]?.[1]).toBe(
      'Reply',
    );
  });

  test('a session that crashed in the last day, not one stopped, older or archived', () => {
    const crashed = { state: 'exited', exitReason: 'crashed', exitCode: 1 };
    const lines = stoppedOrDue(
      [
        hosted('old', { ...crashed, exitedAt: NOW - 2 * DAY }),
        hosted('first', { ...crashed, exitedAt: NOW - 9 * MIN }),
        hosted('last', { ...crashed, exitedAt: NOW - 2 * MIN, exitCode: null }),
        hosted('stopped', { ...crashed, exitReason: 'stopped', exitedAt: NOW }),
        hosted('archived', { ...crashed, exitedAt: NOW, archivedAt: NOW }),
      ],
      NOW,
    );
    expect(lines.map((l) => l.key)).toEqual(['stopped-last', 'stopped-first']);
    expect(lines.map((l) => l.text)).toEqual(['by a signal', 'code 1']);
    expect(lines[0]).toMatchObject({ what: 'Stopped with an error', card: null });
  });

  test('a wake-up due or held, not one still to come', () => {
    const wake = (at: number, state: string) => ({
      id: 'w',
      at,
      state,
      why: null,
      note: 'Check CI',
    });
    const lines = stoppedOrDue(
      [
        hosted('later', { wakeUps: [wake(NOW + 5 * MIN, 'active')] }),
        hosted('due', { wakeUps: [wake(NOW - MIN, 'active')] }),
        hosted('held', { wakeUps: [wake(NOW + 5 * MIN, 'held')] }),
      ],
      NOW,
    );
    expect(lines.map((l) => l.key)).toEqual(['wake-due', 'wake-held']);
    expect(lines.every((l) => l.text?.endsWith('Check CI'))).toBe(true);
    // Never an age ahead of now.
    expect(lines.map((l) => l.at)).toEqual([NOW - MIN, NOW]);
  });

  // One world, as the server tells it three ways: To do's list, the board's cards, the hosted ones.
  const CARDS = [
    item({ kind: 'question', text: 'Keep it?' }),
    dialog({ kind: 'question', waitingFor: 'Which branch?' }),
  ];
  const BOARD = [
    card('s1', { status: 'waiting' }),
    card('s2', { status: 'idle', openQuestions: 1 }),
    card('s3', { status: 'ended', checks: { state: 'verified', waiting: true, at: NOW - DAY } }),
    card('s4', { status: 'ended', checks: { state: 'read', waiting: true, at: NOW - MIN } }),
    card('gone', { archived: true, checks: { state: 'read', waiting: true, at: NOW } }),
  ];
  const RUN = [
    // Its dialog has its card already.
    hosted('h1', { claudeSessionId: 's1', status: null, dialog: 'trust' }),
    hosted('t', {
      status: null,
      dialog: 'shell',
      dialogText: 'Update now? [y/n]',
      startedAt: NOW - MIN,
    }),
    hosted('w', { wakeUps: [{ at: NOW - MIN, state: 'active', why: null, note: '' }] }),
    hosted('c', { state: 'exited', exitReason: 'crashed', exitCode: 1, exitedAt: NOW }),
  ];

  test('the order: what asks now, the open items, the checks newest first; each once', () => {
    const lines = needsLines(CARDS, BOARD, RUN);
    expect(lines.map((l) => l.key)).toEqual([
      'dialog-s1',
      'screen-t',
      'r1',
      'check-s4',
      'check-s3',
    ]);
    expect(lines[1]?.text).toBe('Update now? [y/n]');
    // The folder's trust, in the words its row in the list has.
    const trust = hosted('f', { status: null, dialog: 'trust', startedAt: NOW });
    expect(needsLines([], [], [trust])[0]?.text).toBe('Asks to trust this folder');
    expect(lines[3]).toMatchObject({ what: 'Waiting for your check', text: 'Read only' });
  });

  test('as many lines as "Needs you" counts everywhere else', () => {
    const lines = needsLines(CARDS, BOARD, RUN);
    expect(needsYou(BOARD, RUN)).toEqual({ asking: 2, items: 1, checks: 2, count: lines.length });
  });

  test('what Vitrine does by itself, reminders and improvements are lines too, and counted', () => {
    const todo = {
      automation: [
        { key: 'missed:r1', kind: 'missed', title: 'Morning brief', why: 'Asleep', at: NOW },
        { key: 'wake-held:w', kind: 'wake-held', title: 'w', why: '', at: NOW, scheduleId: 'w1' },
      ],
      reminders: [{ id: 'e1', kind: 'reminder', title: 'Check the deploy', notes: null, at: NOW }],
      improvements: [{ runId: 'b1', waiting: 2, global: 0, at: NOW }],
    } as unknown as HomeTodo;
    const lines = needsLines(CARDS, BOARD, RUN, todo);
    expect(lines.map((l) => l.key)).toEqual([
      'dialog-s1',
      'screen-t',
      'automation-missed:r1',
      'automation-wake-held:w',
      'reminder-e1',
      'r1',
      'check-s4',
      'check-s3',
      'improvement-b1',
    ]);
    expect(lines[2]).toMatchObject({
      what: 'Missed run',
      todo: { key: 'automation-missed:r1', title: 'Morning brief', kind: 'automation' },
    });
    // One item is put off: the board's cards still hold it, To do's list does not.
    const board = [...BOARD, card('s5', { openActions: 1 })];
    const counts = { automation: 2, reminders: 1, improvements: 1, later: 1 };
    expect(needsYou(board, RUN, counts).count).toBe(lines.length);
    // A held wake-up is said once.
    const held = hosted('w', { wakeUps: [{ id: 'w1', at: NOW, state: 'held', why: null }] });
    expect(stoppedOrDue([held], NOW, new Set(['w1']))).toEqual([]);
  });

  test('a line has the mark of its session’s card, and none where no session asks', () => {
    const bug = { name: 'lucide:bug', color: 'violet', by: 'agent' } as const;
    const marks = marksOf([card('s1', { icon: bug })], []);
    const todo = {
      automation: [
        { key: 'missed:r1', kind: 'missed', title: 'Morning brief', why: 'Asleep', at: NOW },
        { key: 'held:w', kind: 'wake-held', title: 'Import', why: '', at: NOW, sessionId: 'c7' },
      ],
      improvements: [{ runId: 'b1', waiting: 2, global: 0, at: NOW }],
    } as unknown as HomeTodo;
    const run = RUN.map((s) => ({ ...s, cwd: '/work/shop' }));
    const lines = needsLines(CARDS, BOARD, run, todo);
    const seeds = lines.map((l) => [l.key, homeMark(l, marks)?.seed ?? null]);
    expect(Object.fromEntries(seeds)).toMatchObject({
      'dialog-s1': 's1',
      'screen-t': 't',
      'automation-missed:r1': null,
      'automation-held:w': 'c7',
      'check-s4': 's4',
      'improvement-b1': null,
    });
    const asked = lines.find((l) => l.key === 'dialog-s1');
    expect(asked && homeMark(asked, marks)?.icon).toEqual(bug);
  });

  test('what stopped or came due is not among them: crashed first, then the wake-ups', () => {
    expect(stoppedOrDue(RUN, NOW).map((l) => l.key)).toEqual(['stopped-c', 'wake-w']);
  });

  test('a line says the question or the command itself, and its kind only where it must', () => {
    const lines = needsLines(
      [
        dialog({ kind: 'permission', tool: 'Bash', action: 'docker compose up' }),
        dialog({ session: { id: 's2' }, kind: 'other', waitingFor: 'input needed' }),
        item({ kind: 'question', text: 'Keep it?' }),
      ],
      [card('s3', { checks: { state: 'read', waiting: true, at: NOW } })],
      [],
    );
    expect(lines.map(lineTitle)).toEqual([
      'Run docker compose up?',
      'Waits for you: input needed',
      'Keep it?',
      's3',
    ]);
    // A session to check and what is decided on To do are named first; what it is and why it waits
    // come under it.
    expect(lines.slice(3).map(todoSecond)).toEqual(['Waiting for your check · Read only']);
    const todo = {
      automation: [
        {
          kind: 'proposed',
          id: 'r1',
          title: 'Weekly check',
          why: 'On demand, in /srv/shop. A session proposed it.',
          at: NOW,
        },
      ],
      improvements: [{ batch: { id: 'b1' }, id: 'b1', waiting: 3, global: 0, at: NOW }],
    } as unknown as HomeTodo;
    const decided = needsLines([], [], [], todo);
    expect(decided.map(lineTitle)).toEqual(['Weekly check', 'Improvements: 3 changes to decide']);
    expect(decided.map(todoSecond)).toEqual([
      'Proposed routine · On demand, in /srv/shop. A session proposed it.',
      null,
    ]);
    // What a session stands still for wears the diamond, the rest a ring.
    expect(lines.map(holdsUp)).toEqual([true, true, false, false]);
  });
});

describe('the since-mark', () => {
  test('the wall looks back to the mark, the last day without one, a week at most', () => {
    expect(sinceOf(NOW - 3600_000, NOW)).toBe(NOW - 3600_000);
    expect(sinceOf(null, NOW)).toBe(NOW - DAY);
    expect(sinceOf(NOW - 30 * DAY, NOW)).toBe(NOW - WALL_DAYS * DAY);
  });

  test('the days asked for: from the mark’s day to today', () => {
    expect(wallRange(NOW - 2 * DAY, NOW)).toEqual({ from: '2026-12-16', to: '2026-12-18' });
    expect(wallRange(NOW - 1000, NOW)).toEqual({ from: '2026-12-18', to: '2026-12-18' });
  });
});

describe('the wall', () => {
  const thumb = { key: 'k', width: 320, height: 180 };
  const milestone = (m: Partial<Milestone>): Milestone => ({
    at: NOW,
    sessionId: 's1',
    kind: 'item',
    text: null,
    ref: '1',
    status: null,
    itemKind: 'image',
    recordKind: null,
    recordState: null,
    decision: null,
    thumb,
    ...m,
  });

  test('only pictures and videos after the mark, newest first, each once', () => {
    const since = NOW - 10 * 60_000;
    const days = [
      {
        milestones: [
          milestone({ ref: '1', at: since - 1 }),
          milestone({ ref: '2', at: since + 1, text: 'Before' }),
          milestone({ ref: '3', at: since + 5, itemKind: 'video', thumb: null }),
          milestone({ ref: '4', at: since + 3, itemKind: 'diagram' }),
          milestone({ ref: '5', at: since + 4, kind: 'commit', itemKind: null }),
          milestone({ ref: '6', at: since + 2, thumb: null }),
        ],
      },
      {
        milestones: [
          milestone({ ref: '2', at: since + 1 }),
          milestone({ ref: '7', at: since + 9 }),
        ],
      },
    ];
    const items = newItems(days, since);
    expect(items.map((i) => i.itemId)).toEqual([7, 3, 2]);
    expect(items[1]).toEqual({
      itemId: 3,
      sessionId: 's1',
      kind: 'video',
      title: null,
      at: since + 5,
      thumb: null,
    });
    expect(items[2]?.title).toBe('Before');
  });

  const wall = (kinds: string): WallItem[] =>
    [...kinds].map((k, i) => ({
      itemId: i + 1,
      sessionId: `s${i % 3}`,
      kind: k === 'v' ? 'video' : 'image',
      title: null,
      at: NOW - i * 1000,
      thumb,
    }));

  test('the newest video first, then the rest by time', () => {
    expect(wallTiles(wall('iivivi'), 6).map((t) => t.itemId)).toEqual([3, 1, 2, 4, 5, 6]);
    expect(wallTiles(wall('iii')).map((t) => t.itemId)).toEqual([1, 2, 3]);
  });

  test('one row, and Show all brings the rest', () => {
    const many = wall('i'.repeat(WALL_CAP + 5));
    expect(wallTiles(many)).toHaveLength(WALL_CAP);
    expect(wallTiles(many, many.length)).toHaveLength(WALL_CAP + 5);
  });

  test('nothing new: an empty wall', () => {
    expect(wallTiles([])).toEqual([]);
  });
});
