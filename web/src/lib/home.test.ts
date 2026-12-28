import { describe, expect, test } from 'bun:test';
import type { HostedSession, Milestone, SessionCard, TodoDialog, TodoItem } from '@shared/types';
import {
  type HomeTodo,
  homeBlocks,
  homeSentence,
  homeShows,
  type NeedsCard,
  needsCards,
  needsLines,
  newItems,
  sinceOf,
  stoppedOrDue,
  WALL_CAP,
  WALL_DAYS,
  type WallItem,
  wallLayout,
  wallRange,
} from './home';
import { needsYou } from './needs-you';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 18, 15, 0).getTime();

describe('the sentence', () => {
  const none = { needs: 0, working: 0, images: 0, videos: 0 };

  test('every part, in order, with the mark’s time', () => {
    expect(homeSentence({ needs: 2, working: 3, images: 9, videos: 0 }, '08:40')).toBe(
      '2 need you. 3 working. 9 new pictures since you last looked, at 08:40.',
    );
  });

  test('a part whose count is zero is left out', () => {
    expect(homeSentence({ ...none, needs: 1 }, '08:40')).toBe('1 needs you.');
    expect(homeSentence({ ...none, working: 1, videos: 1 }, '08:40')).toBe(
      '1 working. 1 new video since you last looked, at 08:40.',
    );
    expect(homeSentence({ ...none, images: 1 }, '08:40')).toBe(
      '1 new picture since you last looked, at 08:40.',
    );
  });

  test('pictures and videos together; never marked, the last day', () => {
    expect(homeSentence({ ...none, images: 4, videos: 2 }, null)).toBe(
      '6 new pictures and videos in the last day.',
    );
  });

  test('every count zero: the quiet line', () => {
    expect(homeSentence(none, '08:40')).toBe(
      'Nothing needs you, nothing is working and nothing is new since you last looked.',
    );
  });
});

describe('needs you', () => {
  const item = (id: string) => ({ record: { id, state: 'open' } }) as unknown as TodoItem;
  const dialog = (session: string) => ({ session: { id: session } }) as unknown as TodoDialog;

  test('Claude Code’s dialogs first, then the items in To do’s order', () => {
    const cards = needsCards({ items: [item('q2'), item('a1')], dialogs: [dialog('s1')] });
    expect(cards.map((c) => c.key)).toEqual(['dialog-s1', 'q2', 'a1']);
    expect(cards.map((c) => c.kind)).toEqual(['dialog', 'item', 'item']);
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
      todo: { key: 'automation-missed:r1', title: 'Morning brief' },
    });
    // One item is put off: the board's cards still hold it, To do's list does not.
    const board = [...BOARD, card('s5', { openActions: 1 })];
    const counts = { automation: 2, reminders: 1, improvements: 1, later: 1 };
    expect(needsYou(board, RUN, counts).count).toBe(lines.length);
    // A held wake-up is said once.
    const held = hosted('w', { wakeUps: [{ id: 'w1', at: NOW, state: 'held', why: null }] });
    expect(stoppedOrDue([held], NOW, new Set(['w1']))).toEqual([]);
  });

  test('what stopped or came due is not among them: crashed first, then the wake-ups', () => {
    expect(stoppedOrDue(RUN, NOW).map((l) => l.key)).toEqual(['stopped-c', 'wake-w']);
  });

  test('by session: one block each, where its most urgent line stands, its lines in order', () => {
    const lines = needsLines(
      [
        item({ kind: 'question', text: 'Keep it?' }),
        { ...item({ kind: 'action', actionKind: 'comment', text: 'Reply' }), key: 'r2' },
        dialog({ session: { id: 's2' } }),
      ],
      [card('s3', { checks: { state: 'read', waiting: true, at: NOW } }), card('s2')],
      [],
    );
    const blocks = homeBlocks(lines);
    expect(blocks.map((b) => [b.key, b.lines.map((l) => l.key)])).toEqual([
      ['s2', ['dialog-s1', 'r1', 'r2']],
      ['s3', ['check-s3']],
    ]);
    expect(homeBlocks([])).toEqual([]);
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

  test('the newest video first and wide, then the rest by time', () => {
    const layout = wallLayout(wall('iivivi'));
    expect(layout.tiles.map((t) => t.itemId)).toEqual([3, 1, 2, 4, 5, 6]);
    expect(layout.tiles.map((t) => t.wide)).toEqual([true, false, false, false, false, false]);
    expect(layout).toMatchObject({ more: 0, images: 4, videos: 2, sessions: 3 });
  });

  test('no video: by time, none wide', () => {
    const layout = wallLayout(wall('iii'));
    expect(layout.tiles.map((t) => t.itemId)).toEqual([1, 2, 3]);
    expect(layout.tiles.some((t) => t.wide)).toBe(false);
  });

  test('a cap, and Show more brings the rest', () => {
    const many = wall('i'.repeat(WALL_CAP + 5));
    expect(wallLayout(many).tiles).toHaveLength(WALL_CAP);
    expect(wallLayout(many).more).toBe(5);
    expect(wallLayout(many, 2 * WALL_CAP).tiles).toHaveLength(WALL_CAP + 5);
    expect(wallLayout(many, 2 * WALL_CAP).more).toBe(0);
  });

  test('nothing new: an empty wall', () => {
    expect(wallLayout([])).toEqual({ tiles: [], more: 0, images: 0, videos: 0, sessions: 0 });
  });
});
