import { describe, expect, test } from 'bun:test';
import type { SessionCallsResponse, SessionState, StateMarks } from '@shared/types';
import { mergeCalls } from './activity';
import { stamp } from './format';
import {
  homePath,
  rowMarks,
  serverWords,
  spanWords,
  stateGroups,
  tokensWords,
} from './session-state';

const NOW = Date.UTC(2026, 11, 10, 14, 0);

function base(): SessionState {
  return {
    goal: null,
    plan: null,
    modes: {
      permission: null,
      model: null,
      modelName: null,
      effort: null,
      fast: false,
      outputStyle: null,
    },
    context: {
      tokens: null,
      window: null,
      compactions: 0,
      lastCompaction: null,
      checkpoints: 0,
      cost: null,
    },
    background: [],
    scheduled: [],
    queued: [],
    waitingFor: null,
    environment: {
      cwd: null,
      worktree: null,
      addedDirs: [],
      name: null,
      mcpUsed: [],
      mcpFailed: [],
      mcpNeedsAuth: [],
      skills: [],
      memory: [],
      team: null,
      version: null,
    },
  };
}

const keys = (
  s: SessionState,
  tasks = null as null | { done: number; total: number; current: string | null },
) => stateGroups(s, { now: NOW, cut: false, tasks }).map((g) => g.key);

describe('the groups', () => {
  test('a session with nothing to say has no groups', () => {
    expect(keys(base())).toEqual([]);
  });

  test('in the order they matter: what waits on the owner first, the setting last', () => {
    const s = base();
    s.waitingFor = 'permission prompt';
    s.goal = {
      condition: 'all tests pass',
      state: 'active',
      setAt: NOW - 12 * 60_000,
      endedAt: null,
      reason: 'Two still fail.',
      turns: null,
      tokens: null,
      durationMs: null,
    };
    s.modes.permission = 'plan';
    s.plan = { state: 'proposed', text: '# Plan', file: 'quiet-river.md', at: NOW };
    s.background = [
      {
        id: 'b1',
        kind: 'command',
        label: 'Dev server',
        state: 'running',
        startedAt: NOW - 60_000,
        endedAt: null,
      },
    ];
    s.scheduled = [
      {
        id: 'c1',
        kind: 'cron',
        schedule: '*/5 * * * *',
        prompt: 'poll',
        recurring: true,
        nextAt: NOW + 60_000,
        firedAt: null,
      },
    ];
    s.modes.model = 'claude-opus-5-5';
    s.context.tokens = 120_000;
    s.environment.cwd = '/srv/bakery';
    expect(keys(s, { done: 2, total: 5, current: 'Writing tests' })).toEqual([
      'waiting',
      'goal',
      'plan',
      'tasks',
      'background',
      'scheduled',
      'modes',
      'context',
      'environment',
    ]);
  });

  test('the goal: its condition, state and how long it has run; once met, what it took', () => {
    const s = base();
    s.goal = {
      condition: 'lint is clean',
      state: 'active',
      setAt: NOW - 12 * 60_000,
      endedAt: null,
      reason: null,
      turns: null,
      tokens: null,
      durationMs: null,
    };
    let [goal] = stateGroups(s, { now: NOW, cut: false });
    expect(goal).toMatchObject({
      summary: 'lint is clean',
      aside: 'Active',
      tone: 'active',
    });
    s.goal = {
      ...s.goal,
      state: 'met',
      endedAt: NOW,
      turns: 3,
      tokens: 8800,
      durationMs: 720_000,
      reason: 'Clean.',
    };
    [goal] = stateGroups(s, { now: NOW, cut: false });
    expect(goal?.aside).toBe('Achieved · 3 turns');
    expect(goal?.tone).toBe('plain');
    expect(goal?.items.map((i) => i.value)).toContain('3 turns · 8.8k tokens · 12 min');
    expect(goal?.items.at(-1)).toEqual({ label: 'Latest verdict', value: 'Clean.' });
  });

  test('plan mode: on while drafting; a proposal waits on the owner; its Markdown kept for the details', () => {
    const s = base();
    s.modes.permission = 'plan';
    s.plan = { state: 'drafting', text: null, file: 'quiet-river.md', at: NOW };
    let [plan] = stateGroups(s, { now: NOW, cut: false });
    expect(plan).toMatchObject({
      summary: 'Planning · Plan mode on',
      tone: 'active',
      markdown: null,
    });
    expect(plan?.text).toBe('The plan is not written yet.');
    s.plan = { ...s.plan, state: 'proposed', text: '# Plan\n\n1. Bake.' };
    [plan] = stateGroups(s, { now: NOW, cut: false });
    expect(plan).toMatchObject({ tone: 'waiting', markdown: '# Plan\n\n1. Bake.', text: null });
    expect(plan?.summary).toBe('Waiting for approval · Plan mode on');
    expect(plan?.aside).toBe(stamp(NOW, NOW));
    s.modes.permission = 'auto';
    s.plan = { ...s.plan, state: 'approved' };
    [plan] = stateGroups(s, { now: NOW, cut: false });
    expect(plan?.summary).toBe('Approved');
  });

  test('background work counted by kind; ended ones said apart', () => {
    const s = base();
    s.background = [
      {
        id: 'a',
        kind: 'subagent',
        label: 'Review',
        state: 'running',
        startedAt: NOW - 30_000,
        endedAt: null,
      },
      {
        id: 'b',
        kind: 'command',
        label: 'Dev server',
        state: 'running',
        startedAt: NOW - 90_000,
        endedAt: null,
      },
      { id: 'c', kind: 'command', label: 'Tests', state: 'running', startedAt: NOW, endedAt: null },
      {
        id: 'd',
        kind: 'monitor',
        label: 'Log',
        state: 'done',
        startedAt: NOW - 1000,
        endedAt: NOW,
      },
    ];
    const [bg] = stateGroups(s, { now: NOW, cut: false });
    expect(bg?.summary).toBe('1 subagent, 2 commands running · 1 ended');
    expect(bg?.items[1]).toEqual({
      label: 'Command',
      value: 'Dev server · for 1 min',
      tone: 'active',
    });
    expect(bg?.items[3]?.value).toBe(`Log · Done ${stamp(NOW, NOW)}`);
  });

  test('mode, context and environment in words', () => {
    const s = base();
    s.modes = {
      permission: 'bypassPermissions',
      model: 'claude-opus-5-5',
      modelName: 'Opus 5.5',
      effort: 'xhigh',
      fast: true,
      outputStyle: 'Concise',
    };
    s.context = {
      tokens: 250_000,
      window: 1_000_000,
      compactions: 2,
      lastCompaction: { at: NOW, trigger: 'auto', before: 700_000, after: 30_000 },
      checkpoints: 4,
      cost: { usd: 4.256, linesAdded: 120, linesRemoved: 7 },
    };
    s.environment = {
      ...s.environment,
      cwd: '/home/baker/bakery',
      worktree: {
        name: 'rye',
        path: '/home/baker/bakery/.claude/worktrees/rye',
        branch: 'worktree-rye',
      },
      mcpUsed: ['plugin_oven_thermo', 'claude_ai_Calendar'],
      mcpFailed: ['oven-control'],
    };
    const groups = stateGroups(s, { now: NOW, cut: true, home: '/home/baker' });
    const by = Object.fromEntries(groups.map((g) => [g.key, g]));
    expect(by.modes?.summary).toBe('Bypass permissions · Opus 5.5 · xhigh · Fast mode · Concise');
    expect(by.context?.summary).toBe('25% of 1M · at least 2 compactions');
    expect(by.context?.items.map((i) => i.value)).toEqual([
      '250k · 25% of 1M',
      `${stamp(NOW, NOW)} · Automatic · 700k → 30k`,
      '4',
      '$4.26 · +120 −7 lines',
    ]);
    expect(by.environment?.summary).toBe('Worktree rye · 3 MCP servers, 1 failed');
    expect(by.environment?.tone).toBe('plain');
    expect(by.environment?.items.find((i) => i.label === 'Folder')?.value).toBe('~/bakery');
  });

  test('a queued prompt and what Claude Code waits on', () => {
    const s = base();
    s.queued = ['also fix the footer'];
    let [w] = stateGroups(s, { now: NOW, cut: false });
    expect(w).toMatchObject({ key: 'waiting', summary: '1 prompt queued', tone: 'plain' });
    s.waitingFor = 'dialog open';
    [w] = stateGroups(s, { now: NOW, cut: false });
    expect(w).toMatchObject({
      summary: 'A Claude Code dialog is open · 1 prompt queued',
      tone: 'waiting',
    });
  });
});

describe('the row marks', () => {
  const marks = (m: Partial<StateMarks>): StateMarks => ({
    goal: null,
    plan: false,
    mode: null,
    scheduled: 0,
    nextAt: null,
    background: 0,
    ...m,
  });

  test('none for a calm session, or before the server says', () => {
    expect(rowMarks(null, NOW)).toEqual([]);
    expect(rowMarks(marks({}), NOW)).toEqual([]);
  });

  test('a goal with its condition, plan mode, bypass, something scheduled, background work', () => {
    const out = rowMarks(
      marks({
        goal: 'all tests pass',
        plan: true,
        mode: 'bypassPermissions',
        scheduled: 2,
        nextAt: NOW,
        background: 1,
      }),
      NOW,
    );
    expect(out).toEqual([
      { kind: 'goal', label: 'Goal: all tests pass', count: null },
      { kind: 'plan', label: 'Plan mode on', count: null },
      { kind: 'mode', label: 'Bypass permissions', count: null },
      { kind: 'scheduled', label: `2 scheduled, next at ${stamp(NOW, NOW)}`, count: 2 },
      { kind: 'background', label: '1 task in the background', count: null },
    ]);
  });
});

describe('words', () => {
  test('tokens, spans, paths and server names', () => {
    expect([950, 8800, 12_400, 250_000, 1_000_000, 1_500_000].map(tokensWords)).toEqual([
      '950',
      '8.8k',
      '12k',
      '250k',
      '1M',
      '1.5M',
    ]);
    expect([40_000, 12 * 60_000, 2 * 3_600_000 + 5 * 60_000].map(spanWords)).toEqual([
      '40 s',
      '12 min',
      '2 h 05 min',
    ]);
    expect(homePath('/home/baker/x', '/home/baker/')).toBe('~/x');
    expect(homePath('/home/bakery/x', '/home/baker')).toBe('/home/bakery/x');
    expect(serverWords('plugin_chrome-devtools-mcp_chrome-devtools')).toBe('chrome-devtools');
    expect(serverWords('claude_ai_Google_Drive')).toBe('Google Drive');
  });
});

describe('held with the calls', () => {
  const answer = (over: Partial<SessionCallsResponse>): SessionCallsResponse => ({
    sessionId: 's',
    seq: 1,
    now: NOW,
    live: true,
    reset: false,
    cut: false,
    calls: [],
    agents: [],
    missing: false,
    ...over,
  });

  test('an answer without state keeps what was held; a reset without it drops it', () => {
    const s = base();
    s.queued = ['x'];
    const first = mergeCalls(undefined, answer({ reset: true, state: s }), 0);
    expect(first.state?.queued).toEqual(['x']);
    const second = mergeCalls(first, answer({ seq: 2 }), 0);
    expect(second.state).toBe(first.state);
    const third = mergeCalls(second, answer({ seq: 3, reset: true }), 0);
    expect(third.state).toBeNull();
  });
});
