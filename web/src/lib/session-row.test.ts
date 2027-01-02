import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type {
  HostedSession,
  LongWord,
  SessionBlocker,
  SessionsNowResponse,
  TodoDialog,
} from '@shared/types';
import { CONTEXT } from './glossary-context';
import { LIFECYCLE, STOPPED_EARLY, TERMINAL } from './glossary-terminal';
import {
  asksNow,
  doesNow,
  type FactWords,
  factTone,
  factWords,
  quietLine,
  type RowWorld,
  rowDetails,
  rowFailed,
  rowLine,
  rowWarning,
  secondLine,
} from './session-row';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

const hosted = (over: Partial<HostedSession> = {}): HostedSession => ({
  id: 'a',
  title: 'Fix the cart total',
  cwd: '/Users/me/Work/shop-coupon',
  claudeSessionId: 'c-a',
  backing: 'terminal',
  state: 'sleeping',
  position: 0,
  origin: 'new',
  originRef: null,
  pid: null,
  exitCode: null,
  cols: 80,
  rows: 24,
  createdAt: 1,
  updatedAt: 1,
  startedAt: null,
  exitedAt: null,
  lastAttachedAt: null,
  promptedAt: null,
  exitReason: null,
  status: null,
  waitingFor: null,
  viewers: 0,
  dialog: null,
  project: { id: 'p', name: 'shop', forge: null, forgeHost: null, repoPath: null },
  claudeTitle: null,
  tickets: [],
  pullRequest: null,
  activeAt: 1,
  statusAt: null,
  ...over,
});

test('what blocks it comes before what it does, and its details say how often it was refused today', () => {
  const blocker = { what: 'merging pull request 99', by: 'auto', guard: null, why: null };
  const s = hosted({
    state: 'running',
    status: 'busy',
    blocker: blocker as unknown as SessionBlocker,
    blockedToday: 2,
  });
  const words = 'Blocked: merging pull request 99: the safety check refused';
  expect(secondLine(s, rowLine(s, null, true, NOW), NOW)).toEqual({ text: words, tone: 'waiting' });
  const crashed = { ...s, state: 'sleeping', status: null, exitReason: 'crashed' } as HostedSession;
  expect(secondLine(crashed, rowLine(crashed, null, true, NOW), NOW)?.text).toBe(words);
  const details = rowDetails(s, {}, null, true, NOW);
  expect(details[0]).toBe(words);
  expect(details).toContain('2 refusals today');
});

test('files another session changes too: after what it does now, alone while idle, never over what it asks', () => {
  const overlaps = [{ session: { id: 'b', title: 'Pay' }, files: ['src/a.ts'], count: 2 }];
  const shared = 'Same files as “Pay”';
  const said = { text: 'Runs bun test', tone: 'plain' as const };
  const row = (over: Partial<HostedSession>) =>
    secondLine(hosted({ state: 'running', overlaps, ...over }), said, NOW);
  expect(row({ status: 'busy' })?.text).toBe(`Runs bun test · ${shared}`);
  expect(row({ status: 'idle' })).toEqual({ text: shared, tone: 'plain' });
  const waits = { for: 'run 77 to end', kind: 'run', until: NOW + HOUR, result: null };
  const wakeUps = [
    { id: 'w-1', at: NOW + HOUR, as: 'same', state: 'active', note: 'Go on', waits },
  ] as unknown as HostedSession['wakeUps'];
  expect(row({ status: 'idle', wakeUps })?.text).toEndWith(` · ${shared}`);
  expect(row({ status: 'idle', overlaps: null })).toBeNull();
  expect(row({ status: 'waiting' })).toEqual({ text: 'Runs bun test', tone: 'waiting' });
  expect(row({ state: 'sleeping', archivedAt: 5 })).toBeNull();
});

describe('secondLine: only a session with something to say has one', () => {
  const line = (over: Partial<HostedSession>, doing: string | null = null) => {
    const s = hosted(over);
    const said = rowLine(s, doing ? { words: doing, browser: false } : null, true, NOW);
    return secondLine(s, said, NOW);
  };

  test('idle, asleep, stopped by the owner, archived: none', () => {
    for (const quiet of [
      { state: 'running', status: 'idle' },
      { state: 'sleeping' },
      { state: 'exited', exitReason: 'stopped', exitedAt: NOW },
      { state: 'sleeping', archivedAt: NOW, archivedWhy: 'owner' },
    ] as const) {
      expect(line(quiet)).toBeNull();
    }
  });

  test('what asks says so in the waiting ink; what works, what it does now', () => {
    expect(line({ state: 'running', status: 'waiting' })).toMatchObject({ tone: 'waiting' });
    expect(line({ state: 'running', status: 'busy' }, 'Runs bun test')).toEqual({
      text: 'Runs bun test',
      tone: 'plain',
    });
    // With nothing known of it yet the line stays, so the row keeps its height.
    expect(line({ state: 'running', status: 'busy' })).toEqual({ text: 'Working', tone: 'plain' });
    expect(line({ state: 'sleeping', liveElsewhere: true })?.text).toMatch(/elsewhere/i);
  });

  test('stopped with an error: why, for a day, then it is quiet', () => {
    const crashed = { state: 'exited', exitReason: 'crashed', exitCode: 1 } as const;
    // The mark is red; its words are muted, as every line's that does not wait on the owner.
    expect(line({ ...crashed, exitedAt: NOW - HOUR })).toEqual({
      text: 'Crashed, code 1',
      tone: 'plain',
    });
    expect(rowFailed(hosted({ ...crashed, exitedAt: NOW - HOUR }), NOW)).toBe(true);
    expect(line({ ...crashed, exitedAt: NOW - 25 * HOUR })).toBeNull();
  });

  test('what it asks stands in place of its state, once its dialog is known', () => {
    const s = hosted({ state: 'running', status: 'waiting', waitingFor: 'permission prompt' });
    const said = rowLine(s, null, true, NOW);
    expect(secondLine(s, said, NOW)?.text).toBe('Asking now · permission prompt');
    expect(secondLine(s, said, NOW, 'Run bun test?')).toEqual({
      text: 'Run bun test?',
      tone: 'waiting',
    });
  });

  test('a wake-up that is due, and a turn a restart cut off: said without the word Idle', () => {
    const due = (at: number) =>
      line({
        state: 'running',
        status: 'idle',
        wakeUps: [
          { id: 'w-1', at, as: 'same', state: 'active', note: 'Check the deploy' },
        ] as unknown as HostedSession['wakeUps'],
      });
    // One still to come says when, and nothing of its note.
    expect(due(NOW + HOUR)?.text).toMatch(/^Wakes \d+:\d\d( [AP]M)?$/);
    expect(due(NOW - HOUR)).toEqual({ text: 'Wake-up due: Check the deploy', tone: 'plain' });
    const cut = { state: 'running', status: 'idle', restartResumedAt: NOW, cutBusy: true } as const;
    expect(line(cut)).toEqual({ text: LIFECYCLE.interrupted, tone: 'plain' });
  });

  test('at rest, what it said last; that it may have stopped too early before that', () => {
    const said = 'The total is rounded once.';
    for (const rest of [
      { state: 'running', status: 'idle' },
      { state: 'sleeping' },
      { state: 'exited', exitReason: 'stopped', exitedAt: NOW },
    ] as const) {
      expect(line({ ...rest, lastWords: said })).toEqual({ text: said, tone: 'plain' });
      expect(line({ ...rest, lastWords: said, stoppedEarly: { at: NOW } })).toEqual({
        text: STOPPED_EARLY.row,
        tone: 'plain',
      });
    }
    expect(line({ archivedAt: NOW, archivedWhy: 'owner', lastWords: said })).toBeNull();
  });

  test('what is more pressing keeps its place over what it said last', () => {
    const lastWords = 'The total is rounded once.';
    const more = { lastWords, stoppedEarly: { at: NOW } };
    const pressing: [Partial<HostedSession>, string | RegExp][] = [
      [{ state: 'running', status: 'waiting' }, /Asking now/],
      [{ state: 'running', status: 'busy' }, 'Working'],
      [{ state: 'exited', exitReason: 'crashed', exitCode: 1, exitedAt: NOW }, 'Crashed, code 1'],
      [{ state: 'sleeping', liveElsewhere: true }, /elsewhere/i],
      [
        { state: 'running', status: 'idle', cutBusy: true, restartResumedAt: NOW },
        LIFECYCLE.interrupted,
      ],
      [
        {
          state: 'running',
          status: 'idle',
          wakeUps: [
            { id: 'w-1', at: NOW - HOUR, as: 'same', state: 'active', note: 'Check the deploy' },
          ] as unknown as HostedSession['wakeUps'],
        },
        'Wake-up due: Check the deploy',
      ],
    ];
    for (const [over, words] of pressing) expect(line({ ...over, ...more })?.text).toMatch(words);
  });

  test('both stand in full in the row’s details', () => {
    const s = hosted({
      state: 'running',
      status: 'idle',
      lastWords: 'Done.',
      stoppedEarly: { at: 1 },
    });
    const details = rowDetails(s, {}, null, true, NOW);
    expect(details).toContain(TERMINAL.saidLast('Done.'));
    expect(details.some((d) => d.startsWith(STOPPED_EARLY.row))).toBe(true);
    expect(rowDetails(hosted(), {}, null, true, NOW).join()).not.toContain('Said last');
  });

  test('a long-living one about to go on says so; one its keeper holds back does not', () => {
    const rest = { state: 'running', status: 'idle', stoppedEarly: { at: NOW } } as const;
    const long = (state: LongWord) => line({ ...rest, long: { mode: 'long', state } })?.text;
    expect(long('going')).toBe('May have stopped before the end, goes on by itself');
    for (const held of ['waiting', 'paused', 'stopped'] as const)
      expect(long(held)).toBe(STOPPED_EARLY.row);
  });

  test('continued in the one started fresh from its handoff, until it is written to again', () => {
    const continuedIn = { id: 'c9', hostedId: 'h9', title: 'Cart (fresh)', at: NOW };
    const rest = { state: 'sleeping', lastWords: 'Done.', continuedIn } as const;
    expect(line({ ...rest, promptedAt: NOW - HOUR })?.text).toBe('Continued in “Cart (fresh)”');
    expect(line({ ...rest, promptedAt: NOW + 1 })?.text).toBe('Done.');
    const untitled = { ...continuedIn, title: null };
    expect(line({ ...rest, continuedIn: untitled })?.text).toBe('Continued in a new session');
    expect(rowDetails(hosted({ ...rest, promptedAt: NOW + 1 }), {}, null, true, NOW)).toContain(
      'Continued in “Cart (fresh)”',
    );
  });

  test('what a session waits for, while it rests or sleeps; not while it works', () => {
    const waits = { for: 'run 77 to end', kind: 'run', until: NOW + HOUR, result: null };
    const wakeUps = [
      { id: 'w-1', at: NOW + HOUR, as: 'same', state: 'active', note: 'Go on', waits },
    ] as unknown as HostedSession['wakeUps'];
    const said = { text: expect.stringMatching(/^Waits for run 77 to end, until /), tone: 'plain' };
    expect(line({ state: 'running', status: 'idle', wakeUps })).toEqual(said as never);
    expect(line({ sleptWhy: 'wake-up', sleptAt: NOW, wakeUps })).toEqual(said as never);
    expect(line({ state: 'running', status: 'busy', wakeUps })?.text).not.toContain('Waits for');
  });

  test('a member of a team that is blocked says so whatever it does, but what it asks comes first', () => {
    const team = { id: 't', role: 'member', word: 'blocked', said: 'no sandbox key' } as const;
    const said = { text: 'Blocked: no sandbox key', tone: 'blocked' } as const;
    const at = (over: Partial<HostedSession>) => {
      const s = hosted({ team, ...over });
      return secondLine(s, rowLine(s, null, true, NOW), NOW);
    };
    expect(at({})).toEqual(said);
    expect(at({ state: 'running', status: 'idle' })).toEqual(said);
    expect(at({ state: 'running', status: 'busy' })).toEqual(said);
    expect(at({ state: 'running', status: 'waiting' })?.tone).toBe('waiting');
    expect(at({ archivedAt: NOW })).toBeNull();
    // Another word is in the details only.
    const done = hosted({ team: { ...team, role: 'lead', word: 'done', said: null } });
    expect(secondLine(done, rowLine(done, null, true, NOW), NOW)).toBeNull();
    expect(rowDetails(done, {}, null, true, NOW)).toContain('Leads the team');
    expect(rowDetails(done, {}, null, true, NOW)).toContain('Done');
  });

  test('no second line, and no line of a comfortable list, says Idle or Sleeping', () => {
    for (const quiet of [
      { state: 'running', status: 'idle' },
      { state: 'sleeping', sleptWhy: 'idle', sleptAt: NOW - 7 * HOUR },
    ] as const) {
      expect(quietLine(hosted(quiet), true, NOW)).not.toMatch(/^(Idle|Sleeping)/);
    }
    expect(quietLine(hosted({ state: 'running', status: 'idle' }), true, NOW)).toBe('shop-coupon');
    // The folder only repeats the project: the project, so that the line is never empty.
    const same = hosted({ state: 'running', status: 'idle', cwd: '/Users/me/Work/shop' });
    expect(quietLine(same, true, NOW)).toBe('shop');
    expect(quietLine(hosted({ sleptWhy: 'idle', sleptAt: NOW - 7 * HOUR }), true, NOW)).toBe(
      'Slept after 6 h idle · 7h ago · shop-coupon',
    );
  });
});

describe('what a session does and asks, in the chat’s verbs', () => {
  const doing = (name: string, target: string | null, over: Record<string, unknown> = {}) =>
    doesNow(
      {
        now: NOW,
        sessions: {
          c: {
            call: { name, target, state: 'running', at: NOW, endAt: null, browser: false, ...over },
            browserAt: null,
            browserRunning: false,
          },
        },
      } as SessionsNowResponse,
      'c',
    );

  test('a command, a file by its name, a search', () => {
    expect(doing('Bash', 'bun test')).toBe('Runs bun test');
    expect(doing('Bash', 'cd /Users/me/Work/shop && bun test')).toBe('Runs bun test');
    expect(doing('Bash', "cd '/Users/me/My Work' && ls")).toBe('Runs ls');
    expect(doing('Edit', '/Users/me/Work/shop/src/cart.ts')).toBe('Edits cart.ts');
    expect(doing('Grep', 'discount')).toBe('Searches for discount');
  });

  test('a word where the call names nothing, or has no verb; nothing between calls', () => {
    expect(doing('Bash', null)).toBe('Running a command');
    expect(doing('mcp__tracker__get_issue', 'PRJ-1')).toBe('Using a tool');
    expect(doing('toString', 'x')).toBe('Using a tool');
    expect(doing('mcp__browser__click', 'Pay', { browser: true })).toBe('Using a browser');
    expect(doing('Bash', 'ls', { state: 'done', endAt: NOW - HOUR })).toBeNull();
    expect(doesNow(undefined, 'c')).toBeNull();
  });

  test('what it asks: the question itself, a permission as a question', () => {
    const dialog = (over: Partial<TodoDialog>) =>
      asksNow({
        session: { id: 'c' },
        kind: 'permission',
        waitingFor: 'permission prompt',
        asking: null,
        tool: null,
        action: null,
        since: NOW,
        ...over,
      } as TodoDialog);
    expect(dialog({ tool: 'Bash', action: 'docker compose up -d queue' })).toBe(
      'Run docker compose up -d queue?',
    );
    expect(dialog({ tool: 'Write', action: '/Users/me/Work/shop/todo.md' })).toBe('Write todo.md?');
    expect(dialog({ tool: 'mcp__mail__send', action: 'the report' })).toBe(
      'Allow mcp__mail__send: the report?',
    );
    const asking = {
      questions: [{ question: 'Where should drafts be left out?' }],
    } as unknown as TodoDialog['asking'];
    expect(dialog({ kind: 'question', asking })).toBe('Where should drafts be left out?');
    // Its state says as much then.
    for (const none of [{}, { tool: 'Bash' }, { kind: 'other' }] as const) {
      expect(dialog(none)).toBeNull();
    }
    expect(asksNow(undefined)).toBeNull();
  });
});

describe('the marks: states told apart by shape, not by colour or a fill', () => {
  test('each state of a hosted session and each status draws a shape of its own', () => {
    for (const [file, states] of [
      ['../features/terminal/state-mark.tsx', 5],
      ['../components/status-dot.tsx', 4],
    ] as const) {
      const code = readFileSync(new URL(file, import.meta.url), 'utf8');
      const table = code.slice(code.indexOf('const SHAPE'), code.indexOf('};'));
      const shapes = [...table.matchAll(/: '([a-z]+)',/g)].map((m) => m[1]);
      expect(shapes).toHaveLength(states);
      expect(new Set(shapes).size).toBe(states);
    }
  });
});

describe('rowLine: the state in words first, so no state rests on its mark alone', () => {
  const line = (over: Partial<HostedSession>, doing: { words: string | null } | null = null) =>
    rowLine(hosted(over), doing ? { ...doing, browser: false } : null, true, NOW).text;

  test('running: what it does now, else Working, Starting or Idle, and nothing after it', () => {
    expect(line({ state: 'running', status: 'busy' }, { words: 'Running tests' })).toBe(
      'Running tests',
    );
    expect(line({ state: 'running', status: 'busy' }, { words: null })).toBe('Working');
    expect(line({ state: 'running', status: null })).toBe('Starting');
    expect(line({ state: 'running', status: 'idle' })).toBe('Idle');
  });

  test('the project is named only where no heading over the row does', () => {
    const idle = hosted({ state: 'running', status: 'idle' });
    expect(rowLine(idle, null, false, NOW).text).toBe('Idle · shop');
    expect(rowLine(hosted(), null, false, NOW).text).toBe('Sleeping · shop');
  });

  test('a turn a restart cut off is said on the row; one resumed whole only in its details', () => {
    const back = { state: 'running', status: 'idle', restartResumedAt: NOW } as const;
    const cut = rowLine(hosted({ ...back, cutBusy: true }), null, true, NOW);
    expect(cut.text).toMatch(/^Idle · ./);
    expect(cut.tone).toBe('needs');
    const whole = hosted({ ...back, cutBusy: false });
    expect(rowLine(whole, null, true, NOW)).toEqual({ text: 'Idle', tone: 'plain' });
    expect(rowDetails(whole, {}, null, true, NOW)[1]).toBe(LIFECYCLE.resumedAfterRestart);
  });

  test('needs you: what it waits on, in its tone', () => {
    const r = rowLine(
      hosted({ state: 'running', status: 'waiting', waitingFor: 'permission prompt' }),
      null,
      true,
      NOW,
    );
    expect(r).toEqual({ text: 'Asking now · permission prompt', tone: 'needs' });
  });

  test('asleep or archived in one word; why and since when are in the details', () => {
    const slept = { state: 'sleeping', sleptWhy: 'idle', sleptAt: NOW - 7 * HOUR } as const;
    expect(line(slept)).toBe('Sleeping');
    expect(line({ state: 'exited', exitReason: 'stopped', exitedAt: NOW })).toBe('Sleeping');
    expect(line({ state: 'sleeping', archivedAt: NOW - HOUR, archivedWhy: 'owner' })).toBe(
      'Archived',
    );
    const details = (over: Partial<HostedSession>) =>
      rowDetails(hosted(over), {}, null, true, NOW).slice(0, 2);
    expect(details(slept)).toEqual(['Slept after 6 h idle, 7h ago', 'shop-coupon']);
    // Stopped, it is as asleep as any other: the word its page and its box use.
    expect(details({ state: 'exited', exitReason: 'stopped', exitedAt: NOW })[0]).toBe(
      'Sleeping, stopped by you, just now',
    );
    expect(details({})[0]).toBe('Sleeping');
  });
});

describe('the one warning before the age', () => {
  const MIN = 60_000;
  const world = (over: Partial<RowWorld> = {}): RowWorld => ({
    now: NOW,
    slot: null,
    marks: [],
    inbox: null,
    ...over,
  });
  const cache = (left: number) =>
    ({ expiresAt: NOW + left, lifetimeMs: HOUR, tokens: 412_000 }) as HostedSession['cache'];
  const context = (tokens: number) =>
    ({ tokens, window: 1_000_000, at: NOW }) as HostedSession['context'];
  const heavy = { step: 1, factor: 4.2 } as HostedSession['heavy'];
  const shown = (over: Partial<HostedSession>, w: Partial<RowWorld> = {}, byCache = false) => {
    const s = hosted(over);
    return rowWarning(s, factWords(s, world(w)), world(w), byCache);
  };
  const IDLE = { state: 'running', status: 'idle' } as const;

  test('at rest none: a cache alive or expired and a context below the reminder stay off', () => {
    expect(shown({ ...IDLE, cache: cache(40 * MIN), context: context(300_000) })).toBeNull();
    expect(shown({ cache: cache(-HOUR), context: context(590_000) })).toBeNull();
  });

  test('past a limit it shows: the cache in its last ten minutes, the context from the reminder', () => {
    expect(shown({ ...IDLE, cache: cache(8 * MIN) })).toBe('cache');
    expect(shown({ ...IDLE, context: context(610_000) })).toBe('context');
    expect(shown({ ...IDLE, context: context(300_000) }, { remindAt: 25 })).toBe('context');
    expect(shown({ ...IDLE, heavy })).toBe('heavy');
  });

  test('of several the one that matters in its state', () => {
    const all = { cache: cache(8 * MIN), context: context(700_000), heavy };
    expect(shown({ ...all, state: 'running', status: 'waiting' })).toBe('cache');
    expect(shown({ ...all, state: 'running', status: 'busy' })).toBe('heavy');
    expect(shown({ ...all, ...IDLE })).toBe('cache');
  });

  test('nothing else takes its place: the slot, answers kept, notices are in the details', () => {
    const over = { ...IDLE, answersWaiting: 2 };
    const w: Partial<RowWorld> = {
      slot: { role: 'holds' },
      marks: ['Goal: ship it'],
      inbox: { unread: 3, warning: false },
    };
    expect(shown(over, w)).toBeNull();
    const s = hosted(over);
    const known = factWords(s, world(w));
    const details = rowDetails(s, known, { words: null, browser: true }, true, NOW);
    for (const words of [known.slot, known.answers, known.marks, known.inbox, 'Using a browser']) {
      expect(details).toContain(words ?? '');
    }
  });

  test('what it scheduled for itself has a line of its own, and its words in the details', () => {
    const asked = { id: 's1', action: 'sleep', why: null, at: NOW } as HostedSession['selfControl'];
    const over = { state: 'running', status: 'busy', selfControl: asked } as const;
    expect(shown(over)).toBeNull();
    const s = hosted(over);
    const known = factWords(s, world({}));
    expect(known.self).toBeTruthy();
    expect(rowDetails(s, known, null, true, NOW)).toContain(known.self ?? '');
  });

  test('ordered by cache, every row shows its own, whatever its state', () => {
    expect(shown({ cache: cache(-HOUR) }, {}, true)).toBe('cache');
    const busy = { state: 'running', status: 'busy', cache: cache(40 * MIN), heavy } as const;
    expect(shown(busy, {}, true)).toBe('cache');
    expect(shown({ heavy }, {}, true)).toBeNull();
  });

  test('what the row leaves out is in its details, in words', () => {
    const s = hosted({ ...IDLE, cache: cache(-HOUR), context: context(300_000), heavy });
    const w = world({ slot: { role: 'waits', place: 2 }, inbox: { unread: 1, warning: false } });
    const known: FactWords = factWords(s, w);
    expect(Object.keys(known).sort()).toEqual(['cache', 'context', 'heavy', 'inbox', 'slot']);
    const details = rowDetails(s, known, null, true, NOW);
    expect(details[0]).toBe('Idle');
    for (const words of Object.values(known)) expect(details).toContain(words);
    expect(details).toContain('Context 300,000 of 1,000,000 tokens, 30%');
    expect(details).toContain('Waits for the heavy slot, 2 in line');
    expect(details.at(-1)).toMatch(/^Last active /);
  });
});

describe('factTone: the warning colours are for a session that runs or is about to wake', () => {
  test('asleep, ended or archived: quiet, whatever its numbers', () => {
    expect(factTone(hosted())).toBe('quiet');
    expect(factTone(hosted({ state: 'exited' }))).toBe('quiet');
    expect(factTone(hosted({ archivedAt: NOW }))).toBe('quiet');
  });

  test('running, whatever it does, and running elsewhere: they warn', () => {
    for (const status of ['busy', 'idle', 'waiting'] as const) {
      expect(factTone(hosted({ state: 'running', status }))).toBe('warns');
    }
    expect(factTone(hosted({ liveElsewhere: true }))).toBe('warns');
  });

  test('a wake asked and waiting its turn: they warn', () => {
    expect(factTone(hosted({ wakeAhead: 2 }))).toBe('warns');
  });

  test('what the colour said is in the details, in words', () => {
    const at = (tokens: number) =>
      factWords(
        hosted({ context: { tokens, window: 1_000_000, at: NOW } as HostedSession['context'] }),
        { now: NOW, remindAt: 60, slot: null, marks: [], inbox: null },
      ).context;
    expect(at(300_000)).toBe('Context 300,000 of 1,000,000 tokens, 30%');
    expect(at(700_000)).toBe(`Context 700,000 of 1,000,000 tokens, 70%. ${CONTEXT.pastReminder}`);
    expect(at(900_000)).toBe(`Context 900,000 of 1,000,000 tokens, 90%. ${CONTEXT.nearlyFull}`);
  });
});

describe('on a phone, a row says what can be done with its session', () => {
  const line = (over: Partial<HostedSession>, phone = true) =>
    rowLine(hosted(over), null, true, NOW, undefined, phone).text;

  test('one that runs here needs no words of its own', () => {
    for (const status of ['idle', 'busy', 'waiting'] as const) {
      const over = { state: 'running', status } as const;
      expect(line(over)).toBe(line(over, false));
    }
  });

  test('asleep, archived and running elsewhere: what can be done, first', () => {
    expect(line({})).toBe('Sleeping: a message wakes it');
    expect(line({ state: 'exited', exitReason: 'stopped', exitedAt: NOW })).toBe(
      'Sleeping: a message wakes it',
    );
    expect(line({ archivedAt: NOW - HOUR })).toBe('Archived: a message brings it back');
    expect(line({ liveElsewhere: true })).toBe('Running elsewhere · read and answer here');
    // At a desk the row keeps its words: the tooltip and the bar say the rest.
    expect(line({ liveElsewhere: true }, false)).toBe('Running elsewhere: close it there first');
  });

  test('a wake waiting its turn says so instead', () => {
    expect(line({ wakeAhead: 2 })).toBe(line({ wakeAhead: 2 }, false));
  });
});
