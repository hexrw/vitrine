import { describe, expect, test } from 'bun:test';
import type {
  HostedSession,
  ReminderEntry,
  SessionCard,
  SystemAsk,
  TodoAutomation,
  TodoBlocker,
  TodoDialog,
  TodoImprovements,
  TodoItem,
  TodoSession,
} from '@shared/types';
import { marksOf } from './card-mark';
import type { Ask } from './panel';
import { groupTodo } from './todo';
import {
  countLines,
  currentLine,
  dialogWords,
  groupSections,
  lineLook,
  lineMark,
  lineSessionId,
  openSections,
  saidByCard,
  searchLines,
  stepLine,
  type TodoOpen,
  viewsShown,
} from './todo-lines';

const NOW = Date.UTC(2026, 11, 7, 12);

const session = (id: string, over: Partial<TodoSession> = {}): TodoSession => ({
  id,
  name: `Session ${id}`,
  summary: null,
  status: 'idle',
  project: null,
  projectId: null,
  ticket: null,
  workItemId: null,
  hostedId: null,
  ...over,
});

const item = (
  id: string,
  record: Record<string, unknown> = {},
  of: TodoSession = session('s'),
): TodoItem =>
  ({
    record: {
      id,
      kind: 'action',
      actionKind: 'message',
      state: 'open',
      text: `Item ${id}`,
      to: null,
      why: null,
      where: null,
      draft: null,
      updatedAt: NOW,
      closedAt: null,
      ...record,
    },
    ref: id,
    versions: 1,
    session: of,
    expiresAt: null,
    purgeAt: null,
  }) as unknown as TodoItem;

const dialog = (over: Partial<TodoDialog> = {}): TodoDialog => ({
  session: session('d'),
  kind: 'permission',
  waitingFor: 'permission prompt',
  asking: null,
  tool: 'Bash',
  action: 'git push',
  since: NOW,
  ...over,
});

const answered = (id: string, of: string): TodoItem =>
  item(id, { kind: 'question', state: 'answered', delivery: { state: 'waiting' } }, session(of));

const ASKED: SystemAsk = {
  id: 'y1',
  sessionId: 'y',
  projectId: null,
  session: { id: 'y', title: 'Try the page', project: 'shop', hostedId: 'hy' },
  action: 'open-url',
  place: null,
  target: 'http://localhost:5173/',
  folder: '',
  fixed: 'localhost:5173',
  why: '',
  state: 'waiting',
  ready: false,
  decidedBy: null,
  reach: null,
  outcome: null,
  say: null,
  createdAt: NOW,
  decidedAt: null,
  endedAt: null,
  lapsesAt: NOW + 1,
};

const OPEN: TodoOpen = {
  asks: [{ key: 'k', session: session('d'), dialog: dialog(), request: null, since: NOW } as Ask],
  automation: [
    { key: 'missed:m', kind: 'missed', title: 'Morning brief', why: 'The Mac slept', at: NOW },
  ],
  blockers: [
    {
      blocker: { id: 'b1', what: 'merging pull request 99', by: 'auto', guard: null, since: NOW },
      session: session('blk', { name: 'Ship it' }),
    },
  ] as unknown as TodoBlocker[],
  screens: [{ id: 'h1', title: 'Print the labels', cwd: '/x' } as unknown as HostedSession],
  system: [ASKED],
  reminders: [
    { id: 'r1', kind: 'reminder', title: 'Check the deploy', at: NOW, links: {} },
  ] as unknown as ReminderEntry[],
  groups: groupTodo([item('a'), item('b', {}, session('t', { name: 'Fix the cart' }))], 'session'),
  checks: [
    { id: 'c', name: 'Invoices', checks: { waiting: true, at: NOW } },
  ] as unknown as SessionCard[],
  improvements: [{ runId: 'i', waiting: 3, global: 0, at: NOW }] as unknown as TodoImprovements[],
  waiting: [answered('q1', 'w'), answered('q2', 'w')],
  waitingGone: [answered('q3', 'g')],
};

describe('a blocker’s line', () => {
  const line = openSections(OPEN, NOW)[0]?.lines[0];

  test('says what and who refused, whose it is, and has the stop sign', () => {
    if (line?.kind !== 'blocker') throw new Error('no blocker first');
    expect(line.key).toBe('blocker-b1');
    const look = lineLook(line, NOW);
    expect(look.text).toBe('merging pull request 99: the safety check refused');
    expect([look.shape, look.second, look.at]).toEqual(['blocked', 'Ship it', NOW]);
    expect(lineSessionId(line)).toBe('blk');
    expect(saidByCard(line)).toBe(true);
  });
});

describe('the open view’s sections', () => {
  test('what stands still first, then the items, then what can wait', () => {
    const sections = openSections(OPEN, NOW);
    expect(sections.map((s) => s.key)).toEqual([
      'blockers',
      'asks',
      'system',
      'automation',
      'reminders',
      'session-s',
      'session-t',
      'checks',
      'improvements',
      'answers',
      'left',
    ]);
    expect(sections.map((s) => s.label)).toContain('2 answers waiting');
    const keys = sections.flatMap((s) => s.lines.map((l) => l.key));
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('the count is the lines that wait: answers on their way do not', () => {
    expect(countLines(openSections(OPEN, NOW))).toBe(10);
  });

  test('a question its session went on without stands apart, says with what, and is not counted', () => {
    const wentOn = { text: 'Kept it under the items.', at: NOW };
    const quiet = item('w', { kind: 'question', defaultAction: 'wait', wentOn });
    const groups = groupTodo([quiet, item('a')], 'session');
    const sections = openSections({ ...OPEN, groups }, NOW);
    expect(sections.map((s) => [s.key, s.lines.map((l) => l.key)])).toContainEqual([
      'went-on',
      ['w'],
    ]);
    expect(sections.find((s) => s.key === 'session-s')?.lines.map((l) => l.key)).toEqual(['a']);
    expect(countLines(sections)).toBe(9);
    const look = lineLook({ kind: 'item', key: 'w', item: quiet }, NOW, false);
    expect(look.second).toBe('Went on with: Kept it under the items');
    // Alone in its group, it leaves no empty heading behind.
    const alone = openSections({ ...OPEN, groups: groupTodo([quiet], 'session') }, NOW);
    expect(alone.map((s) => s.key)).not.toContain('session-s');
  });

  test('nothing listed, no section', () => {
    const none = { asks: [], screens: [], system: [], automation: [], reminders: [], groups: [] };
    const rest = { blockers: [], checks: [], improvements: [], waiting: [], waitingGone: [] };
    expect(openSections({ ...none, ...rest }, NOW)).toEqual([]);
  });

  test('a group’s heading ends with the reason its first item stands there; a closed one never', () => {
    const waits = item('q', { kind: 'question', waitingUntil: NOW + 1 });
    const groups = groupTodo([waits, item('a')], 'session');
    expect(groupSections(groups, NOW)[0]?.reason).toBe('waits for you now');
    expect(groupSections(groups, null)[0]?.reason).toBeNull();
    // One list under no heading has nowhere to say it.
    expect(groupSections(groupTodo([waits], 'none'), NOW)[0]?.reason).toBeNull();
  });
});

describe('a line’s look', () => {
  const look = (it: TodoItem, named: boolean) =>
    lineLook({ kind: 'item', key: it.record.id, item: it }, NOW, named);

  test('a diamond only while a session stands still for it', () => {
    expect(lineLook({ kind: 'dialog', key: 'd', ask: OPEN.asks[0] as Ask }, NOW).shape).toBe(
      'waiting',
    );
    expect(look(item('q', { kind: 'question', waitingUntil: NOW + 1 }), true)).toMatchObject({
      shape: 'waiting',
      tone: 'waiting',
    });
    expect(look(item('q', { kind: 'question' }), true)).toMatchObject({
      shape: 'idle',
      tone: 'plain',
    });
    expect(look(item('a', { state: 'done', closedAt: NOW }), true).shape).toBe('done');
    expect(look(item('a', { state: 'dropped', closedAt: NOW }), true).shape).toBe('asleep');
  });

  test('what a session asks to have done here says what, with a diamond and whose it is', () => {
    const line = lineLook({ kind: 'system', key: 'system-y1', ask: ASKED }, NOW);
    expect(line.text).toBe('Open an address: http://localhost:5173/');
    expect(line).toMatchObject({ second: 'Try the page', shape: 'waiting', at: NOW });
  });

  test('a routine only waits; a session whose wake-up is held stands still', () => {
    const entry = (kind: TodoAutomation['kind']) =>
      lineLook(
        { kind: 'automation', key: 'a', entry: { key: 'a', kind, title: 'T', why: 'W', at: NOW } },
        NOW,
      );
    expect(entry('missed')).toMatchObject({ shape: 'idle', second: 'Missed run · W' });
    expect(entry('proposed').shape).toBe('idle');
    expect(entry('wake-held').shape).toBe('waiting');
    expect(entry('carry-on').shape).toBe('waiting');
  });

  test('its session where no heading says it, else what is asked', () => {
    const of = session('s', { ticket: 'SHOP-42', name: 'Fix the cart' });
    const send = item('a', { to: 'Design' }, of);
    expect(look(send, true).second).toBe('SHOP-42 Fix the cart');
    expect(look(send, false).second).toBe('Send a message, to Design');
    const asks = item('q', { kind: 'question', defaultAction: 'keep it' }, of);
    expect(look(asks, false).second).toBe('Meanwhile: keep it');
    const ended = session('s', { status: 'ended' });
    expect(look(item('a', {}, ended), false).second).toBe('Send a message · Its session has ended');
  });

  test('put off, it says when it comes back; back at its time, since when', () => {
    expect(look({ ...item('a'), laterUntil: NOW + 5 }, true).until).toBe(NOW + 5);
    expect(look(item('a'), true).until).toBeUndefined();
    expect(look({ ...item('a'), backAt: NOW }, true).second).toMatch(
      /^Back since \d.* · Session s$/,
    );
  });

  test('a dialog in one line: the question, the call, or what it waits for', () => {
    // As the session's row in the Sessions list asks it (lib/session-row.ts).
    expect(dialogWords(dialog())).toBe('Run git push?');
    const asking = { questions: [{ question: 'Which port?', options: [] }] };
    expect(
      dialogWords(dialog({ kind: 'question', tool: null, action: null, asking: asking as never })),
    ).toBe('Which port?');
    expect(dialogWords(dialog({ tool: null, action: null }))).toBe('permission prompt');
    // A file is named by its end; a plan says that it is one.
    expect(dialogWords(dialog({ tool: 'Edit', action: '/srv/shop/src/price/round.ts' }))).toBe(
      'Edit round.ts?',
    );
    expect(dialogWords(dialog({ kind: 'other', tool: 'ExitPlanMode', action: null }))).toBe(
      'Claude has a plan for you to approve',
    );
  });

  test('a held permission reads as one, whatever Claude Code calls what it waits for', () => {
    const other = dialog({ kind: 'other', tool: null, action: null });
    const held = { kind: 'permission', tool: 'Bash', target: 'git push', questions: null } as const;
    expect(dialogWords(other, held)).toBe('Run git push?');
  });

  test('a request held here says its question before the list read last knows it', () => {
    const early = dialog({ kind: 'question', tool: 'AskUserQuestion', action: null, asking: null });
    const questions = [
      {
        question: 'Where to?',
        header: null,
        multiSelect: false,
        options: [],
        answer: null,
        notes: null,
      },
    ];
    const held = { kind: 'question', tool: 'AskUserQuestion', target: null, questions } as const;
    expect(dialogWords(early, held)).toBe('Where to?');
    expect(dialogWords(early, { ...held, kind: 'plan', questions: null })).toMatch(
      /^Claude has a plan/,
    );
  });

  test('a permission held here says its call before the list read last knows it', () => {
    const early = dialog({ tool: null, action: null, waitingFor: 'permission to run Bash' });
    expect(dialogWords(early)).toBe('permission to run Bash');
    const held = { kind: 'permission', tool: 'Bash', questions: null } as const;
    expect(dialogWords(early, { ...held, target: 'cd /srv/shop && bun run build' })).toBe(
      'Run bun run build?',
    );
    // Nothing one line can say of it: what its card asks.
    expect(dialogWords(early, { ...held, target: null })).toBe('Run a command?');
  });

  test('open under its line, an item says there what its detail does not', () => {
    const open = (it: TodoItem, named: boolean) =>
      lineLook({ kind: 'item', key: it.record.id, item: it }, NOW, named, true).second;
    const of = session('s', { name: 'Fix the cart' });
    const asks = item('q', { kind: 'question', defaultAction: 'keep it' }, of);
    // What it does meanwhile stands over its answer field, with the button that agrees to it.
    expect(open(asks, false)).toBe('Question');
    expect(open(item('a', { to: 'Design' }, of), false)).toBe('Send a message, to Design');
    expect(open(item('a', {}, of), true)).toBe('Fix the cart');
    const entry = { key: 'a', kind: 'missed', title: 'T', why: 'W', at: NOW } as TodoAutomation;
    const line = { kind: 'automation', key: 'a', entry } as const;
    expect(lineLook(line, NOW, true, true).second).toBe('Missed run');
  });
});

describe('whose a line is, as the mark at its left', () => {
  const bug = { name: 'lucide:bug', color: 'violet', by: 'agent' } as const;
  const marks = marksOf(
    [{ id: 'd', name: 'Session d', cwd: '/x', ticket: null, icon: bug } as unknown as SessionCard],
    [],
  );
  const lines = openSections(OPEN, NOW).flatMap((s) => s.lines);
  const of = (kind: string) => {
    const line = lines.find((l) => l.kind === kind);
    if (!line) throw new Error(`no ${kind}`);
    return lineMark(line, marks);
  };

  test('its session’s, with the icon the board has for it', () => {
    expect(of('dialog')).toEqual({ icon: bug, label: 'Session d', seed: 'd' });
    expect(of('item')).toEqual({ icon: null, label: 'Session s', seed: 's' });
    expect(of('system')?.seed).toBe('y');
    expect(of('check')?.seed).toBe('c');
    expect(of('answers')?.seed).toBe('w');
  });

  test('the session a line leads to is the one it is marked with', () => {
    for (const line of lines) {
      expect(lineSessionId(line) ?? undefined).toBe(lineMark(line, marks)?.seed);
    }
  });

  test('a session that asks before Claude has started: the mark of its card', () => {
    expect(of('screen')).toEqual({ icon: null, label: 'Print the labels', seed: 'h1' });
  });

  test('none for a routine, a batch and a reminder about no session', () => {
    expect(of('automation')).toBeNull();
    expect(of('improvement')).toBeNull();
    expect(of('reminder')).toBeNull();
    const about = { sessionId: 'd', sessionTitle: 'Session d' };
    const entry = { ...OPEN.reminders[0], links: about } as unknown as ReminderEntry;
    expect(lineMark({ kind: 'reminder', key: 'r', entry }, marks)?.icon).toEqual(bug);
  });
});

describe('the current line', () => {
  test('a step moves one line and stops at the ends', () => {
    const ids = ['a', 'b', 'c'];
    expect(stepLine(ids, 'a', 1)).toBe('b');
    expect(stepLine(ids, 'c', 1)).toBe('c');
    expect(stepLine(ids, 'a', -1)).toBe('a');
    expect(stepLine(ids, null, 1)).toBe('a');
    expect(stepLine([], null, 1)).toBeNull();
  });

  test('chosen on arrival, kept while listed, handed on to the next one once it leaves', () => {
    expect(currentLine([], ['a', 'b'], null)).toBe('a');
    expect(currentLine(['a', 'b'], ['x', 'a', 'b'], 'b')).toBe('b');
    expect(currentLine(['a', 'b', 'c'], ['a', 'c'], 'b')).toBe('c');
    // Several left at once, or the last one did.
    expect(currentLine(['a', 'b', 'c', 'd'], ['a', 'd'], 'b')).toBe('d');
    expect(currentLine(['a', 'b', 'c'], ['a', 'b'], 'c')).toBe('b');
    expect(currentLine(['a'], [], 'a')).toBeNull();
    // Another view's list.
    expect(currentLine(['a'], ['x', 'y'], 'a')).toBe('x');
  });
});

describe('the field over the list', () => {
  const found = (query: string) =>
    searchLines(openSections(OPEN, NOW), query).flatMap((s) => s.lines.map((l) => l.key));

  test('every word, in the item, its session or its section', () => {
    expect(found('item b')).toEqual(['b']);
    expect(found('the cart')).toEqual(['b']);
    expect(found('PUSH git')).toEqual(['dialog-d']);
    expect(found('labels')).toEqual(['screen-h1']);
    expect(found('nothing like it')).toEqual([]);
  });

  test('empty, it keeps everything', () => {
    expect(found('  ').length).toBe(12);
  });
});

test('the views show once another one holds something, or is shown', () => {
  expect(viewsShown('open', [0])).toBe(false);
  expect(viewsShown('open', [0, 2])).toBe(true);
  expect(viewsShown('open', [undefined])).toBe(true);
  expect(viewsShown('closed', [0])).toBe(true);
});
