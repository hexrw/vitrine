import { describe, expect, test } from 'bun:test';
import type { UsageRow } from '@shared/types';
import { isSearchKind, isUsageGroup, isUsageSort, usageGroup } from './route-search';
import {
  cacheShare,
  inputTokens,
  modelName,
  parseUsageSearch,
  percent,
  shortModelName,
  sortUsageRows,
  tokens,
  usageRange,
} from './usage';

describe('modelName', () => {
  test('names a Claude model by its family and version', () => {
    expect(modelName('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelName('claude-fable-5-2')).toBe('Fable 5.2');
    expect(modelName('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5');
    expect(modelName('claude-3-5-haiku-20241022')).toBe('Haiku 3.5');
  });

  test('leaves anything else as it is', () => {
    expect(modelName('gpt-4o')).toBe('gpt-4o');
    expect(modelName('<synthetic>')).toBe('<synthetic>');
  });
});

describe('shortModelName', () => {
  test('says family and version, from a name or an id', () => {
    const said: [string, string][] = [
      ['Opus 5.6', 'Opus 5.6'],
      ['Opus 5.6 (1M context)', 'Opus 5.6'],
      ['Claude Opus 5.6', 'Opus 5.6'],
      ['Claude 3.5 Sonnet', 'Sonnet 3.5'],
      ['claude-sonnet-5-6', 'Sonnet 5.6'],
      ['claude-opus-5-6[1m]', 'Opus 5.6'],
      ['claude-haiku-5-5', 'Haiku 5.5'],
      ['claude-fable-5-2', 'Fable 5.2'],
      ['claude-mythos-5-2', 'Mythos 5.2'],
      ['claude-opus-4-20250514', 'Opus 4'],
      ['claude-3-5-haiku-20241022', 'Haiku 3.5'],
      ['us.anthropic.claude-opus-5-6-20260101-v1:0', 'Opus 5.6'],
      ['anthropic/claude-sonnet-4-5@20250929', 'Sonnet 4.5'],
    ];
    for (const [name, short] of said) expect([name, shortModelName(name)]).toEqual([name, short]);
  });

  test('keeps the name of a model it does not know, and one without a version', () => {
    expect(shortModelName('gpt-4o')).toBe('gpt-4o');
    expect(shortModelName('Mythos Preview')).toBe('Mythos Preview');
    expect(shortModelName('Claude Mythos Preview')).toBe('Mythos Preview');
    expect(shortModelName('claude-opus')).toBe('Opus');
    expect(shortModelName('opusplan')).toBe('opusplan');
    expect(shortModelName('Claude')).toBe('Claude');
    expect(shortModelName('(local)')).toBe('(local)');
    expect(shortModelName('')).toBe('');
    // A long one is cut by the box, never here: its title and a screen reader have all of it.
    const long = 'a-model-of-our-own-tuned-for-long-reviews-and-nothing-else-v2';
    expect(shortModelName(long)).toBe(long);
  });
});

describe('tokens', () => {
  test('prints small counts in full and large ones to three figures', () => {
    expect(tokens(0)).toBe('0');
    expect(tokens(4538)).toBe('4,538');
    expect(tokens(45_380)).toBe('45.4 k');
    expect(tokens(3_464_433)).toBe('3.46 M');
    expect(tokens(689_441_705)).toBe('689 M');
    expect(tokens(1_434_343_191)).toBe('1.43 B');
  });
});

describe('the cache split', () => {
  const t = { input: 100, output: 50, cacheRead: 800, cacheWrite: 100 };

  test('counts every token sent in, from the cache or not', () => {
    expect(inputTokens(t)).toBe(1000);
  });

  test('is the share of input read from the cache', () => {
    expect(cacheShare(t)).toBe(0.8);
    expect(cacheShare({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })).toBe(0);
  });

  test('prints a share as a percentage with one decimal under 10%', () => {
    expect(percent(0.8)).toBe('80%');
    expect(percent(0.986)).toBe('98.6%');
    expect(percent(0.054)).toBe('5.4%');
    expect(percent(0)).toBe('0%');
  });
});

function row(key: string, output: number, workMs: number, label: string | null = null): UsageRow {
  return {
    key,
    label,
    sessions: 1,
    workMs,
    activeMs: 0,
    turns: 0,
    prompts: 0,
    total: { replies: 1, input: 1, output, cacheRead: 0, cacheWrite: 0 },
    models: [],
  };
}

describe('sortUsageRows', () => {
  const rows = [row('b', 10, 300, 'Beta'), row('a', 30, 100, 'alpha'), row('c', 20, 200, null)];

  test('sorts by a figure, largest first or last', () => {
    expect(sortUsageRows(rows, 'output', 'desc').map((r) => r.key)).toEqual(['a', 'c', 'b']);
    expect(sortUsageRows(rows, 'work', 'asc').map((r) => r.key)).toEqual(['a', 'c', 'b']);
  });

  test('sorts by the time including subagents, working time where a row has none', () => {
    const agents = [
      { ...row('x', 1, 100), agentMs: 900 },
      { ...row('y', 1, 500) },
      { ...row('z', 1, 100), agentMs: 300 },
    ];
    expect(sortUsageRows(agents, 'agent', 'desc').map((r) => r.key)).toEqual(['x', 'y', 'z']);
    expect(isUsageSort('agent')).toBe(true);
  });

  test('sorts by name, the label or else the key, without regard to case', () => {
    expect(sortUsageRows(rows, 'name', 'asc').map((r) => r.key)).toEqual(['a', 'b', 'c']);
  });

  test('does not change the list it is given', () => {
    sortUsageRows(rows, 'output', 'desc');
    expect(rows.map((r) => r.key)).toEqual(['b', 'a', 'c']);
  });
});

describe('usageRange', () => {
  test('ends today and starts the given number of days back, today included', () => {
    expect(usageRange(7, '2026-12-03')).toEqual({ from: '2026-11-27', to: '2026-12-03' });
    expect(usageRange(30, '2026-12-03')).toEqual({ from: '2026-11-04', to: '2026-12-03' });
    expect(usageRange(1, '2026-03-01')).toEqual({ from: '2026-03-01', to: '2026-03-01' });
  });
});

describe('parseUsageSearch', () => {
  test('reads the grouping and the number of days, dropping defaults and nonsense', () => {
    expect(parseUsageSearch({})).toEqual({});
    expect(parseUsageSearch({ by: 'project', days: 7 })).toEqual({ by: 'project', days: 7 });
    expect(parseUsageSearch({ by: 'day', days: '30' })).toEqual({});
    expect(parseUsageSearch({ by: 'nope', days: 99 })).toEqual({});
    expect(parseUsageSearch({ sort: 'output', dir: 'asc' })).toEqual({
      sort: 'output',
      dir: 'asc',
    });
  });

  test('reads the table’s page, 0-based, leaving out the first and nonsense', () => {
    expect(parseUsageSearch({ page: 3 })).toEqual({ page: 3 });
    expect(parseUsageSearch({ page: '2' })).toEqual({ page: 2 });
    expect(parseUsageSearch({ page: 0 })).toEqual({});
    expect(parseUsageSearch({ page: -1 })).toEqual({});
    expect(parseUsageSearch({ page: 1.5 })).toEqual({});
  });
});

describe('the search params as their own types', () => {
  test('a usage grouping is day, project or work item; anything else is by day', () => {
    expect(isUsageGroup('project')).toBe(true);
    expect(isUsageGroup('workItem')).toBe(true);
    expect(isUsageGroup('day')).toBe(true);
    expect(isUsageGroup('week')).toBe(false);
    expect(isUsageGroup(undefined)).toBe(false);
    expect(usageGroup('workItem')).toBe('workItem');
    expect(usageGroup(undefined)).toBe('day');
    expect(usageGroup(7)).toBe('day');
  });

  test('a sort column and a search kind are known words only', () => {
    expect(isUsageSort('output')).toBe(true);
    expect(isUsageSort('cost')).toBe(false);
    expect(isSearchKind('report')).toBe(true);
    expect(isSearchKind('sessions')).toBe(false);
  });
});
