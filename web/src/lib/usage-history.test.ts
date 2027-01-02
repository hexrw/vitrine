import { describe, expect, test } from 'bun:test';
import type { SessionSpendResponse, SpendTotals } from '@shared/types';
import { USAGE } from './glossary-usage';
import { parseUsageSearch } from './route-search';
import { stateGroups } from './session-state';
import {
  barsOf,
  changeOf,
  driversOf,
  figure,
  heavyLabel,
  heavyText,
  money,
  noRowsText,
  noticeOf,
  rangeOf,
  tokensShort,
  unpricedModels,
  usageBrief,
  usageSessionName,
} from './usage-history';

const totals = (cost: number, extra: Partial<SpendTotals> = {}): SpendTotals => ({
  replies: 1,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  cacheRewrite: 0,
  webSearch: 0,
  toolCalls: 0,
  workMs: 0,
  cost,
  costs: { input: 0, output: cost, cacheRead: 0, cacheWrite: 0, cacheRewrite: 0, webSearch: 0 },
  unpriced: 0,
  ...extra,
});

describe('ranges', () => {
  const today = '2026-12-11';
  test('today, the last 7 and 30 days, today included', () => {
    expect(rangeOf({ range: 'today' }, today)).toEqual({
      key: 'today',
      from: today,
      to: today,
      days: 1,
    });
    expect(rangeOf({}, today)).toEqual({ key: '7d', from: '2026-12-05', to: today, days: 7 });
    expect(rangeOf({ range: '30d' }, today)).toMatchObject({ from: '2026-11-12', days: 30 });
  });

  test('a custom range, and one that is not real or too long falls back to 7 days', () => {
    expect(rangeOf({ range: 'custom', from: '2026-01-01', to: '2026-03-31' }, today)).toEqual({
      key: 'custom',
      from: '2026-01-01',
      to: '2026-03-31',
      days: 90,
    });
    for (const bad of [
      { from: '2026-02-30', to: '2026-03-01' },
      { from: '2026-03-01', to: '2026-01-01' },
      { from: '2024-01-01', to: '2026-01-01' },
      { from: '2026-01-01' },
    ]) {
      expect(rangeOf({ range: 'custom', ...bad }, today).key).toBe('7d');
    }
  });
});

describe("the page's address", () => {
  test('a range, a custom range, the split and a session; anything else is dropped', () => {
    expect(
      parseUsageSearch({
        range: '30d',
        split: 'model',
        session: 'aaaaaaaa-1111-4000-8000-000000000001',
        from: '2026-01-01',
        to: 'tomorrow',
      }),
    ).toEqual({
      range: '30d',
      split: 'model',
      session: 'aaaaaaaa-1111-4000-8000-000000000001',
      from: '2026-01-01',
    });
    expect(parseUsageSearch({ range: '7d', split: 'project', session: '../x' })).toEqual({});
  });
});

describe('comparisons', () => {
  test('more, less, about the same, nothing before', () => {
    expect(changeOf(12, 10)).toMatchObject({ direction: 'up', text: '20% more' });
    expect(changeOf(5, 10)).toMatchObject({ direction: 'down', text: '50% less' });
    expect(changeOf(10.2, 10)).toMatchObject({ direction: 'same', text: 'about the same' });
    expect(changeOf(3, 0)).toMatchObject({ direction: 'new', ratio: null, text: 'nothing before' });
    // Past ten times, hundreds of percent say nothing.
    expect(changeOf(109, 10)).toMatchObject({ direction: 'up', text: '990% more' });
    expect(changeOf(905, 10)).toMatchObject({ direction: 'up', text: '89x more' });
  });

  test('nothing against nothing is no comparison', () => {
    expect(changeOf(0, 0)).toBeNull();
    expect(changeOf(0, 4)).toMatchObject({ direction: 'down', text: '100% less' });
  });

  test('an empty list speaks of the retention only where the range reaches past it', () => {
    expect(noRowsText({ sessions: 0 })).toBe('Nothing used in these days.');
    expect(noRowsText({ sessions: null })).toContain('retention');
  });
});

describe('the chart', () => {
  test('every day of a range, quiet ones empty', () => {
    const bars = barsOf(
      [{ day: '2026-12-10', total: totals(2), subagents: totals(1), sessions: 1 }],
      '2026-12-09',
      '2026-12-11',
    );
    expect(bars.map((b) => [b.key, b.total?.cost ?? null])).toEqual([
      ['2026-12-09', null],
      ['2026-12-10', 2],
      ['2026-12-11', null],
    ]);
  });

  test('a long range a week a bar, weeks starting on Monday', () => {
    const bars = barsOf(
      [
        { day: '2026-10-05', total: totals(1), subagents: totals(0), sessions: 1 },
        { day: '2026-10-11', total: totals(2), subagents: totals(0), sessions: 1 },
        { day: '2026-10-12', total: totals(4), subagents: totals(0), sessions: 1 },
      ],
      '2026-10-01',
      '2026-11-30',
    );
    // 1 Oct 2026 is a Thursday: its week starts on Monday 28 Sep.
    expect(bars[0]).toMatchObject({ key: '2026-09-28', from: '2026-10-01', to: '2026-10-04' });
    expect(bars[1]).toMatchObject({ key: '2026-10-05', to: '2026-10-11' });
    expect(bars[1]?.total?.cost).toBe(3);
    expect(bars[2]?.total?.cost).toBe(4);
    expect(bars.length).toBe(10);
  });
});

describe('what drives cost', () => {
  test('most first, rewrites noted under cache writes, the subagents apart', () => {
    const total = totals(10, {
      costs: {
        input: 0.5,
        output: 4,
        cacheRead: 1,
        cacheWrite: 4,
        cacheRewrite: 3,
        webSearch: 0.5,
      },
    });
    const d = driversOf(total, 2.5);
    expect(d.map((x) => [x.key, Math.round(x.share * 100)])).toEqual([
      ['output', 40],
      ['cacheWrite', 40],
      ['cacheRead', 10],
      ['input', 5],
      ['webSearch', 5],
      ['subagents', 25],
    ]);
    expect(d[1]?.note).toBe('75% of them after the cache had expired');
    expect(driversOf(totals(0), 0)).toEqual([]);
  });
});

describe('figures', () => {
  test('money and tokens, short', () => {
    expect(money(0.004)).toBe('<$0.01');
    expect(money(12.3)).toBe('$12.30');
    expect(money(1234.4)).toBe('$1,234');
    expect(tokensShort(950)).toBe('950');
    expect(tokensShort(1234)).toBe('1.2 k');
    expect(tokensShort(2_500_000)).toBe('2.5 M');
    expect(tokensShort(130_000_000)).toBe('130 M');
  });
});

describe('the heavy-use mark and notice', () => {
  test('the factor: one decimal under ten, whole above', () => {
    expect(heavyText({ factor: 3.46 })).toBe('3.5x usual');
    expect(heavyText({ factor: 6 })).toBe('6x usual');
    expect(heavyText({ factor: 12.4 })).toBe('12x usual');
    expect(heavyLabel({ factor: 4, step: 1, agentId: null })).toBe(
      'Heavy use: 4x usual for your sessions',
    );
    expect(heavyLabel({ factor: 4, step: 1, agentId: 'a1' })).toBe(
      'Heavy use: a subagent at 4x usual for its kind',
    );
  });

  const spend = (heavy: SessionSpendResponse['heavy']): SessionSpendResponse => ({
    sessionId: 's1',
    session: {
      name: 'Cart fix',
      cwd: '/Users/me/Work/shop',
      ticket: null,
      project: 'shop',
      startedAt: 1,
    },
    total: totals(42),
    main: totals(12),
    agents: [
      {
        agentId: 'a1',
        kind: 'Explore',
        label: 'Map the cart code',
        callId: 'toolu_1',
        startedAt: 1,
        total: totals(30),
        heavy: null,
      },
    ],
    byModel: [],
    days: [],
    reasons: [
      {
        kind: 'subagent',
        share: 30 / 42,
        agentId: 'a1',
        agentKind: 'Explore',
        label: 'Map the cart code',
        cost: 30,
      },
      { kind: 'rewrite', share: 0.2, tokens: 3_200_000 },
      { kind: 'loop', replies: 1200, toolCalls: 800, workMs: 4.5 * 3_600_000 },
      { kind: 'output', share: 0.7, tokens: 900_000 },
    ],
    heavy,
    usual: { cost: 7, perHour: 3, sessions: 50, of: 'project' },
    fresh: true,
    sessionsFrom: '2025-12-11',
    prices: {
      source: 'https://platform.claude.com/docs/en/about-claude/pricing',
      checked: '2026-12-11',
    },
    now: 1,
  });

  test('the notice: what it uses against usual, and why, in words', () => {
    expect(noticeOf(spend(null), true)).toBeNull();
    expect(noticeOf(spend({ factor: 6, step: 2, agentId: null }), true)).toEqual({
      title: 'This session uses 6x usual',
      figures:
        '$42.00 at list price so far; usual is $7.00 (from 50 earlier sessions of its project).',
      reasons: [
        'One Explore subagent (“Map the cart code”) used 71% of it.',
        '20% went on writing its context to the cache again after the cache expired (3.2 M tokens): it waited longer than the cache lives.',
        'It kept going: 1,200 replies and 800 tool calls over 4.5 h of work.',
      ],
    });
  });

  test('a flagged subagent names its kind; with cost off, tokens only', () => {
    const n = noticeOf(spend({ factor: 8.2, step: 2, agentId: 'a1' }), false);
    expect(n?.title).toBe('One of its subagents (Explore) uses 8.2x usual');
    expect(n?.figures).toBe('0 tokens so far.');
  });

  test('the Activity panel: usage so far and the subagents part in the Context group, the factor beside it', () => {
    const brief = usageBrief(spend({ factor: 6, step: 2, agentId: null }), true);
    expect(brief).toEqual({
      items: [
        { label: 'Usage so far', value: '$42.00 at list price · 0 tokens' },
        { label: 'Subagents', value: '1 subagent, $30.00' },
      ],
      heavy: '6x usual',
    });
    const state = {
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
    const [context] = stateGroups(state, { now: 1, cut: false, usage: brief });
    expect(context).toMatchObject({ key: 'context', aside: '6x usual', items: brief.items });
    expect(stateGroups(state, { now: 1, cut: false })).toEqual([]);
    expect(usageBrief(spend(null), false).items[0]?.value).toBe('0 tokens');
  });
});

describe('a model without a price', () => {
  const unknown = totals(0, { output: 9000, unpriced: 9000 });
  const group = (key: string, total: SpendTotals) => ({ key, label: null, total, sessions: 1 });

  test('a figure says that no price is known, never $0.00', () => {
    expect(figure(unknown, true)).toBe('no price known');
    expect(figure(unknown, false)).toBe('9 k tokens');
    // A part of it is known: the figure is that part, and the line under it names the rest.
    expect(figure(totals(3, { unpriced: 10 }), true)).toBe('$3.00');
    expect(figure(totals(0), true)).toBe('$0.00');
    const one = { total: unknown, main: unknown, agents: [], heavy: null };
    expect(usageBrief(one as unknown as SessionSpendResponse, true).items[0]?.value).toBe(
      'no price known · 9 k tokens',
    );
  });

  test('the line names the models, the one with the most tokens first', () => {
    const few = totals(0, { output: 20, unpriced: 20 });
    const groups = [
      group('claude-opus-5-5', totals(4)),
      group('claude-3-5-haiku-20241022', few),
      group('claude-opus-9', unknown),
    ];
    expect(unpricedModels(groups)).toEqual(['Opus 9', 'Haiku 3.5']);
    expect(unpricedModels(groups.slice(0, 1))).toEqual([]);
    expect(USAGE.noPriceFor(['Opus 9'])).toBe(
      'No price known for Opus 9: its cost is not counted.',
    );
    expect(USAGE.noPriceFor(['Opus 9', 'Haiku 3.5', 'my-model'])).toBe(
      'No price known for Opus 9, Haiku 3.5 and my-model: their cost is not counted.',
    );
  });
});

describe('a session in the lists', () => {
  const named = {
    id: 'abcd1234-0000-4000-8000-000000000001',
    cwd: '/Users/me/Work/shop',
    ticket: null,
  };

  test('one that is there: its title, linked', () => {
    expect(usageSessionName({ ...named, name: 'Fix the footer' })).toEqual({
      text: 'Fix the footer',
      link: true,
    });
    expect(usageSessionName({ ...named, name: 'Fix the footer', ticket: 'PRJ-123' })).toEqual({
      text: 'PRJ-123 Fix the footer',
      link: true,
    });
  });

  test('one removed for good: the removed-session words and its short id, no link', () => {
    expect(usageSessionName({ ...named, name: null, cwd: null, removed: true })).toEqual({
      text: 'Removed session abcd1234',
      link: false,
    });
    // Whatever name a list still carries, the server's word decides.
    expect(usageSessionName({ ...named, name: 'Fix the footer', removed: true }).link).toBe(false);
  });
});
